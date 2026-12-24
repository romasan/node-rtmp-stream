const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
    let resets = 0;
    const utils = { getToken: () => 'session', getStatus: () => true, checkSession: () => true,
        checkUserAuthByToken: () => true, checkBan: () => false, Log() {}, resetCountdownTemp: () => { resets++; } };
    const deps = { '../repoRoot': { repoRoot: '/repo' }, '/repo/package.json': { version: 'test' },
        './twitch': {}, '../utils/twitchTransport': { isTwitchOrigin: () => false },
        '../config.json': { server: { origin: 'https://game.test' } }, '../helpers': { getIPAddress: () => '192.0.2.1' }, '../utils': utils,
        fs: { createReadStream: () => { assert.fail('Banned requests must not generate a random-data stream'); } },
    };
    for (const file of ['twitch', 'steam', 'discord', 'telegram', 'vk']) deps[`./auth/${file}`] = async () => false;
    deps['./auth/local'] = async (req, res) => { res.end('authorized'); return true; };
    for (const file of ['admin', 'start', 'pix', 'chat', 'messages', 'logout', 'stats', 'stream']) deps[`./${file}`] = {};
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../api/index.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText, { exports, __dirname: '/test', require: name => { assert.ok(name in deps, name); return deps[name]; } });
    return { api: exports, utils, resets: () => resets };
}

test('successful authentication does not reset an account cooldown', async () => {
    const f = fixture();
    await f.api.webServerHandler({ url: '/auth/local', method: 'GET', headers: {} }, { setHeader() {}, end() {}, writeHead() {} });
    assert.equal(f.resets(), 0);
});
test('banned HTTP requests receive a bounded failure response', async () => {
    const f = fixture(); f.utils.checkBan = () => true;
    const response = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
    await f.api.webServerHandler({ url: '/pix', method: 'GET', headers: {} }, response);
    assert.equal(response.status, 403); assert.equal(response.body, 'fail');
});
