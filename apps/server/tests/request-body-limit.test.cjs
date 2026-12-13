const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { EventEmitter } = require('node:events');

function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
  }).outputText, { exports, Buffer, console,
    require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports;
}

class Request extends EventEmitter {
  destroyed = false;
  destroy() { this.destroyed = true; }
}

const { getPostPayload } = load('../helpers/getPostPayload.ts', {});

test('a body above the limit is rejected instead of buffered', async () => {
  const req = new Request();
  const payload = getPostPayload(req, 'text', 1024);

  req.emit('data', Buffer.alloc(1024));
  req.emit('data', Buffer.alloc(1024));

  await assert.rejects(payload, (error) => error.statusCode === 413);
  assert.equal(req.destroyed, true);
});

test('a normal text body is resolved and json parses', async () => {
  const text = new Request();
  const textPayload = getPostPayload(text);
  text.emit('data', Buffer.from('hello'));
  text.emit('end');
  assert.equal(await textPayload, 'hello');

  const json = new Request();
  const jsonPayload = getPostPayload(json, 'json');
  json.emit('data', Buffer.from('{"command":"analyze"}'));
  json.emit('end');
  const parsed = await jsonPayload;
  assert.equal(parsed.command, 'analyze');
});

test('a request error rejects instead of hanging', async () => {
  const req = new Request();
  const payload = getPostPayload(req);

  req.emit('error', new Error('socket reset'));

  await assert.rejects(payload);
});
