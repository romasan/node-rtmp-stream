const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(provider, responses = [], validState = true) {
  const requests = [];
  const authorized = [];
  let sessions = 0;
  const exports = {};
  const dependencies = {
    url: require('node:url'),
    'node-fetch': async (url, options) => {
      requests.push({ url, options });
      assert.ok(responses.length, 'unexpected provider request');
      return responses.shift();
    },
    '../../helpers': {
      getPostPayload: async req => req.body,
      checkOAuthState: () => validState,
      createOAuthState: () => 'random-state',
    },
    '../../utils': {
      ensureSession: () => { sessions++; return 'issued-session'; },
      authorizeUser: (token, data) => authorized.push({ token, data }),
      Log() {},
    },
    '../../config.json': { server: { host: 'http://localhost:1234', auth: {
      twitch: { clientId: 'client', clientSecret: 'secret', redirectUri: 'http://localhost:8080/auth/twitch/callback' },
      twitchExtension: {},
    } } },
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(`../api/auth/${provider}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, { exports, URL, URLSearchParams, console,
    require: name => { assert.ok(name in dependencies, name); return dependencies[name]; },
  });
  return { requests, authorized, get sessions() { return sessions; }, async login(url, body) {
    const res = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = body; },
    };
    assert.equal(await exports.default({ url, method: body === undefined ? 'GET' : 'POST', body, headers: {} }, res), true);
    return res;
  } };
}

const twitchCallback = '/auth/twitch/callback?code=login-code&state=random-state';

test('Twitch exchanges the code in the POST body and then binds the verified profile', async () => {
  const f = fixture('twitch', [
    Response.json({ access_token: 'access' }),
    Response.json({ data: [{ id: '42', display_name: 'Painter' }] }),
  ]);
  const res = await f.login(twitchCallback);
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, 'http://localhost:1234');
  assert.equal(f.requests[0].url, 'https://id.twitch.tv/oauth2/token');
  assert.equal(f.requests[0].options.method, 'POST');
  assert.deepEqual(Object.fromEntries(f.requests[0].options.body), {
    client_id: 'client', client_secret: 'secret', code: 'login-code',
    grant_type: 'authorization_code', redirect_uri: 'http://localhost:8080/auth/twitch/callback',
  });
  assert.equal(f.requests[1].options.headers.Authorization, 'Bearer access');
  assert.equal(f.sessions, 1);
  assert.equal(f.authorized[0].token, 'issued-session');
  assert.equal(f.authorized[0].data._authType, 'twitch');
});

test('Twitch stops after a failed token exchange instead of requesting a profile with an invalid token', async () => {
  for (const response of [Response.json({ error: 'invalid_grant' }, { status: 400 }), Response.json({})]) {
    const f = fixture('twitch', [response]);
    const res = await f.login(twitchCallback);
    assert.equal(res.status, 200);
    assert.match(res.body, /Ошибка/);
    assert.equal(f.requests.length, 1);
    assert.equal(f.sessions, 0);
    assert.equal(f.authorized.length, 0);
  }
});

test('Twitch refuses a missing code, mismatched state or invalid profile', async () => {
  for (const [url, state, responses] of [
    ['/auth/twitch/callback?state=random-state', true, []],
    [twitchCallback, false, []],
    [twitchCallback, true, [Response.json({ access_token: 'access' }), Response.json({ data: [] })]],
  ]) {
    const f = fixture('twitch', responses, state);
    const res = await f.login(url);
    assert.equal(res.status, 200);
    assert.equal(f.sessions, 0);
    assert.equal(f.authorized.length, 0);
  }
});

test('VK accepts the SDK access token via POST and verifies it with user_info', async () => {
  const f = fixture('vk', [Response.json({ user: { user_id: '42', first_name: 'Painter' } })]);
  const res = await f.login('/auth/vk', 'access_token=vk-access');
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, 'http://localhost:1234');
  assert.equal(f.requests[0].url, 'https://id.vk.com/oauth2/user_info?client_id=52936975');
  assert.equal(f.requests[0].options.body.get('access_token'), 'vk-access');
  assert.equal(f.requests[0].options.method, 'POST');
  assert.equal(f.sessions, 1);
  assert.equal(f.authorized[0].data._authType, 'vk');
  assert.equal(f.authorized[0].data.user_id, '42');
});

test('VK still accepts a legacy ID-token callback through public_info', async () => {
  const f = fixture('vk', [Response.json({ user: { user_id: '42', first_name: 'Painter' } })]);
  assert.equal((await f.login('/auth/vk?token=legacy-id')).status, 302);
  assert.equal(f.requests[0].url, 'https://id.vk.com/oauth2/public_info?client_id=52936975');
  assert.equal(f.requests[0].options.body.get('id_token'), 'legacy-id');
});

test('VK never binds a session for missing tokens or unverified profiles', async () => {
  for (const [url, body, responses] of [
    ['/auth/vk?token=undefined', undefined, []],
    ['/auth/vk', 'access_token=', []],
    ['/auth/vk', 'access_token=bad', [Response.json({ error: 'invalid_token' }, { status: 401 })]],
    ['/auth/vk', 'access_token=bad', [Response.json({ user: {} })]],
  ]) {
    const f = fixture('vk', responses);
    const res = await f.login(url, body);
    assert.equal(res.status, 200);
    assert.match(res.body, /http:\/\/localhost:1234\/login\/\?vk/);
    assert.equal(f.sessions, 0);
    assert.equal(f.authorized.length, 0);
  }
});
