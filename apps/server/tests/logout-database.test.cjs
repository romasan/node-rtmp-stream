const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
require('../../../tools/register-typescript');
const { StateDatabase } = require('../utils/db/state');
const { migrateLogoutToDatabase, parseLogoutLog } = require('../../../tools/migrateLogoutToDatabase');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-logout-'));
    const filename = path.join(root, 'db.sqlite3');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return { root, filename };
}
function rows(filename) {
    const db = new DatabaseSync(filename);
    try { return db.prepare('SELECT time, token, area, name FROM logout_events ORDER BY id').all().map(row => ({ ...row })); }
    finally { db.close(); }
}

test('logout log migration preserves duplicates, Unicode, semicolons and live events; reruns do not duplicate records', t => {
    const { root, filename } = fixture(t);
    const source = '100;old;vk;Имя;Фамилия\r\n\r\n100;old;vk;Имя;Фамилия\r\n200;other;;';
    fs.writeFileSync(path.join(root, 'logout.log'), source);
    const db = new StateDatabase(filename);
    const live = { time: 300, token: 'live', area: 'local', name: 'Now' };
    db.saveLogout({ sessions: {} }, live);
    db.close();
    assert.equal(migrateLogoutToDatabase(root, filename), 3);
    assert.deepEqual(rows(filename), [live, ...parseLogoutLog(source)]);
    assert.equal(migrateLogoutToDatabase(root, filename), 0);
    assert.equal(rows(filename).length, 4);
    assert.equal(fs.readFileSync(path.join(root, 'logout.log'), 'utf8'), source);
});

test('missing or malformed logs fail before creating a database and identify only the failing line', t => {
    const { root, filename } = fixture(t);
    assert.throws(() => migrateLogoutToDatabase(root, filename), /ENOENT/);
    for (const bad of ['bad;secret;local;Name', '1;;local;Name', '1;token;local', '9007199254740992;token;local;Name']) {
        fs.writeFileSync(path.join(root, 'logout.log'), `10;valid;local;Name\n${bad}`);
        assert.throws(() => migrateLogoutToDatabase(root, filename), /^Error: Invalid logout.log record at line 2$/);
        assert.equal(fs.existsSync(filename), false);
    }
});

test('empty logout logs are marked as migrated', t => {
    const { root, filename } = fixture(t);
    fs.writeFileSync(path.join(root, 'logout.log'), '\n');
    assert.equal(migrateLogoutToDatabase(root, filename), 0);
    fs.writeFileSync(path.join(root, 'logout.log'), '1;token;local;Name');
    assert.equal(migrateLogoutToDatabase(root, filename), 0);
    assert.deepEqual(rows(filename), []);
});

test('logout events and auth changes commit together, and a failed audit insert rolls back auth', t => {
    const { filename } = fixture(t);
    const db = new StateDatabase(filename);
    try {
        const auth = { sessions: { token: 'local:1' } };
        db.write('auth', auth);
        assert.throws(() => db.saveLogout({ sessions: {} }, { time: 1, token: 'token', area: 'local', name: null }), /NOT NULL/);
        assert.deepEqual(JSON.parse(JSON.stringify(db.read('auth'))), auth);
        assert.deepEqual(rows(filename), []);
        const event = { time: 2, token: 'token', area: 'local', name: 'Name' };
        db.saveLogout({ sessions: {} }, event);
        assert.deepEqual(db.read('auth'), {});
        assert.deepEqual(rows(filename), [event]);
    } finally { db.close(); }
});

test('failed logout migration rolls back imported events and its marker, allowing a successful retry', t => {
    const { root, filename } = fixture(t);
    fs.writeFileSync(path.join(root, 'logout.log'), '1;first;local;First\n2;second;local;Second\n');
    const db = new StateDatabase(filename);
    db.close();
    const sql = new DatabaseSync(filename);
    try {
        sql.exec("CREATE TRIGGER fail_logout BEFORE INSERT ON logout_events WHEN NEW.token = 'second' BEGIN SELECT RAISE(ABORT, 'test failure'); END");
        assert.throws(() => migrateLogoutToDatabase(root, filename), /test failure/);
        assert.equal(sql.prepare('SELECT count(*) AS count FROM logout_events').get().count, 0);
        assert.equal(sql.prepare("SELECT count(*) AS count FROM json_migrations WHERE name = 'logout_log'").get().count, 0);
        sql.exec('DROP TRIGGER fail_logout');
        assert.equal(migrateLogoutToDatabase(root, filename), 2);
    } finally { sql.close(); }
});

test('prepareSessions combines live session tokens with historical SQLite logout tokens', t => {
    const { filename } = fixture(t);
    const db = new StateDatabase(filename);
    try {
        db.write('auth', { sessions: { current: 'local:1', shared: 'local:2' } });
        db.migrateLogoutLog([
            { time: 1, token: 'old', area: 'local', name: 'Old' },
            { time: 2, token: 'old', area: 'local', name: 'Old' },
            { time: 3, token: 'shared', area: 'local', name: 'Shared' },
        ]);
        const module = { exports: {} };
        const output = [];
        vm.runInNewContext(fs.readFileSync(require.resolve('../../../tools/prepareSessions.js'), 'utf8'), {
            module, console: { log: (...args) => output.push(args) },
            require: name => {
                if (name === './register-typescript') return {};
                if (name === '../apps/server/utils/db/state') return { getStateDatabase: () => db };
                throw new Error(`Unexpected dependency: ${name}`);
            },
        });
        module.exports.prepareSessions();
        assert.deepEqual(output, [['====', 3]]);
    } finally { db.close(); }
});
