const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const { encodeWsMessage, decodeWsMessage } = require('../utils/wsProtocol.ts');

test('decodes Rust placement command with signed coordinates, palette key and request id', () => {
  const bytes = Uint8Array.from([66, 11, 8, 3, 16, 50, 26, 3, 114, 101, 100, 32, 7]);
  assert.deepEqual(decodeWsMessage(bytes), { event: 'placePixel', payload: { x: -2, y: 25, color: 'red', requestId: 7 } });
  assert.deepEqual(Array.from(encodeWsMessage('placePixel', { x: -2, y: 25, color: 'red', requestId: 7 })), Array.from(bytes));
});
for (const status of ['ok', 'fail', 'skip', 'await', 'paused', 'timeout']) {
  test(`roundtrips placement result ${status}`, () => {
    assert.deepEqual(decodeWsMessage(encodeWsMessage('placePixelResult', { requestId: 7, status })),
      { event: 'placePixelResult', payload: { requestId: 7, status } });
  });
}


test('cleanup broadcasts a full canvas reload even when geometry did not change', () => {
  const payload = { width: 4, height: 3, shiftX: -1, shiftY: 2, colorScheme: 'COLORS_1' };
  assert.deepEqual(decodeWsMessage(encodeWsMessage('reloadCanvas', payload)), { event: 'reloadCanvas', payload });
});
