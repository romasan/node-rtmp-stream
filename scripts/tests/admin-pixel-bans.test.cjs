const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const directory = path.resolve(__dirname, '../../apps/admin/src/components/Tools/components');
function fixture(fetch) {
    const load = (file, dependencies) => {
        const exports = {};
        const code = ts.transpileModule(fs.readFileSync(path.join(directory, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
        new Function('require', 'exports', 'fetch', code)(name => dependencies[name], exports, fetch);
        return exports;
    };
    const helpers = { APIhost: 'http://admin.test' };
    const bans = load('Bans/api.ts', { '../../helpers': helpers });
    return load('PixelStats/api.ts', { '../../helpers': helpers, '../Bans/api': bans });
}

test('quick bans send the displayed nickname or all displayed IPs as permanent bans', async () => {
    const requests = [];
    const api = fixture(async (url, options) => { requests.push({ url, options }); return new Response('ok'); });
    await api.banPixelAuthor('nick', ' Player;日本語 ', '192.0.2.1');
    await api.banPixelAuthor('ip', 'Player', '192.0.2.1,  198.51.100.2');
    assert.deepEqual(requests.map(request => JSON.parse(request.options.body)), [
        { type: 'nick', value: ' Player;日本語 ' }, { type: 'ip', value: '192.0.2.1, 198.51.100.2' },
    ]);
    assert.ok(requests.every(({ url, options }) => url.endsWith('/admin/ban') && options.method === 'PUT' && options.credentials === 'include'));
});

test('combined action applies both bans and reports partial failures without hiding successful changes', async () => {
    const calls = [];
    const api = fixture(async (_url, options) => {
        const payload = JSON.parse(options.body); calls.push(payload);
        return payload.type === 'ip' ? new Response('fail', { status: 409 }) : new Response('ok');
    });
    const results = await api.banPixelAuthor('both', 'Player', '192.0.2.1');
    assert.deepEqual(calls.map(item => item.type).sort(), ['ip', 'nick']);
    assert.ok(results.find(item => item.type === 'ip').error);
    assert.equal(results.find(item => item.type === 'nick').error, undefined);
});

test('combined action refuses incomplete targets before sending any request and reports denied permissions', async () => {
    let calls = 0;
    const api = fixture(async () => { calls++; return new Response('', { status: 403 }); });
    await assert.rejects(api.banPixelAuthor('both', '', '192.0.2.1'), /нет нужного/);
    await assert.rejects(api.banPixelAuthor('both', 'Player', ''), /нет нужного/);
    assert.equal(calls, 0);
    const result = await api.banPixelAuthor('nick', 'Player', '');
    assert.match(result[0].error, /прав/);
});

test('pixel reload bypasses caches, supports cancellation and rejects mismatched coordinates', async () => {
    const controller = new AbortController();
    const api = fixture(async (url, options) => {
        assert.equal(url, 'http://admin.test/admin/pixel?x=-2&y=3');
        assert.equal(options.cache, 'no-store'); assert.equal(options.signal, controller.signal);
        return Response.json({ x: '-2', y: '3', name: 'Player', bans: { nick: true, ip: false } });
    });
    assert.deepEqual((await api.loadPixel(-2, 3, controller.signal)).bans, { nick: true, ip: false });
    const other = fixture(async () => Response.json({ x: 1, y: 1 }));
    await assert.rejects(other.loadPixel(-2, 3), /некорректные/);
});
