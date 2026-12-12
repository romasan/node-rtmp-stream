const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
  }).outputText, { exports, Buffer, URL, URLSearchParams, console, ...globals,
    require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports;
}

const config = { server: { host: 'https://site.test', secure: false, auth: { steam: {
  key: 'steam-key', redirectUri: 'https://api.test/auth/steam/callback' } } } };

const parseCookies = cookies => (cookies || '').split(';')
  .map(item => item.split('='))
  .reduce((list, [key, value]) => ({ ...list, [key?.trim()]: value?.trim() }), {});

const oauth = load('../helpers/oauthState.ts', {
  crypto: require('node:crypto'),
  '../config.json': config,
  './parseCookies': { parseCookies },
});

test('state cookie is HttpOnly, Lax and accepted only when it matches', () => {
  const headers = {};
  const state = oauth.createOAuthState('steam', { setHeader: (name, value) => { headers[name] = value; } });
  const cookie = headers['Set-Cookie'];

  assert.match(state, /^[0-9a-f]{32}$/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);

  const request = { headers: { cookie: `oauth_state_steam=${state}` } };
  assert.equal(oauth.checkOAuthState('steam', request, state), true);
  assert.equal(oauth.checkOAuthState('steam', request, 'f'.repeat(32)), false);
  assert.equal(oauth.checkOAuthState('steam', { headers: {} }, state), false);
  assert.equal(oauth.checkOAuthState('steam', request, undefined), false);
});

test('loopback login moves to the configured callback hostname before setting state', () => {
  for (const provider of ['twitch', 'discord', 'steam']) {
    for (const [host, redirectUri, expected] of [
      ['127.0.0.1:1420', `http://localhost:8080/auth/${provider}/callback`, `http://localhost:8080/auth/${provider}`],
      ['localhost:1234', `http://127.0.0.1:8080/auth/${provider}/callback`, `http://127.0.0.1:8080/auth/${provider}`],
      ['[::1]:1420', `http://localhost:8080/auth/${provider}/callback`, `http://localhost:8080/auth/${provider}`],
      ['localhost:1420', `http://localhost:8080/auth/${provider}/callback`, undefined],
      ['127.0.0.1:1420', `https://api.pixelbattles.ru/auth/${provider}/callback`, undefined],
      ['foreign.test', `http://localhost:8080/auth/${provider}/callback`, undefined],
    ]) {
      const headers = {};
      let status;
      let ended = false;
      const handled = oauth.redirectOAuthToCallbackHost(provider, { headers: { host } }, {
        writeHead(value, values) { status = value; Object.assign(headers, values); },
        end() { ended = true; },
      }, redirectUri);
      assert.equal(handled, Boolean(expected), `${provider} ${host}`);
      assert.equal(headers.Location, expected);
      assert.equal(status, expected ? 302 : undefined);
      assert.equal(ended, Boolean(expected));
      assert.equal(headers['Set-Cookie'], undefined, 'state must be issued only on the callback hostname');
    }
  }
});

function steamFixture({ isValid = true, players = true } = {}) {
  let response;
  const fetches = [];
  const authorized = [];
  const fetch = async (target, options = {}) => {
    fetches.push({ target: String(target), options });
    if (String(target).startsWith('https://steamcommunity.com/openid/login')) {
      response = isValid ? 'ns:http://specs.openid.net/auth/2.0\nis_valid:true\n' : 'ns:http://specs.openid.net/auth/2.0\nis_valid:false\n';
      return { text: async () => response };
    }
    return { json: async () => ({ response: { players: players ? [{ steamid: '76561197960287930', personaname: 'Gabe' }] : [] } }) };
  };
  const steam = load('../api/auth/steam.ts', {
    'node-fetch': { __esModule: true, default: fetch },
    url: require('url'),
    '../../config.json': config,
    '../../utils': {
      authorizeUser: (token, data) => authorized.push({ token, data }),
      Log: () => {},
      ensureSession: req => req.token,
    },
    '../../helpers': oauth,
  });
  return { steam, fetches: () => fetches, authorized: () => authorized };
}

const callback = (state) => ({
  url: '/auth/steam/callback?openid.mode=id_res'
    + '&openid.op_endpoint=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Flogin'
    + '&openid.claimed_id=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F76561197960287930'
    + '&openid.identity=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F76561197960287930'
    + '&openid.return_to=https%3A%2F%2Fapi.test%2Fauth%2Fsteam%2Fcallback%3Fstate%3D' + state
    + '&openid.signed=claimed_id%2Cidentity%2Creturn_to'
    + '&openid.sig=whatever'
    + `&state=${state}`,
  token: 'session-token',
  headers: { cookie: `oauth_state_steam=${state}` },
});

test('forged Steam callback without a provider confirmation is rejected', async () => {
  const f = steamFixture();
  const res = { writeHead() {}, end() {} };

  // Attacker controls the URL: no op_endpoint, no signed list, no state.
  await f.steam.default({ url: '/auth/steam/callback?openid.claimed_id=http%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F76561197960287930', token: 'session-token', headers: {} }, res);

  assert.equal(f.authorized().length, 0);
  assert.equal(f.fetches().length, 0, 'an unsigned assertion must not reach Steam');
});

test('Steam callback is rejected when check_authentication says invalid', async () => {
  const f = steamFixture({ isValid: false });

  await f.steam.default(callback('a'.repeat(32)), { writeHead() {}, end() {} });

  assert.equal(f.authorized().length, 0);
  assert.equal(f.fetches().length, 1, 'the provider was asked to confirm the assertion');
});

test('Steam callback is rejected when the state cookie does not match', async () => {
  const f = steamFixture();
  const state = 'a'.repeat(32);

  await f.steam.default({ ...callback(state), headers: { cookie: `oauth_state_steam=${'b'.repeat(32)}` } }, { writeHead() {}, end() {} });

  assert.equal(f.authorized().length, 0);
});

test('confirmed Steam assertion with matching state authorizes the account', async () => {
  const f = steamFixture();
  const state = 'a'.repeat(32);
  const res = { writeHead() {}, end() {} };

  await f.steam.default(callback(state), res);

  assert.equal(f.authorized().length, 1);
  assert.equal(f.authorized()[0].token, 'session-token');
  assert.equal(f.authorized()[0].data.response.players[0].steamid, '76561197960287930');
  assert.equal(f.authorized()[0].data._authType, 'steam');
});

test('Steam redirect carries an opaque state into return_to', async () => {
  const f = steamFixture();
  let location;

  await f.steam.default({ url: '/auth/steam', token: '', headers: {} }, { writeHead: (status, headers) => { location = headers.Location; }, setHeader() {}, end() {} });

  const target = new URL(location);
  const state = target.searchParams.get('openid.return_to');

  assert.equal(target.origin + target.pathname, 'https://steamcommunity.com/openid/login');
  assert.match(new URL(state).searchParams.get('state'), /^[0-9a-f]{32}$/);
});
