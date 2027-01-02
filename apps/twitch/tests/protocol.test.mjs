import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFrame, encodePixel } from '../src/protocol.mjs';
import protobuf from 'protobufjs';
import schemaJson from '../../../shared/ws-schema.json' with { type: 'json' };
const schema = protobuf.Root.fromJSON(schemaJson).lookupType('rtmpstream.WsMessage');

test('CSP-safe decoder reads existing server frames including signed coordinates and finish time', () => {
    const payload = { init: { isAuthorized: true, name: '日本語😀', canvas: { width: 400, height: 300, shiftX: -123, shiftY: 150, colorScheme: 'truecolor' }, hasFinish: true, finishMs: -1000 } };
    const frame = decodeFrame(schema.encode(payload).finish());
    assert.equal(frame.init.name, '日本語😀'); assert.equal(frame.init.canvas.shiftX, -123);
    assert.equal(frame.init.finishMs, -1000); assert.equal(frame.init.isAuthorized, true);
    assert.deepEqual(decodeFrame(schema.encode({ drawPix: { x: -2, y: 25, color: 0x12af56 } }).finish()), { drawPix: { x: -2, y: 25, color: '#12af56' } });
});
test('placement commands interoperate with the server schema', () => {
    const frame = schema.toObject(schema.decode(encodePixel(-200, 125, '#00aa11', 45)));
    assert.deepEqual(frame.placePixel, { x: -200, y: 125, color: '#00aa11', requestId: 45 });
});
test('invalid message sizes are rejected', () => {
    assert.throws(() => decodeFrame(new Uint8Array([34, 100, 8])));
});

test('canvas cleanup reload command preserves geometry and is distinct from expansion', () => {
    const reloadCanvas = { width: 400, height: 300, shiftX: -12, shiftY: 34, colorScheme: 'COLORS_1' };
    assert.deepEqual(decodeFrame(schema.encode({ reloadCanvas }).finish()), { reloadCanvas });
});
