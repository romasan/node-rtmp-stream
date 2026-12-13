const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildTimeline, sampleTimeline, cameraAt } = require('../../tools/episodeAnimation/timeline');
const { readExpansions, inspectReplay, Replay } = require('../../tools/episodeAnimation/replay');
const { readConfig } = require('../../tools/episodeAnimation');

const config = { duration: 12, fps: 60, intro: 2, expansion: 1, zoom: 1, outro: 2 };
const expansions = [{ pixel: 0 }, { pixel: 3 }, { pixel: 7 }];

test('expansion grows in whole pixel steps and reaches the final size exactly', async () => {
	const { expansionCrop } = await import('../../tools/episodeAnimation/growth.mjs');
	const before = { width: 200, height: 200, shiftX: 0, shiftY: 0 };
	const after = { ...before, width: 300 };
	const widths = Array.from({ length: 181 }, (_, i) => expansionCrop(before, after, i / 180).width);
	assert.equal(widths[0], 200);
	assert.equal(widths.at(-1), 300);
	assert.deepEqual([...new Set(widths)], Array.from({ length: 101 }, (_, i) => 200 + i));
	for (let i = 0; i < widths.length; i++) {
		assert.equal(Number.isInteger(widths[i]), true);
		if (i) assert.ok(widths[i] >= widths[i - 1]);
	}
	assert.equal(expansionCrop(before, after, .5).width, 250);
	assert.equal(expansionCrop(before, after, -1).width, 200);
	assert.equal(expansionCrop(before, after, 2).width, 300);
});

test('texture crop keeps old pixels anchored for left, right, up, down and combined growth', async () => {
	const { expansionCrop } = await import('../../tools/episodeAnimation/growth.mjs');
	const before = { width: 200, height: 200, shiftX: 0, shiftY: 0 };
	for (const after of [
		{ ...before, width: 300 }, { ...before, width: 300, shiftX: 100 },
		{ ...before, height: 300 }, { ...before, height: 300, shiftY: 100 },
		{ width: 400, height: 400, shiftX: 100, shiftY: 100 },
	]) {
		for (const p of [0, .1, .5, .9, 1]) {
			const c = expansionCrop(before, after, p);
			assert.ok(c.width >= 200 && c.width <= after.width);
			assert.ok(c.height >= 200 && c.height <= after.height);
			// A representative original pixel, expressed in the final texture's UVs.
			const x = 52.5, y = -63.5;
			const u = (x + after.shiftX) / after.width, v = (y - after.shiftY + after.height) / after.height;
			assert.ok(Math.abs(c.left + (u - c.u) / c.uScale * c.width - x) < 1e-10);
			assert.ok(Math.abs(c.bottom + (v - c.v) / c.vScale * c.height - y) < 1e-10);
			if (p === 1) {
				assert.equal(c.u, 0); assert.equal(c.v, 0);
				assert.equal(c.uScale, 1); assert.equal(c.vScale, 1);
			}
		}
	}
});

test('total duration includes frozen expansions and all pixel events', () => {
	const timeline = buildTimeline(config, expansions, 10);
	assert.equal(timeline.totalFrames, 720);
	assert.equal(timeline.phases.at(-1).end, 720);
	let last = 0;
	for (let f = 0; f < 720; f++) {
		const s = sampleTimeline(timeline, f);
		assert.ok(s.count >= last && s.count <= 10);
		last = s.count;
		if (s.kind === 'expansion') assert.equal(s.count, expansions[s.part].pixel);
	}
	assert.equal(last, 10);
	assert.deepEqual(timeline.phases.filter(p => p.kind === 'expansion').map(p => p.end - p.start), [60, 60]);
});

test('empty segments, trailing expansions and an empty log still fit the budget', () => {
	for (const [rows, count] of [[[{ pixel: 0 }, { pixel: 0 }, { pixel: 1 }, { pixel: 1 }], 1], [[{ pixel: 0 }, { pixel: 0 }], 0]]) {
		const t = buildTimeline(config, rows, count);
		assert.equal(t.phases.at(-1).end, t.totalFrames);
		assert.equal(sampleTimeline(t, t.totalFrames - 1).count, count);
	}
	assert.throws(() => buildTimeline({ ...config, duration: 2 }, expansions, 10), /too short/);
});

test('opening ramps from single events to a steady batch within the same frame budget', () => {
	const t = buildTimeline({ ...config, openingDuration: 1 }, [{ pixel: 0 }], 10000);
	const play = t.phases.find(p => p.kind === 'play');
	const counts = Array.from({ length: play.end - play.start }, (_, i) => sampleTimeline(t, play.start + i).count);
	const rates = counts.map((count, i) => count - (counts[i - 1] || 0));
	assert.deepEqual(counts.slice(0, 3), [1, 2, 3]);
	const mean = (from, to) => rates.slice(from, to).reduce((a, b) => a + b, 0) / (to - from);
	assert.ok(mean(0, 10) < mean(20, 30));
	assert.ok(mean(20, 30) < mean(50, 60));
	assert.ok(Math.max(...rates.slice(60)) - Math.min(...rates.slice(60)) <= 1);
	assert.equal(counts.at(-1), 10000);
	assert.equal(t.phases.at(-1).end, 720);
});

test('opening stops at an expansion, preserves pauses and can be disabled', () => {
	const t = buildTimeline({ ...config, openingDuration: 3 }, [{ pixel: 0 }, { pixel: 3 }], 10);
	const play = t.phases.find(p => p.kind === 'play');
	assert.equal(play.rampFrames, 3);
	assert.equal(sampleTimeline(t, play.start).count, 1);
	assert.equal(sampleTimeline(t, play.end - 1).count, 3);
	const expansion = t.phases.find(p => p.kind === 'expansion');
	for (let f = expansion.start; f < expansion.end; f++) assert.equal(sampleTimeline(t, f).count, 3);
	const legacy = buildTimeline({ ...config, openingDuration: 0 }, [{ pixel: 0 }], 1000);
	assert.equal(legacy.phases.find(p => p.kind === 'play').rampFrames, 0);
	assert.ok(sampleTimeline(legacy, legacy.phases.find(p => p.kind === 'play').start).count > 1);
});

test('camera position is continuous from the last intro frame to the first history frame', () => {
	const t = buildTimeline({ ...config, openingDuration: 3 }, [{ pixel: 0 }], 1000);
	const play = t.phases.find(p => p.kind === 'play');
	const a = cameraAt(sampleTimeline(t, play.start - 1));
	const b = cameraAt(sampleTimeline(t, play.start));
	for (const property of ['yaw', 'tilt', 'zoom', 'x', 'y']) assert.ok(Math.abs(a[property] - b[property]) < 1e-10, property);
});

test('history stays top-down after assembly and every expansion, with motion confined to scene transitions', () => {
	const t = buildTimeline(config, expansions, 10);
	for (let frame = 0; frame < t.totalFrames; frame++) {
		const sample = sampleTimeline(t, frame);
		if (sample.kind === 'play') assert.deepEqual(cameraAt(sample), { yaw: 0, tilt: 0, zoom: 1, x: 0, y: 0 });
	}
	const expansion = t.phases.find(p => p.kind === 'expansion');
	assert.ok(cameraAt(sampleTimeline(t, Math.floor((expansion.start + expansion.end) / 2))).tilt > 0);
});

test('camera overrides interpolate, honour cuts and return to automatic outside their range', () => {
	const sample = { kind: 'play', progress: .5, time: 4 };
	const keys = [{ at: 3, yaw: 0, tilt: 0, zoom: 1, x: 0, y: 0 }, { at: 5, yaw: 20, tilt: 40, zoom: 2, x: .2, y: 0 }];
	assert.equal(cameraAt(sample, keys).yaw, 10);
	assert.equal(cameraAt(sample, [keys[0], { ...keys[1], cut: true }]).yaw, 0);
	assert.equal(cameraAt({ ...sample, time: 5 }, keys).yaw, 20);
	assert.deepEqual(cameraAt({ ...sample, time: 6 }, keys), cameraAt({ ...sample, time: 6 }));
});

test('replay pauses before boundary pixels and preserves colours through signed shifts and consecutive expansions', async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'episode-animation-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const ef = path.join(dir, 'expands.log'), pf = path.join(dir, 'pixels.log');
	fs.writeFileSync(ef, '0;0;2;2;0;0;COLORS\n20;1;3;2;1;0;truecolor\n20;2;3;3;1;1;COLORS_32\n40;3;4;3;1;1;COLORS_32\n');
	fs.writeFileSync(pf, '10;x;0;0;#ff0000\n20;x;-1;-1;#00ff00\n30;x;1;1;#0000ff\n');
	const ex = readExpansions(ef);
	assert.equal(await inspectReplay(pf, ex), 3);
	assert.deepEqual(ex.map(e => e.pixel), [0, 1, 1, 3]);
	const replay = new Replay(pf, ex);
	t.after(() => replay.close());
	const rgb = (x, y) => [...replay.ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
	await replay.advance(1, 0);
	assert.deepEqual(rgb(0, 0), [255, 0, 0]);
	await replay.advance(1, 1);
	assert.equal(replay.count, 1);
	assert.deepEqual(rgb(1, 0), [255, 0, 0]);
	assert.deepEqual(rgb(0, 0), [255, 255, 255]);
	await replay.advance(1, 2);
	assert.deepEqual(rgb(1, 1), [255, 0, 0]);
	assert.deepEqual(rgb(0, 0), [255, 255, 255]);
	await replay.advance(3, 3);
	assert.equal(replay.canvas.width, 4);
	assert.deepEqual(rgb(1, 1), [255, 0, 0]);
	assert.deepEqual(rgb(0, 0), [0, 255, 0]);
	assert.deepEqual(rgb(2, 2), [0, 0, 255]);
});

test('invalid logs and invalid camera config fail instead of silently corrupting a movie', async t => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'episode-invalid-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const pf = path.join(dir, 'pixels.log'), cf = path.join(dir, 'config.json');
	fs.writeFileSync(pf, '20;x;0;0;#ff0000\n10;x;0;0;#ff0000');
	await assert.rejects(inspectReplay(pf, [{ pixel: 0 }]), /sorted/);
	fs.writeFileSync(cf, JSON.stringify({ camera: [{ at: 5, zoom: 0 }] }));
	assert.throws(() => readConfig(cf), /keyframe/);
	fs.writeFileSync(cf, JSON.stringify({ render: { every: 0 } }));
	assert.throws(() => readConfig(cf), /render/);
	fs.writeFileSync(cf, JSON.stringify({ openingDuration: -1 }));
	assert.throws(() => readConfig(cf), /openingDuration/);
});
