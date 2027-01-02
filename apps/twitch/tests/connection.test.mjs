import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Connection } from '../src/connection.mjs';
const ticket = 'a'.repeat(64);
function fixture() {
    const requests = [], sockets = [], states = [], frames = [];
    class Socket {
        readyState = 1;
        constructor(url, protocols) { this.url = url; this.protocols = protocols; sockets.push(this); }
        close() { this.readyState = 3; this.onclose?.(); }
        send(bytes) { this.sent = bytes; }
    }
    const connection = new Connection({ api: 'https://api.test', Socket,
        onFrame: data => frames.push(data), onState: state => states.push(state),
        fetcher: async (url, options) => { requests.push({ url, options }); return { ok: true, json: async () => ({ ticket }) }; },
    });
    return { connection, requests, sockets, states, frames };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
test('opening waits for the SDK; one-time tickets travel in the WebSocket protocol without cookies or URL credentials', async () => {
    const f = fixture(); f.connection.open(); assert.equal(f.states.at(-1), 'waiting');
    f.connection.setAuth({ token: 'sdk-proof' }); await flush();
    assert.equal(f.requests[0].options.credentials, 'omit');
    assert.deepEqual(JSON.parse(f.requests[0].options.body), { token: 'sdk-proof' });
    assert.equal(f.sockets[0].url, 'wss://api.test');
    assert.deepEqual(f.sockets[0].protocols, ['pixelbattle-twitch', ticket]);
    f.connection.close();
});
test('native fetch keeps the global receiver instead of being called as a Connection method', async () => {
    const f = fixture(); let receiver;
    f.connection.fetcher = function (url, options) {
        receiver = this;
        return Promise.resolve({ ok: true, json: async () => ({ ticket }) });
    };
    f.connection.setAuth({ token: 'proof' }); f.connection.open(); await flush();
    assert.notEqual(receiver, f.connection);
    assert.equal(receiver, globalThis);
    assert.equal(f.sockets.length, 1);
    f.connection.close();
});
test('SDK refresh replaces the old connection and stale frames cannot update the client', async () => {
    const f = fixture(); f.connection.setAuth({ token: 'first' }); f.connection.open(); await flush();
    const old = f.sockets[0];
    f.connection.setAuth({ token: 'refreshed' }); await flush();
    assert.equal(old.readyState, 3); old.onmessage({ data: 'stale' });
    assert.deepEqual(f.frames, []); f.sockets[1].onmessage({ data: 'current' });
    assert.deepEqual(f.frames, ['current']); f.connection.close();
});
test('collapsing during session setup aborts work and cannot create a late socket', async () => {
    const f = fixture(); let finish;
    f.connection.fetcher = () => new Promise(resolve => { finish = resolve; });
    f.connection.setAuth({ token: 'proof' }); f.connection.open(); f.connection.close();
    finish({ ok: true, json: async () => ({ ticket }) }); await flush();
    assert.equal(f.sockets.length, 0); assert.equal(f.connection.send(new Uint8Array([1])), false);
});
test('denied authorization stops automatic retry until the SDK changes or the viewer retries', async () => {
    const f = fixture(); f.connection.fetcher = async () => ({ ok: false, status: 403 });
    f.connection.setAuth({ token: 'proof' }); f.connection.open(); await flush();
    assert.equal(f.states.at(-1), 'denied'); assert.equal(f.sockets.length, 0); assert.equal(f.connection.retry, undefined);
    f.connection.close();
});
