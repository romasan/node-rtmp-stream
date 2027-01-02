const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
require('../../../tools/register-typescript');
const { StateDatabase } = require('../utils/db/state');
const registry = require('../constants/moderation');
const plain = value => JSON.parse(JSON.stringify(value));
function load(file, dependencies) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
    }).outputText, { exports, Date, URL, console, require: name => {
        assert.ok(name in dependencies, name); return dependencies[name];
    } });
    return exports;
}
function response() {
    return { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
}
function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-moderation-'));
    const filename = path.join(root, 'state.sqlite3');
    const database = new StateDatabase(filename);
    t.after(() => { database.close(); fs.rmSync(root, { recursive: true, force: true }); });
    const state = { getStateDatabase: () => database };
    const sessions = { checkSession: token => ['admin', 'mod', 'mod-new', 'legacy', 'user'].includes(token), getToken: req => req.token };
    const auth = load('../utils/auth.ts', {
        '../constants/moderation': registry, './db/state': state, './sessions': sessions,
        fs: {}, '../helpers': { validateToken: () => true }, './log': { Log() {} },
        '../config.json': { adminEmail: 'admin@example.test', moderatorIds: '99' },
    });
    auth.authorizeUser('admin', { _authType: 'twitch', data: [{ id: '1', display_name: 'Admin', email: 'admin@example.test' }] });
    auth.authorizeUser('mod', { _authType: 'discord', id: '2', username: 'Moderator' });
    auth.authorizeUser('legacy', { _authType: 'twitch', data: [{ id: '99', display_name: 'Legacy' }] });
    auth.authorizeUser('user', { _authType: 'telegram', id: '3', username: 'Player' });
    const audit = load('../utils/adminActions.ts', { './auth': auth, './sessions': sessions, './db/state': state });
    const endpoints = load('../api/admin/moderation.ts', {
        '../../helpers': { getPostPayload: req => req.payload }, '../../utils/auth': auth,
        '../../utils/sessions': sessions, '../../utils/db/state': state, '../../utils/adminActions': audit,
        '../../constants/moderation': registry,
    });
    const calls = [];
    const modules = {};
    for (const name of ['stats', 'streamSettings', 'updateFreezedFrame', 'fillSquare', 'onlineList', 'pixel', 'ban', 'unban', 'getBans', 'maps', 'chat', 'countdown', 'user', 'expand', 'pause', 'antibot', 'rollback']) {
        modules[`./${name}`] = new Proxy({}, { get: (_, key) => () => { calls.push(key); } });
    }
    const router = load('../api/admin/index.ts', { ...modules, './moderation': endpoints,
        '../../utils': { ...auth, ...sessions, getStats: () => ({ history: {} }) },
        '../../utils/auth': auth, '../../constants/moderation': registry,
        '../../utils/canvasMaintenance': require('../utils/canvasMaintenance'),
    }).default;
    const request = async (token, route, method = 'GET', payload) => {
        const res = response();
        await router({ token, url: `/admin/${route}`, method, payload }, res, { getInfo() {} });
        return res;
    };
    return { database, filename, auth, audit, endpoints, request, calls };
}

test('only administrators grant, edit and revoke moderator permissions; account identity survives new sessions', async t => {
    const f = fixture(t);
    let res = await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['bans', 'history'] });
    assert.equal(res.status, 200);
    assert.deepEqual(plain(f.auth.getAdminAccess('mod')), { administrator: false, permissions: ['bans', 'history'] });
    f.auth.authorizeUser('mod-new', { _authType: 'discord', id: '2', username: 'Renamed moderator' });
    assert.deepEqual(plain(f.auth.getAdminAccess('mod-new').permissions), ['bans', 'history']);
    assert.equal(Object.hasOwn(f.database.read('moderation').accounts, 'twitch:99'), false);
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await f.request('mod', 'moderation', method, { id: 'telegram:3', permissions: ['bans'] })).status, 403);
    assert.equal((await f.request('mod', 'ban', 'PUT')).status, undefined);
    assert.equal(f.calls.at(-1), 'ban');
    assert.equal((await f.request('mod', 'countdown', 'PATCH')).status, 403);
    assert.equal((await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['chat'] })).status, 200);
    assert.equal((await f.request('mod', 'ban', 'PUT')).status, 403);
    await f.request('admin', 'moderation', 'DELETE', { id: 'discord:2' });
    assert.equal(f.auth.checkIsAdmin('mod'), false);
    assert.equal(f.auth.checkIsAdmin('mod-new'), false);
    assert.equal((await f.request('mod', 'chat')).status, 403);
    assert.deepEqual(JSON.parse((await f.request('mod', 'access')).body).permissions, []);
    assert.equal(f.database.getAdminActions().length, 3);
    const reopened = new StateDatabase(f.filename);
    assert.equal(reopened.read('moderation').accounts['discord:2'].disabled, true);
    assert.equal(reopened.getAdminActions().length, 3);
    reopened.close();
});

test('legacy config moderators can be restricted and revoked without configuration resurrecting access', async t => {
    const f = fixture(t);
    assert.equal(f.auth.checkIsAdministrator('legacy'), false);
    assert.equal(f.auth.checkIsAdmin('legacy'), true);
    assert.equal(JSON.parse((await f.request('admin', 'moderation')).body).accounts['twitch:99'].name, 'Legacy');
    await f.request('admin', 'moderation', 'PUT', { id: 'twitch:99', permissions: ['bans'] });
    assert.deepEqual(plain(f.auth.getAdminAccess('legacy').permissions), ['bans']);
    await f.request('admin', 'moderation', 'DELETE', { id: 'twitch:99' });
    assert.equal(f.auth.checkIsAdmin('legacy'), false);
});

test('unknown permissions, invalid identities, expired sessions and ordinary users cannot gain access', async t => {
    const f = fixture(t);
    for (const payload of [{ id: 'discord:2', permissions: ['moderation'] }, { id: '__proto__', permissions: ['bans'] }, { id: 'discord:2', permissions: 'bans' }]) {
        assert.equal((await f.request('admin', 'moderation', 'PUT', payload)).status, 400);
    }
    assert.equal((await f.request('missing', 'actions')).status, 401);
    assert.equal((await f.request('user', 'actions')).status, 403);
    assert.equal(f.database.getAdminActions().length, 0);
});

test('every admin endpoint requires its assigned block and read dependencies do not allow writes', async t => {
    const f = fixture(t);
    for (const [route, permission] of Object.entries(registry.adminRouteBlocks)) {
        await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: [permission] });
        const res = await f.request('mod', route);
        assert.notEqual(res.status, 403, route);
        const other = permission === 'chat' ? 'countdown' : 'chat';
        assert.equal((await f.request('mod', other, 'PATCH')).status, 403, route);
    }
    await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['stats'] });
    assert.notEqual((await f.request('mod', 'expand')).status, 403);
    assert.equal((await f.request('mod', 'expand', 'PUT')).status, 403);
    assert.equal((await f.request('mod', 'pause', 'DELETE')).status, 403);
});

test('chat moderators can read and delete, while only administrators can publish and edit', async t => {
    const f = fixture(t);
    await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['chat'] });
    for (const method of ['GET', 'DELETE']) {
        const before = f.calls.length;
        assert.notEqual((await f.request('mod', 'chat', method)).status, 403);
        assert.equal(f.calls.length, before + 1);
        assert.equal(f.calls.at(-1), 'chat');
    }
    for (const method of ['POST', 'PATCH', 'PUT']) {
        const before = f.calls.length;
        assert.equal((await f.request('mod', 'chat', method)).status, 403);
        assert.equal(f.calls.length, before);
        assert.notEqual((await f.request('admin', 'chat', method)).status, 403);
        assert.equal(f.calls.at(-1), 'chat');
    }
    await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['stats'] });
    for (const method of ['GET', 'DELETE', 'POST', 'PATCH']) assert.equal((await f.request('mod', 'chat', method)).status, 403);
});

test('audience access is separate from overview and permits session lookup without canvas access', async t => {
    const f = fixture(t);
    await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['audience'] });
    for (const route of ['onlineList', 'user?nick=Fox', 'user/token?query=session']) {
        assert.notEqual((await f.request('mod', route)).status, 403);
    }
    assert.equal((await f.request('mod', 'stats')).status, 403);
    assert.equal((await f.request('mod', 'expand')).status, 403);
    await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['stats'] });
    assert.equal((await f.request('mod', 'onlineList')).status, 403);
    assert.notEqual((await f.request('mod', 'user/token?query=session')).status, 403);
});

test('action log keeps actor identity, role and details, and paginates in reverse order after reopening', async t => {
    const f = fixture(t);
    for (let index = 0; index < 105; index++) f.audit.recordAdminAction({ token: 'admin' }, 'canvas.fill', { index, color: '#000000' });
    const page = JSON.parse((await f.request('admin', 'actions')).body);
    assert.equal(page.length, 100);
    assert.equal(page[0].details.index, 104);
    assert.deepEqual(page[0].actor, { id: 'twitch:1', name: 'Admin', area: 'twitch', role: 'admin' });
    assert.equal(JSON.stringify(page).includes('admin@example.test'), false);
    const next = JSON.parse((await f.request('admin', `actions?before=${page.at(-1).id}`)).body);
    assert.equal(next.length, 5);
    assert.ok(next.every(row => row.id < page.at(-1).id));
    f.audit.recordAdminAction({ token: 'legacy' }, 'unban', { type: 'account', value: 'telegram:3' });
    assert.equal(f.database.getAdminActions()[0].actor.role, 'moderator');
});

test('ban, unban, cooldown, canvas resize, fill and pause handlers record successful mutations only', async () => {
    const events = [], draws = [];
    const audit = { recordAdminAction: (_req, action, details) => events.push({ action, details }) };
    const helpers = { getPostPayload: req => req.payload };
    const dependencies = { '../../utils/adminActions': audit, '../../helpers': helpers };
    let banned = true;
    const ban = load('../api/admin/ban.ts', { ...dependencies, '../../utils/bans': {
        ban: () => { if (!banned) throw new Error('invalid'); },
    } }).ban;
    const unban = load('../api/admin/unban.ts', { ...dependencies, '../../utils/bans': { unban() {} } }).unban;
    await ban({ method: 'PUT', payload: { type: 'account', value: 'twitch:42', time: 60000 } }, response());
    banned = false;
    const rejected = response();
    await ban({ method: 'PUT', payload: { type: 'bad', value: '' } }, rejected);
    assert.equal(rejected.status, 400);
    assert.equal(events.length, 1);
    await unban({ method: 'PATCH', payload: { type: 'account', value: 'twitch:42' } }, response());
    const before = { authorized: [[0, null, 5]], guest: [[0, null, 30]] };
    let ranges = before;
    const countdown = load('../api/admin/countdown.ts', { ...dependencies, '../../utils/countdown': {
        getCountdownRanges: () => ranges, updateCountdownRanges: value => { ranges = value; },
    } }).countdown;
    const after = { authorized: [[0, null, 10]], guest: [[0, null, 30]] };
    await countdown({ method: 'PATCH', payload: after }, response());
    assert.deepEqual(plain(events.at(-1).details), { before, after });
    let size = { width: 10, height: 10, shiftX: 0, shiftY: 0, colorScheme: 'COLORS_1' };
    const utils = {
        getToken: () => 'session', getExpand: () => size, expandCanvas() {}, spam() {},
        expand: (width, height, shiftX, shiftY, colorScheme) => { size = { width, height, shiftX, shiftY, colorScheme }; },
        drawPix: value => draws.push(value), Log() {}, getValue: () => false, setValue() {},
    };
    const expand = load('../api/admin/expand.ts', { ...dependencies, '../../utils': utils }).expand;
    await expand({ method: 'PUT', payload: { ...size, width: 20 } }, response());
    assert.equal(events.at(-1).details.before.width, 10);
    assert.equal(events.at(-1).details.after.width, 20);
    const fill = load('../api/admin/fillSquare.ts', { ...dependencies, '../../utils': utils }).fillSquare;
    await fill({ method: 'PUT', payload: { from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, color: '#000000' } }, response());
    assert.equal(draws.length, 4);
    assert.equal(events.at(-1).details.pixels, 4);
    const fillEvents = events.length;
    const badFill = response();
    await fill({ method: 'PUT', payload: { from: { x: 1, y: 2 }, to: { x: 999, y: 4 }, color: '#000000' } }, badFill);
    assert.equal(badFill.status, 400);
    assert.equal(events.length, fillEvents);
    assert.equal(draws.length, 4);
    const pause = load('../api/admin/pause.ts', { ...dependencies, '../../utils': utils }).pause;
    await pause({ method: 'PUT' }, response());
    await pause({ method: 'DELETE' }, response());
    assert.deepEqual(events.map(event => event.action), ['ban', 'unban', 'countdown', 'canvas.expand', 'canvas.fill', 'canvas.pause', 'canvas.pause']);
    const length = events.length;
    await Promise.all([
        countdown({ method: 'GET' }, response()), expand({ method: 'GET' }, response()), pause({ method: 'GET' }, response()),
    ]);
    assert.equal(events.length, length);
});

test('maintenance blocks writes and cleanup without hiding access or pause state', async t => {
    const f = fixture(t);
    const maintenance = require('../utils/canvasMaintenance');
    const release = maintenance.beginCanvasMaintenance();
    try {
        assert.equal((await f.request('admin', 'access')).status, 200);
        assert.notEqual((await f.request('admin', 'pause')).status, 409);
        assert.equal((await f.request('admin', 'pause', 'DELETE')).status, 409);
        assert.equal((await f.request('admin', 'fillSquare', 'PUT')).status, 409);
        assert.equal((await f.request('admin', 'rollback', 'POST')).status, 409);
    } finally { release(); }
    await f.request('admin', 'moderation', 'PUT', { id: 'discord:2', permissions: ['history'] });
    assert.equal((await f.request('mod', 'rollback', 'POST')).status, 403);
});
