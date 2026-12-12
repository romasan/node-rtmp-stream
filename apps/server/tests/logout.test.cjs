const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function makeLogout(host = 'https://site.test') {
  const removed = [];
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../api/logout.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports, console,
    require: (name) => {
      if (name === '../utils') {
        return { removeUser: (token) => removed.push(token), getToken: (req) => req.headers.cookie };
      }
      assert.equal(name, '../config.json');
      return { server: { host } };
    },
  });
  const run = (method) => {
    const result = { headers: {} };
    const res = {
      setHeader: (name, value) => { result.headers[name] = value; },
      writeHead: (status, headers) => { result.status = status; Object.assign(result.headers, headers || {}); },
      end: (body) => { result.body = body; },
    };
    exports.logout({ method, headers: { cookie: 'token-1' } }, res);
    return result;
  };
  return { run, removed };
}

test('GET logout is refused so a plain link cannot end the session', () => {
  const { run, removed } = makeLogout();
  const result = run('GET');
  assert.equal(result.status, 405);
  assert.equal(result.headers.Allow, 'POST');
  assert.equal(removed.length, 0);
  assert.equal(result.headers['Set-Cookie'], undefined);
});

test('POST logout removes the user, clears the cookie and redirects to the site', () => {
  const { run, removed } = makeLogout();
  const result = run('POST');
  assert.equal(result.status, 302);
  assert.equal(result.headers.Location, 'https://site.test');
  assert.deepEqual(removed, ['token-1']);
  assert.match(result.headers['Set-Cookie'], /token=;.*Expires=Thu, 01 Jan 1970/);
});
