const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
require('../../../tools/register-typescript');
const { StateDatabase } = require('../utils/db/state');
const { migrate } = require('../../../tools/migrateJsonToDatabase');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-state-'));
    const filename = path.join(root, 'db.sqlite3');
    const databases = [];
    const open = () => { const db = new StateDatabase(filename); databases.push(db); return db; };
    t.after(() => {
        for (const db of databases) db.close();
        fs.rmSync(root, { recursive: true, force: true });
    });
    return { root, filename, open };
}
function load(file, dependencies) {
    const exports = {};
    const source = ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, { exports, Date, console, require: name => {
        assert.ok(name in dependencies, name);
        return dependencies[name];
    } });
    return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const authData = {
    sessions: { 'token-a': 'local:42', 'token-b': 'local:42' },
    accounts: { 'local:42': ['token-a', 'token-b'] },
    authorized: { 'local:42': { _authType: 'local', id: '42', name: 'Player', role: 'admin' } },
    nicknames: { local: { Player: 'local:42' } },
};
const countdownData = { authorized: [[0, 10, 3], [11, null, 5]], guest: [[0, null, 30]] };
const bansData = { account: { 'local:42': true }, token: { old: 100 }, ip: { '192.0.2.1': Date.now() + 60000 }, nick: {}, mute: { Player: true } };

function writeSources(root) {
    for (const [name, data] of Object.entries({ auth: authData, countdown: countdownData, bans: bansData })) {
        fs.writeFileSync(path.join(root, `${name}.json`), JSON.stringify(data));
    }
}

test('migration preserves all records and source files; repeated runs never restore removed records', t => {
    const f = fixture(t); writeSources(f.root);
    const source = fs.readFileSync(path.join(f.root, 'auth.json'), 'utf8');
    assert.deepEqual(migrate(['auth', 'countdown', 'bans'], f.root, f.filename), ['auth', 'countdown', 'bans']);
    const db = f.open();
    assert.deepEqual(plain(db.read('auth')), authData);
    assert.deepEqual(plain(db.read('countdown')), countdownData);
    assert.deepEqual({ nick: {}, ...plain(db.read('bans')) }, bansData);
    db.write('bans', {});
    assert.deepEqual(migrate(['auth', 'countdown', 'bans'], f.root, f.filename), []);
    assert.deepEqual(db.read('bans'), {});
    assert.equal(fs.readFileSync(path.join(f.root, 'auth.json'), 'utf8'), source);
});

test('migration refuses occupied tables and rolls back all requested datasets', t => {
    const f = fixture(t); writeSources(f.root);
    const db = f.open(); db.write('bans', { ip: { existing: true } });
    assert.throws(() => migrate(['auth', 'countdown', 'bans'], f.root, f.filename), /already contains/);
    assert.deepEqual(db.read('auth'), {});
    assert.deepEqual(db.read('countdown'), {});
    assert.deepEqual(plain(db.read('bans')), { ip: { existing: true } });
    db.write('bans', {});
    assert.deepEqual(migrate(['auth', 'countdown', 'bans'], f.root, f.filename), ['auth', 'countdown', 'bans']);
});

test('invalid or missing source aborts before creating the destination', t => {
    const f = fixture(t); writeSources(f.root);
    fs.writeFileSync(path.join(f.root, 'countdown.json'), '{');
    assert.throws(() => migrate(['auth', 'countdown'], f.root, f.filename));
    assert.equal(fs.existsSync(f.filename), false);
    fs.writeFileSync(path.join(f.root, 'countdown.json'), '{"guest":{}}');
    assert.throws(() => migrate(['auth', 'countdown'], f.root, f.filename), /Invalid countdown/);
    fs.unlinkSync(path.join(f.root, 'auth.json'));
    assert.throws(() => migrate(['auth'], f.root, f.filename), /ENOENT/);
    assert.equal(fs.existsSync(f.filename), false);
});

test('auth, bans and countdown load SQLite at startup and persist logout, expiry and edits across restart', t => {
    const f = fixture(t); writeSources(f.root);
    migrate(['auth', 'countdown', 'bans'], f.root, f.filename);
    const db = f.open();
    const state = { getStateDatabase: () => db };
    const authDeps = {
        '../constants/moderation': require('../constants/moderation'),
        '../repoRoot': { repoRoot: f.root }, './db/state': state,
        fs: { createWriteStream: () => ({ write() {} }) },
        '../helpers': { validateToken: () => true }, './sessions': { checkSession: () => true },
        './log': { Log() {} }, '../config.json': {},
    };
    const auth = load('../utils/auth.ts', authDeps);
    assert.equal(auth.getAuthID('token-a'), 'local:42');
    auth.removeUser('token-a');
    assert.deepEqual(db.getLogoutTokens(), ['token-a']);
    auth.removeUser('token-a');
    const { DatabaseSync } = require('node:sqlite');
    const audit = new DatabaseSync(f.filename);
    try {
        const event = audit.prepare('SELECT time, token, area, name FROM logout_events').get();
        assert.equal(event.token, 'token-a');
        assert.equal(event.area, 'local');
        assert.equal(event.name, 'Player');
        assert.ok(Number.isSafeInteger(event.time));
        assert.equal(audit.prepare('SELECT count(*) AS count FROM logout_events').get().count, 1);
    } finally { audit.close(); }
    const reloadedAuth = load('../utils/auth.ts', authDeps);
    assert.equal(reloadedAuth.getAuthID('token-a'), undefined);
    assert.equal(reloadedAuth.getAuthID('token-b'), 'local:42');
    reloadedAuth.authorizeUser('token-c', { _authType: 'local', id: '43', name: 'Other' });
    assert.equal(load('../utils/auth.ts', authDeps).getAuthID('token-c'), 'local:43');

    const bansDeps = { './db/state': state, './auth': auth };
    let bans = load('../utils/bans.ts', bansDeps);
    assert.equal(bans.checkBan({ token: 'token-b' }), true);
    assert.equal(bans.checkBan({ token: 'old' }), false);
    assert.equal(db.read('bans').token?.old, undefined);
    bans.unban('account', 'local:42');
    bans.ban('nick', 'Other', 0);
    bans = load('../utils/bans.ts', bansDeps);
    assert.equal(bans.checkBan({ token: 'token-b' }), false);
    assert.equal(bans.checkBan({ nick: 'Other' }), true);

    const countdownDeps = { './db/state': state, './auth': auth, '../helpers': { inRange: () => true } };
    const countdown = load('../utils/countdown.ts', countdownDeps);
    assert.deepEqual(plain(countdown.getCountdownRanges()), countdownData);
    countdown.updateCountdownRanges({ guest: [[0, null, 12]] });
    const restartedCountdown = load('../utils/countdown.ts', countdownDeps);
    assert.equal(restartedCountdown.getCountdown('guest-session', 1), 12);
    // No runtime fallback to the old JSON files.
    assert.equal(fs.readFileSync(path.join(f.root, 'auth.json'), 'utf8'), JSON.stringify(authData));
    assert.equal(fs.readFileSync(path.join(f.root, 'countdown.json'), 'utf8'), JSON.stringify(countdownData));
});

test('state writes preserve chat and migration supports separate datasets', t => {
    const f = fixture(t); writeSources(f.root);
    const { DatabaseSync } = require('node:sqlite');
    const chat = new DatabaseSync(f.filename);
    chat.exec("CREATE TABLE chat (text TEXT); INSERT INTO chat VALUES ('keep me')");
    t.after(() => chat.close());
    for (const name of ['auth', 'countdown', 'bans']) migrate([name], f.root, f.filename);
    assert.equal(chat.prepare('SELECT text FROM chat').get().text, 'keep me');
});

test('legacy single-account pixel_accounts table is upgraded without losing links', t => {
    const f = fixture(t);
    const { DatabaseSync } = require('node:sqlite');
    const legacy = new DatabaseSync(f.filename);
    legacy.exec("CREATE TABLE pixel_accounts (token TEXT PRIMARY KEY, account TEXT NOT NULL); INSERT INTO pixel_accounts VALUES ('token-a', 'local:42')");
    legacy.close();
    const db = f.open();
    assert.deepEqual(plain(db.getPixelAccountIDs()), { 'token-a': [{ since: 0, account: 'local:42' }] });
    const reopened = f.open();
    assert.deepEqual(plain(reopened.getPixelAccountIDs()), { 'token-a': [{ since: 0, account: 'local:42' }] });
});

test('rebuilding chat from the log preserves migrated auth, countdown, bans and migration markers', async t => {
    const f = fixture(t);
    const root = path.join(f.root, 'project');
    const directory = path.join(root, 'db');
    fs.mkdirSync(directory, { recursive: true });
    fs.mkdirSync(path.join(root, 'tools'));
    writeSources(directory);
    const filename = path.join(directory, 'db.sqlite3');
    migrate(['auth', 'countdown', 'bans'], directory, filename);
    const state = new StateDatabase(filename);
    state.migrateLogoutLog([{ time: 1, token: 'old', area: 'local', name: 'Old' }]);
    state.close();
    fs.writeFileSync(path.join(directory, 'messages.log'), '123;Player;local;token;old-id;hello\n');
    const module = { exports: {} };
    await new Promise((resolve, reject) => {
        vm.runInNewContext(fs.readFileSync(require.resolve('../../../tools/prepareDatabase.js'), 'utf8'), {
            module, require, __dirname: path.join(root, 'tools'),
            console: { log: resolve },
        });
        try { module.exports.prepareDatabase(); } catch (error) { reject(error); }
    });
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(filename);
    try {
        assert.equal(db.prepare('SELECT text FROM chat').get().text, 'hello');
        assert.equal(db.prepare('SELECT count(*) AS count FROM json_migrations').get().count, 4);
        assert.equal(db.prepare('SELECT count(*) AS count FROM auth_entries').get().count, 5);
        assert.equal(db.prepare('SELECT count(*) AS count FROM countdown_ranges').get().count, 2);
        assert.equal(db.prepare('SELECT count(*) AS count FROM bans').get().count, 4);
        assert.equal(db.prepare('SELECT count(*) AS count FROM logout_events').get().count, 1);
    } finally { db.close(); }
});
