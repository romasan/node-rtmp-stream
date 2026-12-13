const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const ts = require('typescript');
require('ts-node').register({ project: path.resolve(__dirname, '../tsconfig.json'), transpileOnly: true });
const { buildSuspicions } = require('../utils/antibotSuspicions.ts');

function load(file, dependencies, globals = {}) {
    const exports = {};
    const filename = path.join(__dirname, '..', file);
    const requireDependency = Object.assign(name => { assert.ok(name in dependencies, name); return dependencies[name]; }, { resolve: require.resolve });
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
    }).outputText, { exports, Date, console, setTimeout, clearTimeout, setInterval, process,
        __filename: filename, __dirname: path.dirname(filename), require: requireDependency, ...globals });
    return exports;
}

function fixture(t, options = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-antibot-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    let now = 1_800_000_000_000;
    class Clock extends Date { static now() { return now; } }
    const identities = new Map([['session-a', 'twitch:42'], ['session-b', 'twitch:42']]);
    const auth = { getAuthID: token => identities.get(token), checkIsAdmin: token => token === 'admin' };
    const state = require('./helpers/memory-state.cjs')();
    const base = { './db/state': { getStateDatabase: () => state }, fs, path, '../repoRoot': { repoRoot: root }, './auth': auth };
    const bans = load('utils/bans.ts', base, { Date: Clock });
    const deps = { ...base, worker_threads: { Worker: options.Worker || Worker }, './bans': bans, './log': { Log() {} } };
    const api = load('utils/antibot.ts', deps, { Date: Clock });
    function raster(live = true, service = 'twitch') {
        for (let i = 0; i < 40; i++) api.recordAntiBotPixel({
            time: now - 20000 + i * 500, x: Math.floor(i / 8) % 2 ? 7 - i % 8 : i % 8, y: Math.floor(i / 8),
            color: '#ffffff', uuid: i % 2 ? 'session-a' : 'session-b', ip: '192.0.2.1', nickname: 'Player', area: service,
        }, live);
    }
    return { api, bans, auth, root, deps, state, identities, raster, now: () => now, advance: ms => { now += ms; },
        reload: () => load('utils/antibot.ts', deps, { Date: Clock }) };
}

test('default observation groups distinct live sessions by account and never applies sanctions', async t => {
    const f = fixture(t); f.raster(); await f.api.runAntiBotAnalysis();
    const state = f.api.getAntiBotState();
    assert.equal(state.settings.enabled, false);
    assert.equal(state.settings.blockIP, true);
    assert.equal(state.report.accounts.length, 1);
    assert.equal(state.report.accounts[0].accountId, 'twitch:42');
    assert.equal(state.report.accounts[0].pixels, 40);
    assert.equal(state.report.accounts[0].tokens.length, 2);
    assert.equal(state.report.accounts[0].autoEligible, true);
    assert.deepEqual(Object.keys(f.bans.getBans().account), []);
});

test('enabled automation times out the account and IP, including future sessions, then expires both', async t => {
    const f = fixture(t);
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: true }, 'admin');
    f.raster(); await f.api.runAntiBotAnalysis();
    const until = f.now() + 15 * 60000;
    assert.equal(f.bans.getBans().account['twitch:42'], until);
    assert.equal(f.bans.getBans().ip['192.0.2.1'], until);
    f.identities.set('fresh-session', 'twitch:42');
    assert.equal(f.bans.checkBan({ token: 'fresh-session', ip: '192.0.2.99' }), true);
    assert.equal(f.bans.checkBan({ ip: '192.0.2.1' }), true);
    f.advance(15 * 60000 + 1);
    assert.equal(f.bans.checkBan({ token: 'fresh-session', ip: '192.0.2.1' }), false);
    await f.api.runAntiBotAnalysis();
    assert.equal(f.bans.checkBan({ token: 'fresh-session', ip: '192.0.2.1' }), false, 'old evidence must not renew the timeout');
});

test('permanent account and IP bans persist, while a shorter manual timeout does not replace them', async t => {
    const f = fixture(t); f.raster(); await f.api.runAntiBotAnalysis();
    const row = f.api.getAntiBotState().report.accounts[0];
    f.api.moderateAntiBotAccount(row.id, 'ban', 15, 'admin');
    f.api.moderateAntiBotAccount(row.id, 'timeout', 1, 'admin');
    assert.equal(f.bans.getBans().account['twitch:42'], true);
    assert.equal(f.bans.getBans().ip['192.0.2.1'], true);
    const persisted = f.state.read('bans');
    assert.equal(persisted.account['twitch:42'], true);
    assert.equal(f.reload().getAntiBotState().audit.length, 2);
});

test('legacy log sessions have no trustworthy account ID and can never trigger automation', async t => {
    const f = fixture(t); f.raster(false);
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: true }, 'admin');
    await f.api.runAntiBotAnalysis();
    for (const row of f.api.getAntiBotState().report.accounts) {
        assert.equal(row.accountId, null); assert.equal(row.autoEligible, false);
    }
    assert.deepEqual(Object.keys(f.bans.getBans().account), []);
    assert.deepEqual(Object.keys(f.bans.getBans().ip), []);
});

test('dismissing or unbanning suppresses automation for 24 hours without removing shared IP bans', async t => {
    const f = fixture(t); f.raster(); await f.api.runAntiBotAnalysis();
    const id = f.api.getAntiBotState().report.accounts[0].id;
    f.api.moderateAntiBotAccount(id, 'dismiss', 15, 'admin');
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: true }, 'admin');
    await f.api.runAntiBotAnalysis();
    assert.deepEqual(Object.keys(f.bans.getBans().account), []);
    f.api.moderateAntiBotAccount(id, 'restore', 15, 'admin');
    f.advance(1000);
    f.api.recordAntiBotPixel({ time: f.now(), area: 'twitch', uuid: 'session-a', ip: '192.0.2.1', x: 7, y: 5, color: '#ffffff' }, true);
    await f.api.runAntiBotAnalysis();
    assert.equal(f.bans.checkBan({ token: 'session-a' }), true);
    f.api.moderateAntiBotAccount(id, 'unban', 15, 'admin');
    assert.equal(f.bans.checkBan({ token: 'session-a' }), false);
    assert.equal(f.bans.checkBan({ ip: '192.0.2.1' }), true);
    await f.api.runAntiBotAnalysis();
    assert.equal(f.bans.checkBan({ token: 'session-a' }), false);
});

test('local accounts and admins are excluded from automatic actions', async t => {
    const f = fixture(t); f.raster(true, 'local');
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: true }, 'admin');
    await f.api.runAntiBotAnalysis();
    assert.equal(f.api.getAntiBotState().report.accounts[0].protected, true);
    assert.deepEqual(Object.keys(f.bans.getBans().account), []);
});

test('invalid settings are rejected and do not enable automation', t => {
    const f = fixture(t);
    for (const patch of [{ enabled: 'yes' }, { action: 'delete' }, { timeoutMinutes: 0 }, { windowMinutes: 1000 }, { minScore: 10 }, { minPixels: NaN }]) {
        assert.throws(() => f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, ...patch }, 'admin'));
        assert.equal(f.api.getAntiBotState().settings.enabled, false);
    }
});

test('failed or superseded worker analysis cannot issue automatic sanctions', async t => {
    const instances = [];
    class DelayedWorker extends EventEmitter { constructor() { super(); instances.push(this); } }
    const f = fixture(t, { Worker: DelayedWorker });
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: true }, 'admin');
    const failed = f.api.runAntiBotAnalysis();
    instances[0].emit('exit', 0); await failed;
    assert.match(f.api.getAntiBotState().error, /без отчёта/);
    const pending = f.api.runAntiBotAnalysis();
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: false }, 'admin');
    instances[1].emit('message', { accounts: [{ accountId: 'twitch:42', autoEligible: true }], groups: [] }); await pending;
    assert.equal(f.api.getAntiBotState().report, null);
    assert.deepEqual(Object.keys(f.bans.getBans().account), []);
});

test('overflowed evidence windows disable automatic sanctions even for eligible accounts', async t => {
    class FakeWorker extends EventEmitter {
        constructor() { super(); queueMicrotask(() => this.emit('message', { accounts: [{
            id: 'account:twitch:42', accountId: 'twitch:42', tokens: ['session-a'], ips: ['192.0.2.1'], services: ['twitch'],
            autoEligible: true, lastTimestamp: 1_800_000_000_000, signals: ['regular', 'raster_scan'], score: 90,
        }], groups: [] })); }
    }
    const f = fixture(t, { Worker: FakeWorker });
    f.api.updateAntiBotSettings({ ...f.api.defaultAntiBotSettings, enabled: true }, 'admin');
    for (let i = 0; i < 20001; i++) f.api.recordAntiBotPixel({
        time: f.now() - 21000 + i, area: 'twitch', uuid: 'session-a', x: i, y: 0, color: '#ffffff',
    }, true);
    await f.api.runAntiBotAnalysis();
    assert.equal(f.api.getAntiBotState().report.truncated, true);
    assert.equal(f.api.getAntiBotState().report.events, 20000);
    assert.equal(f.api.getAntiBotState().report.accounts[0].autoEligible, true);
    assert.deepEqual(Object.keys(f.bans.getBans().account), []);
});

test('shared IP or regular rhythm alone is not enough for automatic action', () => {
    const events = [];
    for (let i = 0; i < 50; i++) for (const account of ['a', 'b']) events.push({
        timestamp: 1000 + i * 6000, service: 'twitch', x: i * 20, y: account === 'a' ? 0 : 100,
        color: '#ffffff', uuid: account, accountId: `twitch:${account}`, ip: '192.0.2.1', nickname: account,
    });
    const result = buildSuspicions(events, { minScore: 50, minPixels: 20 });
    assert.equal(result.accounts.length, 2);
    assert.ok(result.accounts.every(row => row.signals.length === 1 && row.signals[0] === 'regular' && !row.autoEligible));
});
