require('../../../tools/register-typescript');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(require.resolve('../utils/auth.ts'), 'utf8');
const transpiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;

function makeAuth() {
  const live = new Set();
  const files = new Map();
  const writes = [];
  const exports = {};
  vm.runInNewContext(transpiled, {
    exports, Buffer, Date, URL, console,
    require: (name) => {
      switch (name) {
        case '../constants/moderation': return require('../constants/moderation');
        case './db/state': return { getStateDatabase: () => ({ read: () => ({}), write: (name, data) => writes.push(JSON.stringify(data)), saveLogout: (data) => writes.push(JSON.stringify(data)) }) };
        case '../repoRoot': return { repoRoot: '/test' };
        case 'fs': return {
          existsSync: () => false,
          createWriteStream: () => ({ write() {} }),
          writeFile: (file, data) => writes.push(data),
          statSync: (file) => {
            if (!files.has(file)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
            return { mtimeMs: files.get(file) };
          },
        };
        case '../helpers': return {
          validateToken: (token) => typeof token === 'string' && /^[A-Za-z0-9-]+$/.test(token),
          getPathByToken: (token) => `/test/db/sessions/${token}`,
        };
        case './sessions': return { checkSession: (token) => live.has(token) };
        case './log': return { Log() {} };
        case '../config.json': return { moderatorNicks: '', moderatorIds: '' };
        default: throw new Error(`unexpected require ${name}`);
      }
    },
  });
  const login = (token, id = 'account', name = 'player', area = 'local') => {
    live.add(token);
    files.set(`/test/db/sessions/${token}`, Date.now());
    const data = area === 'twitch'
      ? { _authType: 'twitch', data: [{ id, display_name: name }] }
      : { _authType: 'local', id, name };
    exports.authorizeUser(token, data);
  };
  return { auth: exports, live, files, writes, login };
}

test('a token without a live session cannot be bound to an account', () => {
  const { auth, login } = makeAuth();
  auth.authorizeUser('forged-token', { _authType: 'local', id: 'victim', name: 'victim' });
  assert.equal(auth.getAuthID('forged-token'), undefined);
  assert.equal(auth.getUserData('forged-token').id, undefined);

  login('real-token', 'account');
  assert.equal(auth.getAuthID('real-token'), 'local:account');
});

test('a malformed token is rejected even if a session with that name exists', () => {
  const { auth, live } = makeAuth();
  live.add('../../etc/passwd');
  auth.authorizeUser('../../etc/passwd', { _authType: 'local', id: 'account', name: 'player' });
  assert.equal(auth.getAuthID('../../etc/passwd'), undefined);
});

test('one account keeps a bounded number of tokens and evicts the oldest', () => {
  const { auth, login } = makeAuth();
  for (let index = 0; index < 12; index++) login(`token-${index}`, 'account');

  assert.equal(auth.getAuthID('token-0'), undefined);
  assert.equal(auth.getAuthID('token-1'), undefined);
  assert.equal(auth.getAuthID('token-2'), 'local:account');
  assert.equal(auth.getAuthID('token-11'), 'local:account');
  assert.equal(auth.getAccoutntTokens('token-11').length, 10);
});

test('re-authorizing the same token does not duplicate it or evict other sessions', () => {
  const { auth, login } = makeAuth();
  login('token-a', 'account');
  login('token-b', 'account');
  login('token-a', 'account');
  assert.equal(auth.getAccoutntTokens('token-a').length, 2);
  assert.equal(auth.getAuthID('token-b'), 'local:account');
});

test('pruneAbandonedTokens drops only stale sessions and cleans accounts and nicknames', () => {
  const { auth, login, files } = makeAuth();
  login('old-token', 'account', 'player', 'twitch');
  login('new-token', 'account', 'player', 'twitch');
  assert.equal([...auth.getSessionsByNick('player')].join(','), 'old-token,new-token');
  files.set('/test/db/sessions/old-token', Date.now() - 40 * 24 * 60 * 60 * 1000);

  assert.equal(auth.pruneAbandonedTokens(), 1);
  assert.equal(auth.getAuthID('old-token'), undefined);
  assert.equal(auth.getAuthID('new-token'), 'twitch:account');
  assert.deepEqual([...auth.getAccoutntTokens('new-token')], ['new-token']);
  assert.equal([...auth.getSessionsByNick('player')].join(','), 'new-token');

  files.set('/test/db/sessions/new-token', Date.now() - 40 * 24 * 60 * 60 * 1000);
  assert.equal(auth.pruneAbandonedTokens(), 1);
  assert.equal(auth.getAuthID('new-token'), undefined);
  assert.equal([...auth.getSessionsByNick('player')].join(','), '');
});

test('pruneAbandonedTokens removes tokens whose session file is missing', () => {
  const { auth, login, files } = makeAuth();
  login('token-a', 'account');
  files.clear();
  assert.equal(auth.pruneAbandonedTokens(), 1);
  assert.equal(auth.getAuthID('token-a'), undefined);
});
