const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const protocol = require('../utils/wsProtocol.ts');

function fixture(serverOverrides = {}, validSession = true) {
  let server;
  const calls = [];
  class Server extends EventEmitter {
    clients = new Set();
    constructor() { super(); server = this; }
  }
  class Socket extends EventEmitter {
    readyState = 1;
    sent = [];
    send(data) { this.sent.push(data); }
    close(code, reason) { this.closeCode = code; this.closeReason = reason; this.readyState = 3; }
  }
  const dependencies = {
    ws: { Server, OPEN: 1 }, fs: {}, https: {},
    http: { createServer: () => Object.assign(new EventEmitter(), { listen() {} }) },
    './countdown': { getCountdown: () => 0 }, '../helpers': { getIPAddress: req => req.socket.remoteAddress },
    './sessions': { getToken: req => req.headers.cookie, checkSession: () => validSession },
    './auth': { checkUserAuthByToken: () => true, getUserData: () => ({}), getAccoutntTokens: token => [token] },
    './expands': { getExpand: () => ({}) }, './values': { getValue: () => false },
    './wsProtocol': protocol, './log': { Log() {} },
    './placePixel': { placePixel: (...args) => { calls.push(args); return 'ok'; } },
    '../config.json': { server: { port: 0, origin: 'https://game.test', host: 'https://site.test/game/', originAlias: ['https://alias.test'], maxConnectionsWithOneIP: 1, ...serverOverrides } },
  };
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(require.resolve('../utils/ws.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; }, Buffer, console, Date, URL, setInterval() {} });
  exports.initServer(() => {});
  function connect(origin = 'https://game.test', token = 'server-token') {
    const socket = new Socket();
    const req = { headers: { cookie: token, origin }, socket: { remoteAddress: '192.0.2.1' } };
    server.clients.add(socket);
    server.emit('connection', socket, req);
    socket.sent = [];
    return { socket, req };
  }
  return { connect, calls, api: exports };
}

test('binary placement uses handshake identity and replies only on the requesting socket', () => {
  const f = fixture(); const a = f.connect(), b = f.connect(undefined, 'other-token');
  a.socket.sent = []; b.socket.sent = [];
  a.socket.emit('message', Buffer.from(protocol.encodeWsMessage('placePixel', { x: -2, y: 25, color: 'red', requestId: 7, token: 'forged' })), true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0], a.req); assert.equal(f.calls[0][1], 'server-token');
  assert.deepEqual(f.calls[0][2], { x: -2, y: 25, color: 'red', requestId: 7 });
  assert.deepEqual(protocol.decodeWsMessage(a.socket.sent[0]), { event: 'placePixelResult', payload: { requestId: 7, status: 'ok' } });
  assert.equal(b.socket.sent.length, 0);
});
test('ignores forged draw broadcasts and JSON commands, preserves heartbeat', () => {
  const f = fixture(); const { socket } = f.connect();
  socket.emit('message', Buffer.from(protocol.encodeWsMessage('drawPix', { x: 1, y: 2, color: '#ff0000' })), true);
  socket.emit('message', Buffer.from('{"event":"placePixel","payload":{"x":1,"y":2,"color":"red"}}'), false);
  socket.emit('message', Buffer.from([6]), true);
  assert.equal(f.calls.length, 0); assert.deepEqual(socket.sent, [Buffer.from([7])]);
});
test('malformed protobuf closes the connection without drawing', () => {
  const f = fixture(); const { socket } = f.connect();
  socket.emit('message', Buffer.from([66, 255]), true);
  assert.equal(f.calls.length, 0); assert.equal(socket.closeCode, 1007);
});
test('rejects a foreign browser origin and accepts configured aliases', () => {
  const f = fixture();
  assert.equal(f.connect('https://evil.test').socket.closeCode, 1008);
  assert.equal(f.connect('https://alias.test').socket.closeCode, undefined);
});
test('accepts the configured site host when the HTTP CORS origin differs', () => {
  const f = fixture();
  assert.equal(f.connect('https://site.test').socket.closeCode, undefined);
});

test('IP limit still counts tokens registered by WebSocket connections', () => {
  const f = fixture(); const a = f.connect();
  assert.equal(f.api.checkIPRateLimit(a.req), false);
  f.connect(undefined, 'second-token');
  assert.match(f.api.checkIPRateLimit(a.req), /192\.0\.2\.1 \(2\)/);
});

for (const origin of ['http://localhost:1420', 'http://127.0.0.1:1420', 'http://[::1]:1420']) {
  test(`accepts development origin ${origin} only when configured as an alias`, () => {
    assert.equal(fixture().connect(origin).socket.closeCode, 1008);
    assert.equal(fixture({ originAlias: [origin] }).connect(origin).socket.closeCode, undefined);
  });
}
test('localhost alias does not implicitly allow an IPv4 origin', () => {
  assert.equal(fixture({ originAlias: ['http://localhost:1420'] }).connect('http://127.0.0.1:1420').socket.closeCode, 1008);
});

test('explains a rejected session with an explicit WebSocket close code and reason', () => {
  const { socket } = fixture({}, false).connect();
  assert.equal(socket.closeCode, 1008);
  assert.equal(socket.closeReason, 'Invalid session');
});

test('text and ASCII digit heartbeats are not treated as binary ping', () => {
  const f = fixture(); const { socket } = f.connect();
  socket.emit('message', Buffer.from('2'), false);
  socket.emit('message', Buffer.from('6'), false);
  assert.equal(socket.sent.length, 0);
});
