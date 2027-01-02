const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, dependencies) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, Date, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
    return exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
function bansFixture(data) {
    return load('../utils/bans.ts', { './db/state': { getStateDatabase: () => ({ read: () => data, write() {} }) }, './auth': { getAuthID: () => 'twitch:42' } });
}

test('selected pixel status distinguishes active nickname and IP bans and ignores mutes, account bans and expired terms', () => {
    const bans = bansFixture({ nick: { Player: true, Expired: Date.now() - 1000 }, ip: { '192.0.2.1': Date.now() + 60000 }, mute: { Muted: true }, account: { 'twitch:42': true } });
    assert.deepEqual(plain(bans.getPixelBanStatus('Player', '192.0.2.1')), { nick: true, ip: true });
    assert.deepEqual(plain(bans.getPixelBanStatus('Expired', '198.51.100.1')), { nick: false, ip: false });
    assert.deepEqual(plain(bans.getPixelBanStatus('Muted', undefined)), { nick: false, ip: false });
    assert.equal(bans.getPixelBanStatus('Other', '198.51.100.1,192.0.2.1').ip, true);
    bans.unban('nick', 'Player');
    assert.deepEqual(plain(bans.getPixelBanStatus('Player', '192.0.2.1')), { nick: false, ip: true });
});

test('pixel endpoint includes the two flags without exposing the full ban lists and avoids invented names for empty pixels', () => {
    const bans = bansFixture({ nick: { Player: true } });
    let author = { uuid: 'session', nickname: 'Player', time: 1000, area: 'twitch' };
    const pixel = load('../api/admin/pixel.ts', {
        '../../helpers': { getSearch: () => ({ x: '1', y: '2' }), getAllSessions: () => [] },
        '../../utils/stats': { getPixelAuthor: () => author, getPixelAuthorIPAddress: () => '192.0.2.1', getPixelColor: () => '#000000' },
        '../../utils/auth': { getUserData: () => ({}) }, '../../utils/bans': bans,
    }).pixel;
    const response = () => ({ writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.data = JSON.parse(body); } });
    const res = response(); pixel({ url: '/admin/pixel?x=1&y=2' }, res);
    assert.deepEqual(res.data.bans, { nick: true, ip: false });
    assert.equal(res.headers['Cache-Control'], 'no-store');
    author = { nickname: 'efined' };
    const empty = response(); pixel({ url: '/admin/pixel?x=1&y=2' }, empty);
    assert.equal(empty.data.name, ''); assert.equal(empty.data.bans.nick, false);
});
