const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const jwt = require('jsonwebtoken');
const secret = Buffer.from('a test key for functional verification only');
function load(file, deps, globals = {}) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText, { exports, Buffer, Date, URLSearchParams, console, ...globals,
        require(name) { assert.ok(name in deps, name); return deps[name]; } });
    return exports;
}
function fixture() {
    const authorized = [], removed = [], created = [], tickets = [];
    let banned = false, profiles = 0;
    const api = load('../api/twitch.ts', {
        jsonwebtoken: jwt, uuid: { v4: () => `issued-${created.length}` },
        '../config.json': { server: { originAlias: ['https://localhost:1421'], auth: {
            twitch: { clientId: 'site', clientSecret: 'site-secret' },
            twitchExtension: { extensionId: 'extension', jwtSecret: secret.toString('base64'), channelIds: ['123'] },
        } } },
        '../helpers': { getPostPayload: async req => req.body, getIPAddress: () => '192.0.2.1' },
        '../utils': { addSession: token => created.push(token), checkSession: token => created.includes(token),
            authorizeUser: (...args) => authorized.push(args), removeUser: token => removed.push(token),
            getUserByToken: () => ({ data: [{ id: '42', email: 'trusted@site.test' }] }), checkBan: () => banned },
        '../utils/twitchTransport': { issueTwitchTicket: (...args) => { tickets.push(args); return 'one-use-ticket'; } },
        './pix': { pix: (req, res) => { res.end('pixel-info'); } },
        'node-fetch': async url => {
            if (url.includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'app-access', expires_in: 3600 }) };
            profiles++; return { ok: true, json: async () => ({ data: [{ id: '42', display_name: 'Alice' }] }) };
        },
    });
    async function request(claims = {}, { method = 'POST', origin = 'https://extension.ext-twitch.tv', raw, pixel = false } = {}) {
        const payload = { role: 'viewer', opaque_user_id: 'Uopaque', channel_id: '123', exp: Math.floor(Date.now()/1000)+3600, ...claims };
        if (payload.exp === undefined) delete payload.exp;
        const token = raw || jwt.sign(payload, secret, { algorithm: 'HS256' });
        const req = { method, headers: { origin, authorization: `Bearer ${token}` }, body: { token }, url: '/twitch/pix?x=1&y=2' };
        const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { this.body = body; } };
        await (pixel ? api.twitchPixel : api.twitchSession)(req, res); return res;
    }
    return { request, authorized, removed, created, tickets, profiles: () => profiles, ban: () => { banned = true; } };
}
test('unlinked viewers can watch but never receive a game account authorization', async () => {
    const f = fixture(); const res = await f.request();
    assert.equal(res.status, 200); assert.equal(JSON.parse(res.body).isAuthorized, false);
    assert.equal(f.authorized.length, 0); assert.equal(f.profiles(), 0); assert.equal(f.created.length, 1);
});
test('shared Twitch ID binds the existing Twitch account and preserves trusted OAuth profile fields', async () => {
    const f = fixture(); await f.request({ user_id: '42' }); await f.request({ user_id: '42' });
    assert.equal(f.created.length, 1); assert.equal(f.profiles(), 1);
    assert.equal(f.authorized[0][1]._authType, 'twitch');
    assert.equal(f.authorized[0][1].data[0].id, '42'); assert.equal(f.authorized[0][1].data[0].email, 'trusted@site.test');
    assert.equal(f.tickets.length, 2);
});
test('identity revocation removes the authorization on the previous game session', async () => {
    const f = fixture(); await f.request({ user_id: '42' }); await f.request();
    assert.deepEqual(f.removed, ['issued-0']); assert.equal(f.created.length, 2);
});
test('invalid signature, expired JWT, missing expiry, external role and disallowed channel cannot create sessions', async () => {
    const f = fixture();
    for (const claims of [{ exp: 1 }, { exp: undefined }, { role: 'external' }, { channel_id: '999' }, { opaque_user_id: '' }]) {
        assert.equal((await f.request(claims)).status, 401);
    }
    assert.equal((await f.request({}, { raw: jwt.sign({ exp: 9999999999 }, Buffer.from('another test key')) })).status, 401);
    assert.equal(f.created.length, 0); assert.equal(f.authorized.length, 0);
});
test('unexpected origin, wrong method and bans prevent session allocation', async () => {
    const f = fixture();
    assert.equal((await f.request({}, { origin: 'https://other.ext-twitch.tv' })).status, 403);
    assert.equal((await f.request({}, { method: 'GET' })).status, 405);
    f.ban(); assert.equal((await f.request({ user_id: '42' })).status, 403);
    assert.equal(f.created.length, 0); assert.equal(f.profiles(), 0);
});
test('pixel details require current verified identity and a live extension session', async () => {
    const f = fixture();
    assert.equal((await f.request({}, { pixel: true, method: 'GET' })).status, 403);
    await f.request();
    assert.equal((await f.request({}, { pixel: true, method: 'GET' })).body, 'pixel-info');
    f.ban(); assert.equal((await f.request({}, { pixel: true, method: 'GET' })).status, 403);
});
test('WebSocket tickets are one-use, origin-bound, expiring and never use browser cookies', () => {
    let now = 1000; class Clock extends Date { static now() { return now; } }
    const transport = load('../utils/twitchTransport.ts', { crypto: require('node:crypto'), '../config.json': { server: { auth: { twitchExtension: { extensionId: 'extension' } } } } }, { Date: Clock });
    const origin = 'https://extension.ext-twitch.tv';
    const ticket = transport.issueTwitchTicket('server-session', origin, 60000);
    const req = { headers: { origin, cookie: 'token=unrelated', 'sec-websocket-protocol': `pixelbattle-twitch, ${ticket}` } };
    assert.equal(transport.consumeTwitchTicket({ headers: { ...req.headers, origin: 'https://other.test' } }), null);
    assert.equal(transport.consumeTwitchTicket(req).token, 'server-session');
    assert.equal(req.headers.authorization, 'Bearer server-session'); assert.equal(req.headers.cookie, undefined);
    assert.equal(transport.consumeTwitchTicket(req), null);
    const expired = transport.issueTwitchTicket('server-session', origin, 60000); now = 32000;
    assert.equal(transport.consumeTwitchTicket({ headers: { origin, 'sec-websocket-protocol': `pixelbattle-twitch, ${expired}` } }), null);
    assert.equal(transport.isTwitchOrigin(origin), true); assert.equal(transport.isTwitchOrigin('https://other.ext-twitch.tv'), false);
});
