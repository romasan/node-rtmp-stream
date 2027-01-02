const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const ts = require('typescript');
const { createCanvas, Image } = require('canvas');
require('../../../tools/register-typescript');
const { StateDatabase } = require('../utils/db/state');
function load(file, deps) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
    }).outputText, { exports, Date, Buffer, console, require: name => {
        assert.ok(name in deps, name); return deps[name];
    } });
    return exports;
}
const line = (token, color, x = 0, y = 0, name = token, ip = '127.0.0.1', area = 'twitch', time = 1000) =>
    `${time};${area};${x};${y};${color};${token};${ip};${name}\n`;
const rgb = (canvas, x = 0, y = 0) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data).slice(0, 3);
async function fixture(t, history = line('good', '#ff0000') + line('bad', '#000000'), options = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-cleanup-'));
    fs.mkdirSync(path.join(root, 'db'));
    const log = path.join(root, 'db/pixels.log'), png = path.join(root, 'db/inout.png');
    fs.writeFileSync(log, history);
    const database = new StateDatabase(path.join(root, 'db/state.sqlite3'));
    const rootDep = { repoRoot: root };
    const disk = { ...fs, promises: { ...fs.promises } };
    let failRename = false;
    disk.renameSync = (from, to) => {
        if (failRename && to === png && from.endsWith('.tmp.png')) { failRename = false; throw new Error('simulated disk failure'); }
        return fs.renameSync(from, to);
    };
    let copyGate;
    disk.promises.copyFile = async (...args) => { if (copyGate) await copyGate; return fs.promises.copyFile(...args); };
    const pixels = load('../utils/pixels.ts', { '../repoRoot': rootDep, fs });
    const maintenance = load('../utils/canvasMaintenance.ts', {});
    const recovery = load('../utils/canvasCleanupRecovery.ts', { fs: disk, path, '../repoRoot': rootDep });
    const stats = load('../utils/stats.ts', {
        fs, readline: require('node:readline'), '../repoRoot': rootDep,
        '../helpers/formatDate': { formatDate: () => '2027-01-02-12' },
        '../helpers/shortArea': { shortArea: value => value.slice(0, 2), restoreArea: value => value },
        './log': { Log() {} }, './expands': { getExpand: () => geometry }, './antibot': { recordAntiBotPixel() {} },
        './antibotAnalysis': require('../utils/antibotAnalysis'),
    });
    const geometry = { width: 4, height: 3, shiftX: 1, shiftY: 1, colorScheme: 'COLORS_1' };
    let live, paused = options.paused ?? true, resets = 0;
    const frames = [];
    const service = load('../utils/canvasCleanup.ts', {
        fs: disk, path, readline: require('node:readline'), crypto: require('node:crypto'), canvas: { createCanvas },
        '../repoRoot': rootDep, './bans': { getBans: () => options.bans || { token: { bad: true } } },
        './db/state': { getStateDatabase: () => database }, './expands': { getExpand: () => geometry },
        './values': { getValue: () => paused }, './canvas': { getCanvas: () => live, prepareCanvasReplacement: next => () => { live = next; } },
        './stats': { ...stats, getStatus: () => true }, './pixels': pixels, './canvasMaintenance': maintenance,
        './canvasCleanupRecovery': recovery, './antibot': { resetAntiBotPixels: () => { resets++; } }, './ws': { spam: data => frames.push(data) },
    });
    const initial = await service.buildFilteredCanvas(log, fs.statSync(log).size, geometry, () => false, path.join(root, 'initial.log'));
    live = initial.canvas; stats.installStatsAccumulator(initial.stats);
    fs.writeFileSync(png, live.toBuffer());
    t.after(async () => { await pixels.closePixelsLog(); database.close(); fs.rmSync(root, { recursive: true, force: true }); });
    return { ...service, ...maintenance, ...recovery, root, log, png, geometry, stats, pixels, database, frames,
        canvas: () => live, resets: () => resets, pause: value => { paused = value; }, failRename: () => { failRename = true; },
        blockCopy: promise => { copyGate = promise; } };
}

test('preview replays earlier allowed pixels without mutating the live canvas, log, stats or pause', async t => {
    const f = await fixture(t, line('good', '#ff0000', -1, -1) + line('bad', '#000000', -1, -1) + line('bad', '#00ff00', 1, 0), { paused: false });
    const before = fs.readFileSync(f.log);
    const preview = await f.previewWithoutBanned();
    assert.deepEqual(rgb(preview.canvas), [255, 0, 0]);
    assert.deepEqual(rgb(preview.canvas, 2, 1), [255, 255, 255]);
    assert.deepEqual(rgb(f.canvas()), [0, 0, 0]);
    assert.deepEqual(fs.readFileSync(f.log), before);
    assert.equal(f.stats.getStats().totalCount, 3);
    assert.equal(preview.removed, 2);
    assert.equal(f.frames.length, 0);
    assert.equal(fs.readdirSync(path.join(f.root, 'db')).some(name => name.includes('backup')), false);
});

test('cleanup backs up exact history, removes banned records, rebuilds stats and redirects subsequent appends to the new log', async t => {
    const original = line('good', '#ff0000', 0, 0, 'Good;with;semicolons') + line('bad', '#000000') + line('admin', '#123456', 1, 0, 'Admin', '', '');
    const f = await fixture(t, original);
    const result = await f.removeBannedPixels();
    assert.equal(result.removed, 1); assert.equal(result.retained, 2);
    const backup = path.join(f.root, 'db', result.backup);
    assert.equal(fs.readFileSync(backup, 'utf8'), original);
    assert.equal(fs.readFileSync(f.log, 'utf8'), original.split('\n').filter(value => value && !value.includes(';bad;')).join('\n') + '\n');
    assert.deepEqual(rgb(f.canvas(), 1, 1), [255, 0, 0]);
    const saved = new Image(); saved.src = fs.readFileSync(f.png);
    const decoded = createCanvas(saved.width, saved.height); decoded.getContext('2d').drawImage(saved, 0, 0);
    assert.deepEqual(rgb(decoded, 1, 1), [255, 0, 0]);
    assert.equal(f.stats.getStats().totalCount, 2);
    assert.equal(f.stats.getPixelAuthor(0, 0).nickname, 'Good;with;semicolons');
    assert.equal(f.resets(), 1);
    assert.equal(f.frames.length, 1); assert.equal(f.frames[0].event, 'reloadCanvas');
    assert.deepEqual(JSON.parse(JSON.stringify(f.frames[0].payload)), f.geometry);
    assert.equal(f.isCanvasMaintenance(), false);
    f.pixels.pixelsLog({ uuid: 'after', x: 0, y: 1, color: '#ffffff', area: 'twitch', nickname: 'After' });
    await f.pixels.flushPixelsLog();
    assert.match(fs.readFileSync(f.log, 'utf8'), /;after;;After\n$/);
    assert.equal(fs.readFileSync(backup, 'utf8'), original);
    assert.equal(fs.existsSync(f.cleanupJournal), false);
});

test('clearing history requires pause and refuses concurrent admin mutations and another cleanup', async t => {
    const f = await fixture(t, undefined, { paused: false });
    await assert.rejects(f.removeBannedPixels(), /приостановите/);
    f.pause(true);
    const done = f.beginAdminWrite();
    await assert.rejects(f.removeBannedPixels(), /незавершённые/); done();
    let unblock;
    f.blockCopy(new Promise(resolve => { unblock = resolve; }));
    const running = f.removeBannedPixels();
    assert.equal(f.isCanvasMaintenance(), true);
    assert.throws(() => f.beginAdminWrite(), /обновляется/);
    await assert.rejects(f.removeBannedPixels(), /незавершённые/);
    unblock(); await running;
    assert.equal(f.isCanvasMaintenance(), false);
});

test('a corrupt history or failed PNG replacement preserves the original files, canvas and stats', async t => {
    for (const mode of ['invalid', 'rename']) {
        const f = await fixture(t);
        const beforeLog = fs.readFileSync(f.log), beforePNG = fs.readFileSync(f.png), beforeStats = JSON.stringify(f.stats.getStats());
        if (mode === 'invalid') fs.appendFileSync(f.log, 'invalid history\n');
        else f.failRename();
        await assert.rejects(f.removeBannedPixels(), mode === 'invalid' ? /строка/ : /simulated disk failure/);
        assert.equal(fs.readFileSync(f.log, 'utf8'), beforeLog.toString() + (mode === 'invalid' ? 'invalid history\n' : ''));
        assert.deepEqual(fs.readFileSync(f.png), beforePNG);
        assert.equal(JSON.stringify(f.stats.getStats()), beforeStats);
        assert.equal(f.isCanvasMaintenance(), false);
        assert.equal(f.frames.length, 0);
        assert.equal(fs.existsSync(f.cleanupJournal), false);
    }
});

test('recovery journal restores both files after an interrupted commit', async t => {
    const f = await fixture(t);
    const original = fs.readFileSync(f.log), originalPNG = fs.readFileSync(f.png);
    fs.copyFileSync(f.log, f.log + '.backup'); fs.copyFileSync(f.png, f.png + '.backup');
    fs.writeFileSync(f.cleanupJournal, JSON.stringify({ logBackup: 'pixels.log.backup', canvasBackup: 'inout.png.backup', logTemp: 'pixels.tmp', canvasTemp: 'canvas.tmp' }));
    fs.writeFileSync(f.log, 'interrupted'); fs.writeFileSync(f.png, 'interrupted');
    f.recoverCanvasCleanup();
    assert.deepEqual(fs.readFileSync(f.log), original); assert.deepEqual(fs.readFileSync(f.png), originalPNG);
    assert.equal(fs.existsSync(f.cleanupJournal), false);
});

test('matching includes active account, token, nickname and each IP; expired bans and chat mutes are ignored', async t => {
    const f = await fixture(t);
    const matches = f.bannedPixelMatcher({ account: { 'twitch:1': true }, token: { token: true, expired: 100 }, nick: { 'Nick;name': true }, ip: { '192.0.2.1': 5000 }, mute: { muted: true } }, {
        switched: [{ since: 0, account: 'twitch:1' }, { since: 2000, account: 'twitch:2' }],
    }, 1000);
    const pixel = (uuid, time = 1000, nickname = 'Player', ip = '') => ({ uuid, time, nickname, ip });
    assert.equal(matches(pixel('switched')), true); assert.equal(matches(pixel('switched', 3000)), false);
    assert.equal(matches(pixel('token')), true); assert.equal(matches(pixel('expired')), false);
    assert.equal(matches(pixel('other', 1000, 'Nick;name')), true);
    assert.equal(matches(pixel('other', 1000, 'muted')), false);
    assert.equal(matches(pixel('other', 1000, 'Player', '203.0.113.2, 192.0.2.1')), true);
});

test('account bindings persist after logout and track a session switching accounts', async t => {
    const f = await fixture(t);
    const auth = { sessions: { session: 'twitch:1' }, accounts: {}, authorized: {}, nicknames: {} };
    f.database.write('auth', auth);
    f.database.write('auth', { ...auth, sessions: { session: 'discord:2' } });
    f.database.saveLogout({ ...auth, sessions: {} }, { token: 'session', time: Date.now(), area: 'discord', name: 'Player' });
    const reopened = new StateDatabase(path.join(f.root, 'db/state.sqlite3'));
    const history = reopened.getPixelAccountIDs().session;
    assert.equal(history.length, 2); assert.equal(history[0].account, 'twitch:1'); assert.equal(history[1].account, 'discord:2');
    reopened.close();
});

test('an empty installation creates a log for startup statistics without holding a writer open across recovery', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-new-log-'));
    const pixels = load('../utils/pixels.ts', { '../repoRoot': { repoRoot: root }, fs });
    t.after(async () => { await pixels.closePixelsLog(); fs.rmSync(root, { recursive: true, force: true }); });
    assert.equal(fs.readFileSync(pixels.pixelsPath, 'utf8'), '');
    fs.renameSync(pixels.pixelsPath, pixels.pixelsPath + '.previous');
    pixels.pixelsLog({ x: 0, y: 0, uuid: 'new', area: 'twitch', color: '#ffffff' });
    await pixels.flushPixelsLog();
    assert.match(fs.readFileSync(pixels.pixelsPath, 'utf8'), /;new;;\n$/);
    assert.equal(fs.readFileSync(pixels.pixelsPath + '.previous', 'utf8'), '');
});
