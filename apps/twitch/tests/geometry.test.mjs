import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellAt, zoomAt, fitBoard } from '../src/geometry.mjs';

test('zoom preserves the cell under the cursor and respects bounds', () => {
    const before = { scale: 2, x: -10, y: 20 };
    const after = zoomAt(before, 100, 150, 3);
    assert.equal((100-after.x)/after.scale, (100-before.x)/before.scale);
    assert.equal((150-after.y)/after.scale, (150-before.y)/before.scale);
    assert.equal(zoomAt(after, 10, 10, 1000).scale, 80);
});
test('cell lookup accounts for expansion shifts and excludes outside clicks', () => {
    const geometry = { width: 10, height: 20, shiftX: 100, shiftY: -50 };
    assert.deepEqual(cellAt({ scale: 2, x: 5, y: 10 }, geometry, 8, 15), { column: 1, row: 2, x: -99, y: 52 });
    assert.equal(cellAt({ scale: 2, x: 5, y: 10 }, geometry, 25, 15), null);
    assert.equal(cellAt({ scale: 2, x: 5, y: 10 }, geometry, 4, 15), null);
    const fit = fitBoard(320, 480, geometry);
    assert.ok(fit.scale > 0); assert.ok(geometry.width*fit.scale <= 320);
});
