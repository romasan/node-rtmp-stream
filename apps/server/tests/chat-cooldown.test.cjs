const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function makeChat() {
  const accounts = new Map();
  const messages = [];
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../api/chat.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
  }).outputText, {
    exports, console,
    require: (name) => {
      switch (name) {
        case 'uuid': return { v4: () => 'generated-id' };
        case '../helpers': return { getPostPayload: async (req) => req.body };
        case '../utils': return {
          getUserData: () => ({ name: 'player' }),
          checkBan: () => false,
          addMessage: (token, text) => messages.push({ token, text }),
          Log() {},
          getValue: () => 5000,
          send() {},
          getToken: (req) => req.headers.cookie,
        };
        case '../utils/auth': return { getAuthID: (token) => accounts.get(token) };
        default: throw new Error(`unexpected require ${name}`);
      }
    },
  });
  const send = async (token, body = 'hello') => {
    const result = { headers: {} };
    await exports.chat({ method: 'PUT', headers: { cookie: token }, body }, {
      setHeader: (name, value) => { result.headers[name] = value; },
      writeHead: (status) => { result.status = status; },
      end: (value) => { result.body = value; },
    });
    return result;
  };
  return { send, accounts, messages };
}

test('a second tab of the same account shares the chat cooldown', async () => {
  const { send, accounts, messages } = makeChat();
  accounts.set('tab-1', 'twitch:42');
  accounts.set('tab-2', 'twitch:42');

  assert.equal((await send('tab-1', 'first')).body, 'ok');
  const second = await send('tab-2', 'different text');
  assert.equal(second.body, 'fail');
  assert.equal(second.status, 429);
  assert.deepEqual(messages, [{ token: 'tab-1', text: 'first' }]);
});

test('different accounts keep independent cooldowns', async () => {
  const { send, accounts, messages } = makeChat();
  accounts.set('a', 'twitch:1');
  accounts.set('b', 'twitch:2');

  assert.equal((await send('a', 'hi')).body, 'ok');
  assert.equal((await send('b', 'hi')).body, 'ok');
  assert.equal(messages.length, 2);
});

test('guests are limited per token', async () => {
  const { send, messages } = makeChat();

  assert.equal((await send('guest-1', 'hi')).body, 'ok');
  assert.equal((await send('guest-2', 'hi')).body, 'ok');
  assert.equal((await send('guest-1', 'again')).status, 429);
  assert.equal(messages.length, 2);
});
