const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto');

function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
  }).outputText, { exports, Buffer, URLSearchParams, console,
    require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports;
}

const BOT_TOKEN = 'bot-token';
const config = { server: { host: 'https://site.test', auth: { telegram: { token: BOT_TOKEN } } } };

function fixture(body = '') {
  const authorized = [];
  const telegram = load('../api/auth/telegram.ts', {
    crypto,
    url: require('node:url'),
    '../../config.json': config,
    '../../helpers': { getPostPayload: async () => body },
    '../../utils': {
      authorizeUser: (token, data) => authorized.push({ token, data }),
      Log: () => {},
      ensureSession: req => req.token,
    },
  });
  return { telegram, authorized };
}

function signed(params) {
  const secret = crypto.createHash('sha256').update(BOT_TOKEN).digest();
  const checkString = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('\n');
  return { ...params, hash: crypto.createHmac('sha256', secret).update(checkString).digest('hex') };
}

function signedWebApp(params) {
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const checkString = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('\n');
  return { ...params, hash: crypto.createHmac('sha256', secret).update(checkString).digest('hex') };
}

function request(params) {
  return {
    url: '/auth/telegram?' + new URLSearchParams(params).toString(),
    token: 'session-token',
    headers: {},
  };
}

const response = () => ({ writeHead() {}, end() {} });

test('a fresh signed Telegram login authorizes the account', async () => {
  const f = fixture();
  const params = signed({ auth_date: String(Math.floor(Date.now() / 1000) - 10), first_name: 'A', id: '1', username: 'alice' });

  await f.telegram.default(request(params), response());

  assert.equal(f.authorized.length, 1);
  assert.equal(f.authorized[0].data._authType, 'telegram');
});

test('an expired Telegram login is rejected even with a valid signature', async () => {
  const f = fixture();
  const params = signed({ auth_date: String(Math.floor(Date.now() / 1000) - 3600), first_name: 'A', id: '1', username: 'alice' });

  await f.telegram.default(request(params), response());

  assert.equal(f.authorized.length, 0);
});

test('a tampered Telegram payload is rejected', async () => {
  const f = fixture();
  const params = { ...signed({ auth_date: String(Math.floor(Date.now() / 1000)), id: '1' }), id: '2' };

  await f.telegram.default(request(params), response());

  assert.equal(f.authorized.length, 0);
});

test('a Mini App payload within a day is accepted even if older than five minutes', async () => {
  const params = signedWebApp({
    auth_date: String(Math.floor(Date.now() / 1000) - 3600),
    user: JSON.stringify({ id: 5, username: 'bob' }),
  });
  const f = fixture(new URLSearchParams(params).toString());

  await f.telegram.default({ url: '/auth/telegram/app', method: 'POST', token: 'session-token', headers: {} }, response());

  assert.equal(f.authorized.length, 1);
  assert.equal(f.authorized[0].data._authType, 'telegram');
});

test('a Mini App payload older than a day is rejected', async () => {
  const params = signedWebApp({
    auth_date: String(Math.floor(Date.now() / 1000) - 2 * 24 * 3600),
    user: JSON.stringify({ id: 5, username: 'bob' }),
  });
  const f = fixture(new URLSearchParams(params).toString());

  await f.telegram.default({ url: '/auth/telegram/app', method: 'POST', token: 'session-token', headers: {} }, response());

  assert.equal(f.authorized.length, 0);
});
