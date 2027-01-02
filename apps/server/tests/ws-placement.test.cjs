const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const protocol = require('../utils/wsProtocol.ts');

function fixture(serverOverrides = {}, validSession = true, withPlacement = false, twitchTransport = {}) {
  let server;
  let now = 1000;
  class Clock extends Date { static now() { return now; } }
  const calls = [];
  const draws = [], knownTokens = new Set();
  const config = { server: { port: 0, origin: 'https://game.test', host: 'https://site.test/game/', originAlias: ['https://alias.test'], maxConnectionsWithOneIP: 20, ...serverOverrides } };
  function load(file, dependencies) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
    }).outputText, { exports, Buffer, Date: Clock, URL, console,
      require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
    return exports;
  }
  const auth = load('../utils/auth.ts', {
    '../constants/moderation': require('../constants/moderation'),
    './db/state': { getStateDatabase: () => require('./helpers/memory-state.cjs')() },
    '../repoRoot': { repoRoot: '/test' },
    fs: { existsSync: () => false, createWriteStream: () => ({ write() {} }), writeFile() {}, statSync: () => ({ mtimeMs: 0 }) },
    '../helpers': { validateToken: token => Boolean(token), getPathByToken: () => '/test/session' },
    './sessions': { checkSession: token => Boolean(token) },
    './log': { Log() {} },
    '../config.json': config,
  });
  function setAccount(token, account) {
    knownTokens.add(token);
    auth.removeUser(token);
    if (account) auth.authorizeUser(token, { _authType: 'local', id: account, name: account });
  }
  function ensureAccount(token) {
    if (token && !knownTokens.has(token)) setAccount(token, token);
  }
  const cooldown = load('../utils/countdown.ts', {
    './db/state': { getStateDatabase: () => require('./helpers/memory-state.cjs')() },
    '../repoRoot': { repoRoot: '/test' }, fs: { existsSync: () => false },
    '../helpers': { inRange: () => true }, './auth': auth,
  });
  const ipExports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../helpers/getIPAddress.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: ipExports, URL, require: name => name === '../config.json' ? config : require(name) });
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
    './twitchTransport': { consumeTwitchTicket: () => undefined, isTwitchOrigin: () => false, ...twitchTransport },
    ws: { Server, OPEN: 1 }, fs: {}, https: {},
    http: { createServer: () => Object.assign(new EventEmitter(), { listen() {} }) },
    './countdown': withPlacement ? cooldown : { getCountdown: () => 0 }, '../helpers': ipExports,
    './sessions': { getToken: req => req.headers.authorization?.split(' ')[1] || req.headers.cookie, checkSession: token => Boolean(token) && validSession },
    './auth': auth,
    './expands': { getExpand: () => ({ width: 10, height: 10, shiftX: 0, shiftY: 0, colorScheme: 'test' }) }, './values': { getValue: () => false },
    './wsProtocol': protocol, './log': { Log() {} },
    './placePixel': { placePixel: (...args) => { calls.push(args); return 'ok'; } },
    '../config.json': config,
  };
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(require.resolve('../utils/ws.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2016, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; }, Buffer, console, Date: Clock, URL, setInterval() {}, setTimeout() {}, clearTimeout() {} });
  if (withPlacement) {
    dependencies['./placePixel'].placePixel = load('../utils/placePixel.ts', {
      '../helpers': { ...ipExports, checkStillTime: () => true },
      '../constants/colorSchemes': { colorSchemes: { test: { red: '#ff0000' } } },
      '../utils': { ...exports, ...auth, ...cooldown, ...dependencies['./sessions'],
        ...dependencies['./expands'], ...dependencies['./values'], getStatus: () => true,
        checkBan: () => false, getPixelColor: () => '#ffffff', Log() {}, drawPix: pixel => draws.push(pixel) },
    }).placePixel;
  }
  exports.initServer(() => {});
  function connect(origin = 'https://game.test', token = 'server-token', ip = '192.0.2.1', headers = {}) {
    ensureAccount(token);
    const socket = new Socket();
    const req = { headers: { cookie: token, origin, ...headers }, socket: { remoteAddress: ip } };
    server.clients.add(socket);
    server.emit('connection', socket, req);
    const initial = socket.sent.map(protocol.decodeWsMessage);
    socket.sent = [];
    return { socket, req, initial };
  }
  const startExports = {}, sessions = [];
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../api/start.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: startExports, require: name => {
    if (name === 'uuid') return { v4: () => `created-token-${sessions.length}` };
    if (name === '../helpers') return ipExports;
    if (name === '../config.json') return config;
    assert.equal(name, '../utils');
    return { ...exports, ...dependencies['./sessions'], checkBan: () => false,
      checkIsAdmin: () => false, Log() {}, addSession: (...args) => sessions.push(args) };
  } });
  function start(token, ip = '192.0.2.1') {
    ensureAccount(token);
    const result = { headers: {} };
    startExports.start({ headers: { cookie: token }, socket: { remoteAddress: ip } }, {
      setHeader: (name, value) => { result.headers[name] = value; },
      writeHead: status => { result.status = status; }, end: body => { result.body = body; },
    });
    return result;
  }
  function place(client, requestId = 1) {
    client.socket.sent = [];
    client.socket.emit('message', Buffer.from(protocol.encodeWsMessage('placePixel', { x: 1, y: 1, color: 'red', requestId })), true);
    return client.socket.sent.map(protocol.decodeWsMessage).find(message => message.event === 'placePixelResult')?.payload.status;
  }
  return { connect, start, place, setAccount, auth, cooldown, draws, sessions, calls, api: exports, advance: ms => { now += ms; } };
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

test('IP limit rejects a new WebSocket account at capacity and preserves existing accounts', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 }); const a = f.connect();
  assert.equal(f.api.checkIPRateLimit(a.req), false);
  const b = f.connect(undefined, 'second-token');
  assert.equal(b.socket.closeCode, 1008);
  assert.equal(b.socket.closeReason, 'IP connection limit exceeded');
  assert.equal(b.socket.sent.length, 0);
  assert.equal(f.api.checkIPRateLimit(a.req), false);
  assert.match(f.api.checkIPRateLimit(b.req), /192\.0\.2\.1 \(1\)/);
});

test('open sessions remain counted after the old expiry window', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1, maxConnectionsDuration: 100 });
  f.connect(); f.advance(120000);
  assert.equal(f.connect(undefined, 'second-token').socket.closeCode, 1008);
});

test('closing one of several tabs retains the session until the last tab closes', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  const a = f.connect(), b = f.connect();
  assert.equal(b.socket.closeCode, undefined);
  a.socket.readyState = 3; a.socket.emit('close');
  const rejected = f.connect(undefined, 'second-token');
  assert.equal(rejected.socket.closeCode, 1008);
  rejected.socket.emit('close');
  assert.match(f.api.checkIPRateLimit(rejected.req), /\(1\)/);
  b.socket.readyState = 3; b.socket.emit('close');
  assert.equal(f.connect(undefined, 'second-token').socket.closeCode, undefined);
});

test('IP capacity is isolated by address, including the same token on two IPs', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  const a = f.connect(), b = f.connect(undefined, 'server-token', '192.0.2.2');
  assert.equal(b.socket.closeCode, undefined);
  a.socket.emit('close');
  assert.equal(f.connect(undefined, 'new-token').socket.closeCode, undefined);
  assert.equal(f.connect(undefined, 'new-token', '192.0.2.2').socket.closeCode, 1008);
});

test('a rejected origin or session does not occupy IP capacity', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.connect('https://evil.test', 'invalid');
  assert.equal(f.connect().socket.closeCode, undefined);
  const invalid = fixture({ maxConnectionsWithOneIP: 1 }, false);
  const rejected = invalid.connect();
  assert.equal(invalid.api.checkIPRateLimit({ ...rejected.req, headers: { cookie: 'another-account' } }), false);
});

test('proxy chains cannot bypass the limit by varying the untrusted forwarded prefix', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1, proxyIp: true });
  f.connect(undefined, 'first', '127.0.0.1', { 'x-forwarded-for': '198.51.100.1, 192.0.2.1' });
  const b = f.connect(undefined, 'second', '127.0.0.1', { 'x-forwarded-for': '198.51.100.2, 192.0.2.1' });
  assert.equal(b.socket.closeCode, 1008);
});

test('IPv4 and IPv4-mapped IPv6 addresses share IP capacity', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.connect();
  assert.equal(f.connect(undefined, 'second-token', '::ffff:192.0.2.1').socket.closeCode, 1008);
});

test('allows exactly the configured number of distinct accounts', () => {
  const f = fixture({ maxConnectionsWithOneIP: 2 });
  assert.equal(f.connect(undefined, 'first').socket.closeCode, undefined);
  assert.equal(f.connect(undefined, 'second').socket.closeCode, undefined);
  assert.equal(f.connect(undefined, 'third').socket.closeCode, 1008);
});

test('/start allows guests and new sessions of an admitted account, but refuses another account at capacity', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.connect();
  const guest = f.start();
  assert.equal(guest.body, 'ok');
  assert.ok(guest.headers['Set-Cookie']);
  f.setAccount('new-session', 'server-token');
  assert.equal(f.start('new-session').body, 'ok');
  assert.equal(f.start('other-token').body, 'fail');
  assert.equal(f.start('server-token').body, 'ok');
  assert.equal(f.start(undefined, '192.0.2.2').body, 'ok');
  assert.equal(f.sessions.length, 4);
});

test('many different sessions of one account share one IP slot until the last session closes', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  const tabs = Array.from({ length: 25 }, (_, index) => {
    const token = `session-${index}`;
    f.setAccount(token, 'one-account');
    const tab = f.connect(undefined, token);
    assert.equal(tab.socket.closeCode, undefined);
    assert.equal(f.api.checkIPRateLimit(tab.req), false);
    return tab;
  });
  for (const tab of tabs.slice(0, -1)) tab.socket.emit('close');
  assert.equal(f.connect(undefined, 'different-account').socket.closeCode, 1008);
  tabs.at(-1).socket.emit('close');
  assert.equal(f.connect(undefined, 'different-account').socket.closeCode, undefined);
});

test('guests neither occupy account slots nor prevent another session from logging into the admitted account', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.setAccount('guest', null);
  const guest = f.connect(undefined, 'guest');
  const player = f.connect();
  assert.equal(player.socket.closeCode, undefined);
  assert.equal(guest.socket.closeCode, undefined);
  f.setAccount('guest', 'server-token');
  assert.equal(f.api.checkIPRateLimit(guest.req), false);
  assert.equal(f.api.checkIPRateLimit(player.req), false);
});

test('login and account switches on open sockets cannot bypass the IP account limit or displace admitted accounts', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.setAccount('guest', null);
  const guest = f.connect(undefined, 'guest');
  const player = f.connect();
  f.setAccount('guest', 'second-account');
  assert.match(f.api.checkIPRateLimit(guest.req), /\(1\)/);
  assert.equal(f.api.checkIPRateLimit(player.req), false);
  f.setAccount('guest', 'server-token');
  assert.equal(f.api.checkIPRateLimit(guest.req), false);
  f.setAccount('guest', 'third-account');
  assert.match(f.api.checkIPRateLimit(guest.req), /\(1\)/);
  player.socket.emit('close');
  assert.equal(f.api.checkIPRateLimit(guest.req), false);
});

test('the account slot is freed on logout without requiring a WebSocket close', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.connect();
  f.setAccount('server-token', null);
  assert.equal(f.connect(undefined, 'other-account').socket.closeCode, undefined);
});

test('the same user ID from different auth providers counts as different accounts', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 });
  f.setAccount('a', null); f.setAccount('b', null);
  f.auth.authorizeUser('a', { _authType: 'twitch', data: [{ id: '42', display_name: 'player' }] });
  f.auth.authorizeUser('b', { _authType: 'discord', id: '42', username: 'player' });
  assert.equal(f.auth.getAuthID('a'), 'twitch:42');
  assert.equal(f.auth.getAuthID('b'), 'discord:42');
  assert.equal(f.connect(undefined, 'a').socket.closeCode, undefined);
  assert.equal(f.connect(undefined, 'b').socket.closeCode, 1008);
});

test('different sessions share the actual account cooldown and receive its updates', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 }, true, true);
  f.setAccount('a', 'same-account'); f.setAccount('b', 'same-account');
  const a = f.connect(undefined, 'a'), b = f.connect(undefined, 'b');
  assert.equal(a.socket.closeCode, undefined); assert.equal(b.socket.closeCode, undefined);
  f.advance(5000);
  b.socket.sent = [];
  assert.equal(f.place(a), 'ok');
  assert.deepEqual(b.socket.sent.map(protocol.decodeWsMessage), [{ event: 'countdown', payload: 5000 }]);
  assert.equal(f.cooldown.getExpiration('a'), f.cooldown.getExpiration('b'));
  assert.equal(f.place(b), 'await');
  assert.equal(f.draws.length, 1);
  f.advance(4999);
  assert.equal(f.place(b), 'await');
  f.advance(1);
  assert.equal(f.place(b), 'ok');
  assert.equal(f.place(a), 'await');
  assert.equal(f.draws.length, 2);
});

test('a fresh session, reconnect and relogin cannot reset an account cooldown', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 }, true, true);
  f.setAccount('a', 'same-account');
  const a = f.connect(undefined, 'a'); f.advance(5000);
  assert.equal(f.place(a), 'ok');
  f.advance(1000);
  f.setAccount('fresh', 'same-account');
  const fresh = f.connect(undefined, 'fresh');
  assert.equal(fresh.initial.find(message => message.event === 'init').payload.countdown, 4000);
  assert.equal(f.place(fresh), 'await');
  f.setAccount('fresh', null); f.setAccount('fresh', 'same-account');
  assert.equal(f.place(fresh), 'await');
  a.socket.readyState = 3; a.socket.emit('close');
  const reconnected = f.connect(undefined, 'a');
  assert.equal(f.place(reconnected), 'await');
  f.advance(4000);
  assert.equal(f.place(reconnected), 'ok');
});

test('an account shares its cooldown and updates across different IP addresses', () => {
  const f = fixture({ maxConnectionsWithOneIP: 1 }, true, true);
  f.setAccount('a', 'same-account'); f.setAccount('b', 'same-account');
  const a = f.connect(undefined, 'a'), b = f.connect(undefined, 'b', '192.0.2.2');
  f.advance(5000); b.socket.sent = [];
  assert.equal(f.place(a), 'ok');
  assert.deepEqual(b.socket.sent.map(protocol.decodeWsMessage), [{ event: 'countdown', payload: 5000 }]);
  assert.equal(f.place(b), 'await');
  assert.equal(f.draws.length, 1);
});

test('different accounts have independent cooldowns but a late login over IP capacity cannot draw', () => {
  const f = fixture({ maxConnectionsWithOneIP: 2 }, true, true);
  const a = f.connect(undefined, 'a'), b = f.connect(undefined, 'b');
  f.advance(5000);
  assert.equal(f.place(a), 'ok'); assert.equal(f.place(b), 'ok');
  f.setAccount('guest', null);
  const guest = f.connect(undefined, 'guest');
  f.setAccount('guest', 'third-account');
  assert.equal(f.place(guest), 'fail');
  assert.equal(f.draws.length, 2);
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

test('Twitch ticket supplies handshake identity and permits the exact extension origin', () => {
  const f = fixture({}, true, false, {
    isTwitchOrigin: origin => origin === 'https://extension.ext-twitch.tv',
    consumeTwitchTicket: req => {
      delete req.headers.cookie;
      req.headers.authorization = 'Bearer server-token';
      return { token: 'server-token', authExpires: 6000 };
    },
  });
  const client = f.connect('https://extension.ext-twitch.tv');
  assert.equal(client.socket.closeCode, undefined);
  client.socket.emit('message', Buffer.from(protocol.encodeWsMessage('placePixel', { x: 1, y: 2, color: 'red', requestId: 10 })), true);
  assert.equal(f.calls[0][1], 'server-token');
  f.advance(6000);
  client.socket.emit('message', Buffer.from(protocol.encodeWsMessage('placePixel', { x: 1, y: 2, color: 'red', requestId: 11 })), true);
  assert.equal(f.calls.length, 1);
  assert.equal(client.socket.closeReason, 'Twitch authorization expired');
});
test('invalid Twitch tickets cannot fall back to a valid browser cookie', () => {
  const f = fixture({}, true, false, { consumeTwitchTicket: () => null });
  const client = f.connect();
  assert.equal(client.socket.closeReason, 'Invalid Twitch ticket'); assert.equal(f.calls.length, 0);
});
