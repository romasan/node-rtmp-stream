const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function socketFixture() {
    const sockets = [], ticks = [], decoded = [], events = [];
    class WebSocket {
        static OPEN = 1;
        readyState = 1;
        sent = [];
        constructor() { sockets.push(this); }
        send(data) { this.sent.push(data); }
    }
    return { sockets, ticks, decoded, events, globals: {
        WebSocket, ArrayBuffer, Uint8Array, Date, console,
        setInterval: cb => { ticks.push(cb); return ticks.length; }, clearInterval() {},
        setTimeout() {}, clearTimeout() {},
    } };
}
test('game sends byte 6 and consumes byte 7 before protobuf decoding', async () => {
    const f = socketFixture();
    const bridge = fs.readFileSync('apps/app/web/bridge.js', 'utf8');
    const source = bridge.slice(bridge.indexOf('async function connect('), bridge.indexOf('function gestures()'));
    const controller = { signal: { aborted: false } };
    const context = { ...f.globals, halted: false, wsUrl: 'ws://game.test', heartbeatTimeout: 30000,
        socket: null, heartbeat: null, connectTimer: null, sessionRequest: controller, initialized: true, lastSocketActivity: 0,
        reconnect() { assert.fail('unexpected reconnect'); }, history() {},
        client: { moderator() {}, text() { assert.fail('unexpected text'); }, binary: bytes => f.decoded.push(bytes) },
    };
    const connect = vm.runInNewContext(source + '\nconnect', context);
    await connect({ controller, status: Promise.resolve('ok') });
    const socket = f.sockets[0]; socket.onopen(); f.ticks[0]();
    assert.ok(socket.sent[0] instanceof Uint8Array);
    assert.deepEqual(Array.from(socket.sent[0]), [6]);
    socket.onmessage({ data: Uint8Array.of(7).buffer });
    assert.equal(f.decoded.length, 0);
    socket.onmessage({ data: Uint8Array.of(18, 0).buffer });
    assert.deepEqual(Array.from(f.decoded[0]), [18, 0]);
});
test('admin sends byte 6 and consumes byte 7 before protobuf decoding', () => {
    const f = socketFixture();
    const source = fs.readFileSync('apps/admin/src/lib/ws.ts', 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const exports = {};
    vm.runInNewContext(compiled, { ...f.globals, exports,
        document: { location: { hostname: 'localhost', protocol: 'http:', hash: '', port: '1420', host: 'localhost:1420' } },
        require: name => name === './ee' ? { emit: (...args) => f.events.push(args) }
            : { decodeWsMessage: bytes => { f.decoded.push(bytes); return { event: 'online', payload: 1 }; } },
    });
    exports.connect(); const socket = f.sockets[0]; socket.onopen(); f.ticks[0]();
    assert.ok(socket.sent[0] instanceof Uint8Array);
    assert.deepEqual(Array.from(socket.sent[0]), [6]);
    socket.onmessage({ data: Uint8Array.of(7).buffer }); assert.equal(f.decoded.length, 0);
    socket.onmessage({ data: Uint8Array.of(26, 0).buffer });
    assert.deepEqual(Array.from(f.decoded[0]), [26, 0]);
    assert.deepEqual(Array.from(f.events.at(-1)), ['ws:online', 1]);
});
