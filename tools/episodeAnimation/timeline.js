// Integer frame boundaries keep pauses and the requested duration exact at any fps.
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;

function buildTimeline(config, expansions, totalPixels) {
	const totalFrames = Math.round(config.duration * config.fps);
	const frames = (s) => Math.round(s * config.fps);
	const intro = frames(config.intro), expansion = frames(config.expansion);
	const zoom = frames(config.zoom), outro = frames(config.outro);
	const boundaries = [...expansions.map(e => e.pixel), totalPixels];
	const openingPart = expansions.findIndex((_, i) => boundaries[i + 1] > boundaries[i]);
	const opening = openingPart < 0 ? 0 : Math.min(frames(config.openingDuration ?? 3), boundaries[openingPart + 1] - boundaries[openingPart]);
	const nonempty = expansions.filter((_, i) => boundaries[i + 1] > boundaries[i]).length;
	const available = totalFrames - intro - expansion * (expansions.length - 1) - zoom - outro;
	if (available < Math.max(1, nonempty)) {
		throw new Error('Duration is too short for intro, expansion pauses, zoom, outro and pixel playback.');
	}
	// A ramp uses approximately half its frames below the cruising speed.
	// Borrow that time from the normal playback budget rather than extending the movie.
	const openingExtra = Math.min(Math.floor(opening / 2), available - nonempty);
	const phases = [];
	let cursor = 0, assigned = 0, weight = 0;
	const add = (kind, count, part, from, to = from) => {
		if (count > 0) phases.push({ kind, start: cursor, end: cursor + count, part, from, to });
		cursor += count;
	};
	add('intro', intro, 0, 0);
	for (let i = 0; i < expansions.length; i++) {
		if (i) add('expansion', expansion, i, boundaries[i]);
		const n = boundaries[i + 1] - boundaries[i];
		weight += n;
		// Reserve one frame per nonempty segment, then distribute the remaining budget.
		const cumulative = totalPixels ? Math.round((available - openingExtra - nonempty) * weight / totalPixels) : available;
		const count = cumulative - assigned + (n > 0 ? 1 : 0) + (i === openingPart ? openingExtra : 0);
		assigned = cumulative;
		add('play', count, i, boundaries[i], boundaries[i + 1]);
		if (count > 0 && i === openingPart) phases.at(-1).rampFrames = Math.min(opening, count);
	}
	add('zoom', zoom, expansions.length - 1, totalPixels);
	add('outro', outro, expansions.length - 1, totalPixels);
	if (cursor !== totalFrames) throw new Error('Internal frame allocation error.');
	return { totalFrames, fps: config.fps, phases, totalPixels };
}

function sampleTimeline(timeline, frame) {
	if (!Number.isInteger(frame) || frame < 0 || frame >= timeline.totalFrames) throw new Error('Frame out of range.');
	const phase = timeline.phases.find(p => frame >= p.start && frame < p.end);
	const progress = (frame - phase.start) / Math.max(1, phase.end - phase.start - 1);
	const k = frame - phase.start + 1, length = phase.end - phase.start, pixels = phase.to - phase.from;
	let count = phase.from;
	if (phase.kind === 'play') {
		if (phase.rampFrames > 1) {
			// Integrate a smoothstep rate: 1 event/frame -> constant batch size.
			// Normalizing the integral consumes every event at the original phase end.
			const weight = rampWeight(k, phase.rampFrames) / rampWeight(length, phase.rampFrames);
			count += Math.min(pixels, Math.floor(k + Math.max(0, pixels - length) * weight + 1e-9));
		} else count += Math.floor(pixels * k / length);
	}
	return { ...phase, progress, count, frame, time: frame / timeline.fps };
}

function rampWeight(k, frames) {
	if (k >= frames) return k - frames / 2;
	const n = k - 1, d = frames - 1;
	return n * (n + 1) * (2 * n + 1) / (2 * d * d) - n * n * (n + 1) * (n + 1) / (2 * d * d * d);
}

// Camera values are degrees, a fit-relative zoom and a board-relative target.
// User keyframes replace the automatic pose only between their first and last time.
function cameraAt(sample, keyframes = []) {
	const p = sample.progress;
	let pose;
	if (sample.kind === 'intro') {
		const t = ease((p - .45) / .55);
		pose = { yaw: lerp(-14, 0, t), tilt: 12 * (1 - t) + 58 * Math.sin(t * Math.PI), zoom: lerp(1.35, 1, t), x: 0, y: 0 };
	} else if (sample.kind === 'expansion') {
		pose = { yaw: -18 * Math.sin(p * Math.PI), tilt: 50 * Math.sin(p * Math.PI), zoom: 1, x: 0, y: 0 };
	} else pose = { yaw: 0, tilt: 0, zoom: 1, x: 0, y: 0 };
	if (!keyframes.length || sample.time < keyframes[0].at || sample.time > keyframes.at(-1).at) return pose;
	let index = keyframes.findIndex(k => k.at > sample.time);
	if (index < 0) index = keyframes.length;
	const a = keyframes[Math.max(0, index - 1)], b = keyframes[Math.min(index, keyframes.length - 1)];
	const t = a === b || b.cut ? 0 : ease((sample.time - a.at) / (b.at - a.at));
	for (const key of ['yaw', 'tilt', 'zoom', 'x', 'y']) pose[key] = lerp(a[key], b[key], t);
	return pose;
}

module.exports = { buildTimeline, sampleTimeline, cameraAt, ease, lerp };
