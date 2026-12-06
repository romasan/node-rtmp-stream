import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const bridge = readFileSync(new URL('../web/bridge.js', import.meta.url), 'utf8');
const source = bridge.slice(bridge.indexOf('export async function place_pixel('), bridge.indexOf('const loadChatFont =')).replaceAll('export ', '');
function fixture() {
    const sent = [], placed = [], statuses = [], timers = [];
    const context = {
        placing: false, nextPixelRequestId: 0, initialized: true, contextTimer: undefined,
        palette: { test: { red: '#ff0000' } }, WebSocket: { OPEN: 1 },
        socket: { readyState: 1, send: data => sent.push(data) },
        client: { scheme: () => 'test', encode_pixel_request: (...args) => args,
            pixel_placed: (...args) => placed.push(args), status: text => statuses.push(text) },
        setTimeout: cb => { timers.push(cb); return timers.length; }, clearTimeout() {},
        request() { assert.fail('placement must not use HTTP'); }, reconnect() { context.reconnected = true; },
    };
    return { ...runInNewContext(`${source}\n({place_pixel, pixel_result, cancel_pixel_placement})`, context), context, sent, placed, statuses, timers };
}
test('sends only one protobuf command until its matching result arrives', async () => {
    const f = fixture();
    await f.place_pixel(-2, 25, 'red');
    await f.place_pixel(0, 0, 'red');
    assert.equal(f.sent.length, 1);
    assert.deepEqual(Array.from(f.sent[0]), [-2, 25, 'red', 1]);
    f.pixel_result(2, 'ok'); assert.equal(f.placed.length, 0);
    f.pixel_result(1, 'ok'); assert.deepEqual(Array.from(f.placed[0]), [-2, 25, '#ff0000']);
    await f.place_pixel(0, 0, 'red'); assert.equal(f.sent.length, 2);
});
for (const status of ['fail', 'skip', 'await', 'paused', 'timeout']) {
    test(`shows ${status} without marking the pixel placed`, async () => {
        const f = fixture(); await f.place_pixel(0, 0, 'red'); f.pixel_result(1, status);
        assert.equal(f.placed.length, 0); assert.equal(f.statuses.length, 1);
    });
}
test('disconnect cancels pending placement and ignores its late response', async () => {
    const f = fixture(); await f.place_pixel(0, 0, 'red'); f.cancel_pixel_placement();
    f.pixel_result(1, 'ok'); assert.equal(f.placed.length, 0);
    await f.place_pixel(1, 1, 'red'); assert.equal(f.sent.length, 2);
});
test('timeout reconnects without retrying the command', async () => {
    const f = fixture(); await f.place_pixel(0, 0, 'red'); f.timers[0]();
    assert.equal(f.context.reconnected, true); assert.equal(f.sent.length, 1);
    f.pixel_result(1, 'ok'); assert.equal(f.placed.length, 0);
});
test('does not send on a closed socket', async () => {
    const f = fixture(); f.context.socket.readyState = 3; await f.place_pixel(0, 0, 'red');
    assert.equal(f.sent.length, 0);
});
