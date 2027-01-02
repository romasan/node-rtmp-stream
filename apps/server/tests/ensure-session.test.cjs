require('../../../tools/register-typescript');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(require.resolve('../utils/sessions.ts'), 'utf8');
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;

function makeSessions(sessionFiles = new Set()) {
  const written = [];
  const tokens = [];
  const exports = {};
  const helpers = {
    validateToken: token => typeof token === 'string' && /^[0-9a-f][0-9a-f\-]{35}$/.test(token),
    getPathByToken: (token = '', prevalidate = true) => {
      if (prevalidate && !helpers.validateToken(token)) return '';
      return `/test/db/sessions/${token.slice(0, 2)}/${token}`;
    },
    parseCookies: (cookies = '') => cookies.split(';').reduce((list, item) => {
      const [key, value] = item.split('=');
      return { ...list, [key?.trim()]: value?.trim() };
    }, {}),
    getIPAddress: () => '192.0.2.1',
    addSessionForIP: () => {},
  };
  const sessionFS = {
    existsSync: path => path === '/test/db/list' || sessionFiles.has(path),
    createReadStream: () => ({}),
    createWriteStream: () => ({ write: token => tokens.push(token) }),
    writeFileSync: (path, content) => { sessionFiles.add(path); written.push({ path, content }); },
    appendFileSync: (path, content) => written.push({ path, content }),
    mkdirSync() {},
    writeFile() {},
  };
  vm.runInNewContext(transpiled, {
    exports, Buffer, Date, URL, console,
    require: (name) => {
      switch (name) {
        case '../repoRoot': return { repoRoot: '/test' };
        case 'fs': return sessionFS;
        case 'readline': return { createInterface: () => ({ on() {} }) };
        case 'path': return require('path');
        case 'uuid': return { v4: () => 'abcdef12-3456-4abc-8def-0123456789ab' };
        case '../helpers': return helpers;
        case '../config.json': return { server: { secure: false } };
        default: throw new Error(`unexpected require ${name}`);
      }
    },
  });
  const response = () => {
    const headers = {};
    return { headers, setHeader: (name, value) => { headers[name] = value; } };
  };
  return { sessions: exports, helpers, sessionFS, ensureSession: exports.ensureSession, response, written, tokens, sessionFiles };
}

test('ensureSession keeps a token whose session file exists', () => {
  const live = 'abcdef12-3456-4abc-8def-0123456789ab';
  const f = makeSessions(new Set([`/test/db/sessions/ab/${live}`]));
  const res = f.response();

  assert.equal(f.ensureSession({ headers: { cookie: `token=${live}` }, socket: {} }, res), live);
  assert.equal(res.headers['Set-Cookie'], undefined);
  assert.equal(f.written.length, 0);
});

test('ensureSession issues a session and cookie when the browser has none', () => {
  const f = makeSessions();
  const res = f.response();
  const token = f.ensureSession({ headers: {}, socket: {} }, res);

  assert.match(token, /^[0-9a-f][0-9a-f-]{35}$/);
  assert.match(res.headers['Set-Cookie'], new RegExp(`^token=${token}; .*HttpOnly`));
  assert.ok(f.sessionFiles.has(`/test/db/sessions/${token.slice(0, 2)}/${token}`));
  assert.ok(f.tokens.some(entry => entry.trim() === token));
});

test('ensureSession replaces a stale cookie that has no session file', () => {
  const f = makeSessions();
  const res = f.response();
  const stale = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const token = f.ensureSession({ headers: { cookie: `token=${stale}` }, socket: {} }, res);

  assert.notEqual(token, stale);
  assert.match(res.headers['Set-Cookie'], new RegExp(`^token=${token};`));
});

test('ensureSession ignores a malformed cookie instead of trusting it', () => {
  const f = makeSessions();
  const res = f.response();
  const token = f.ensureSession({ headers: { cookie: 'token=../../etc/passwd' }, socket: {} }, res);

  assert.match(token, /^[0-9a-f][0-9a-f-]{35}$/);
  assert.match(res.headers['Set-Cookie'], new RegExp(`^token=${token};`));
});

// Exercise the real login handler, session issuance and authorization guard together.
// Mocking ensureSession or authorizeUser here would hide the original silent failure.
function makeLogin(sessionFiles) {
  const f = makeSessions(sessionFiles);
  function load(file, dependencies) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText, { exports, Buffer, Date, URL, URLSearchParams, console,
      require: name => { assert.ok(name in dependencies, name); return dependencies[name]; },
    });
    return exports;
  }
  const auth = load('../utils/auth.ts', {
    '../constants/moderation': require('../constants/moderation'),
    './db/state': { getStateDatabase: () => require('./helpers/memory-state.cjs')() },
    '../repoRoot': { repoRoot: '/test' },
    fs: f.sessionFS,
    '../helpers': f.helpers,
    './sessions': f.sessions,
    './log': { Log() {} },
    '../config.json': {},
  });
  const local = load('../api/auth/local.ts', {
    '../../helpers': { getPostPayload: async req => req.body },
    '../../utils': { ...f.sessions, ...auth, Log() {} },
    '../../config.json': { localAuth: true, server: { host: 'http://localhost:1234' } },
  }).default;
  return { ...f, auth, login: async (cookie = '', body = 'login=test&password=test') => {
    const res = f.response();
    res.writeHead = (status, headers) => { res.status = status; Object.assign(res.headers, headers); };
    res.end = body => { res.body = body; };
    assert.equal(await local({ url: '/auth/local', method: 'POST', headers: { cookie }, body, socket: {} }, res), true);
    return res;
  } };
}

for (const cookie of ['', 'token=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'token=../../etc/passwd']) {
  test(`login binds an issued session before redirecting with ${cookie || 'no cookie'}`, async () => {
    const f = makeLogin();
    const res = await f.login(cookie);
    assert.match(res.headers['Set-Cookie'] || '', /^token=[^;]+;/, 'successful login must issue a session cookie');
    const token = res.headers['Set-Cookie'].match(/^token=([^;]+)/)[1];

    assert.equal(res.status, 302);
    assert.equal(res.headers.Location, 'http://localhost:1234');
    assert.equal(f.sessions.checkSession(token), true);
    assert.equal(f.auth.getAuthID(token), 'local:test');
    assert.equal(f.auth.getUserData(token).name, 'test');
  });
}

test('login preserves the live game session so its cookie still identifies the account', async () => {
  const live = '11111111-2222-4333-8444-555555555555';
  const f = makeLogin(new Set([`/test/db/sessions/11/${live}`]));
  const res = await f.login(`token=${live}`);

  assert.equal(res.status, 302);
  assert.equal(res.headers['Set-Cookie'], undefined);
  assert.equal(f.auth.getAuthID(live), 'local:test');
  assert.equal(f.written.length, 0);
});

test('incorrect credentials never create or authorize a session', async () => {
  const f = makeLogin();
  const res = await f.login('', 'login=test&password=wrong');

  assert.equal(res.status, 200);
  assert.equal(res.headers['Set-Cookie'], undefined);
  assert.equal(f.written.length, 0);
  assert.equal(f.auth.getAuthID('abcdef12-3456-4abc-8def-0123456789ab'), undefined);
});
