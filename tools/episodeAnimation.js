const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { parseArgs } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { buildTimeline, sampleTimeline, cameraAt } = require('./episodeAnimation/timeline');
const { readExpansions, inspectReplay, Replay } = require('./episodeAnimation/replay');
const constants = require('../shared/constants.json');

const ROOT = path.resolve(__dirname, '..');
const DEFAULTS = {
	duration: 120, fps: 60, width: 1920, height: 1080,
	intro: 8, openingDuration: 3, expansion: 3, zoom: 1.5, outro: 5,
	background: 'tmp', backgroundColor: '#25152f', output: 'frames/episodeAnimation',
	firstFrame: null, seed: 17, year: constants.year, label: null,
	camera: [], render: { from: 1, to: null, every: 1 }, overwrite: false,
};

function readConfig(file) {
	const input = file ? JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) : {};
	const config = { ...DEFAULTS, ...input, render: { ...DEFAULTS.render, ...input.render } };
	for (const name of Object.keys(input)) if (!(name in DEFAULTS)) throw new Error(`Unknown config option: ${name}`);
	for (const name of ['duration', 'fps', 'width', 'height']) {
		if (!Number.isFinite(config[name]) || config[name] <= 0) throw new Error(`${name} must be positive.`);
	}
	for (const name of ['fps', 'width', 'height', 'seed', 'year']) if (!Number.isInteger(config[name])) throw new Error(`${name} must be an integer.`);
	if (config.width > 7680 || config.height > 4320 || config.fps > 240) throw new Error('Maximum output: 7680×4320, 240 fps.');
	for (const name of ['intro', 'openingDuration', 'expansion', 'zoom', 'outro']) {
		if (!Number.isFinite(config[name]) || config[name] < 0) throw new Error(`${name} must be nonnegative.`);
	}
	if (typeof config.output !== 'string' || !config.output.trim()) throw new Error('output must be a directory path.');
	if (config.background !== null && typeof config.background !== 'string') throw new Error('background must be a directory path or null.');
	if (config.firstFrame !== null && typeof config.firstFrame !== 'string') throw new Error('firstFrame must be an image path or null.');
	if (typeof config.overwrite !== 'boolean') throw new Error('overwrite must be a boolean.');
	if (typeof config.backgroundColor !== 'string' || !/^#[\da-f]{6}$/i.test(config.backgroundColor)) throw new Error('backgroundColor must be #rrggbb.');
	if (config.label !== null && typeof config.label !== 'string') throw new Error('label must be text or null.');
	if (!Array.isArray(config.camera)) throw new Error('camera must be an array of keyframes.');
	config.camera = config.camera.map((k, i) => {
		const pose = { yaw: 0, tilt: 0, zoom: 1, x: 0, y: 0, cut: false, ...k };
		if (!['at', 'yaw', 'tilt', 'zoom', 'x', 'y'].every(n => Number.isFinite(pose[n]))
			|| pose.at < 0 || pose.at > config.duration || pose.zoom <= 0 || Math.abs(pose.tilt) > 80 || Math.abs(pose.yaw) > 80
			|| (i > 0 && pose.at <= config.camera[i - 1].at) || typeof pose.cut !== 'boolean') throw new Error(`Invalid camera keyframe ${i + 1}.`);
		return pose;
	});
	const r = config.render;
	if (!Number.isInteger(r.from) || r.from < 1 || !Number.isInteger(r.every) || r.every < 1
		|| (r.to !== null && (!Number.isInteger(r.to) || r.to < r.from))) throw new Error('render requires positive integer from/every and to >= from (or null).');
	return config;
}

function backgroundFiles(directory) {
	if (!directory) return [];
	return fs.readdirSync(path.resolve(directory)).filter(name => /\.(jpe?g|png|webp)$/i.test(name))
		.filter(name => fs.statSync(path.join(directory, name)).isFile()).sort();
}

function rendererServer(config, backgrounds) {
	const threeRoot = path.dirname(path.dirname(require.resolve('three')));
	const html = `<!doctype html><meta charset="utf-8"><style>
		@font-face{font-family:Pixel;src:url('/font.ttf')}*{box-sizing:border-box}
		html,body{margin:0;overflow:hidden;width:100%;height:100%;background:#000}
		#bg,#fade,canvas{position:absolute;inset:0;width:100%;height:100%}
		#bg{z-index:0}canvas{z-index:1}#bg img{width:100%;height:100%;object-fit:cover}#fade{z-index:2;background:#000;pointer-events:none}
		#title{z-index:3;position:absolute;left:50%;top:50%;display:flex;gap:18px;align-items:center;transform-origin:center;white-space:nowrap;color:white;font-family:Pixel,sans-serif;opacity:0}
		#title img{width:96px;height:96px;image-rendering:pixelated}#brand{font-size:42px;font-weight:bold;line-height:1.2}#label{font-size:24px;margin-top:6px}
	</style><div id="bg"></div><div id="fade"></div><div id="title"><img src="/logo.svg"><div><div id="brand">PIXEL BATTLE</div><div id="label"></div></div></div>
	<script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script><script type="module" src="/scene.mjs"></script>`;
	return http.createServer((req, res) => {
		let url;
		try { url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
		if (url === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); return; }
		let file;
		const assets = { '/scene.mjs': path.join(__dirname, 'episodeAnimation/renderer.mjs'), '/growth.mjs': path.join(__dirname, 'episodeAnimation/growth.mjs'), '/logo.svg': path.join(ROOT, 'assets/logo.svg'), '/font.ttf': path.join(ROOT, 'assets/fonts/CustomFont.ttf') };
		if (assets[url]) file = assets[url];
		else if (/^\/background\/\d+$/.test(url)) {
			const name = backgrounds[Number(url.split('/').pop())];
			if (name) file = path.resolve(config.background, name);
		} else {
			const prefix = url.startsWith('/three/') ? '/three/' : url.startsWith('/addons/') ? '/addons/' : null;
			if (prefix) {
				const root = path.join(threeRoot, prefix === '/three/' ? 'build' : 'examples/jsm');
				const candidate = path.resolve(root, url.slice(prefix.length));
				if (candidate.startsWith(root + path.sep) && candidate.endsWith('.js')) file = candidate;
			}
		}
		if (!file || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
		const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
		res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] || 'application/octet-stream');
		res.setHeader('Cache-Control', 'public, max-age=3600');
		fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
	});
}

async function run(episode = 'CURRENT', configFile, { preview = false } = {}) {
	if (!/^(CURRENT|s\d+e\d+)$/i.test(episode)) throw new Error('Episode must be CURRENT or s<number>e<number>.');
	episode = episode.toUpperCase() === 'CURRENT' ? 'CURRENT' : episode.toLowerCase();
	const config = readConfig(configFile);
	const data = path.join(ROOT, 'db', ...(episode === 'CURRENT' ? [] : ['archive', episode]));
	const pixelsFile = path.join(data, 'pixels.log');
	const expansions = readExpansions(path.join(data, 'expands.log'));
	const backgrounds = backgroundFiles(config.background);
	if (config.background && !backgrounds.length) throw new Error(`No background images in ${config.background}. Use background: null for a solid background.`);
	console.log(`Indexing ${episode} pixel history…`);
	const total = await inspectReplay(pixelsFile, expansions);
	const timeline = buildTimeline(config, expansions, total);
	const from = config.render.from - 1, to = config.render.to === null ? timeline.totalFrames - 1 : config.render.to - 1;
	if (from > to || to >= timeline.totalFrames) throw new Error(`Render range must be within 1…${timeline.totalFrames}.`);
	const output = path.resolve(config.output);
	if (!preview) fs.mkdirSync(output, { recursive: true });
	const existing = preview ? [] : fs.readdirSync(output).filter(f => /^\d{8}\.png$/.test(f) || f === 'manifest.json');
	if (existing.length && !config.overwrite) throw new Error(`Output already contains frames: ${output}. Choose another output or set overwrite: true.`);
	if (config.overwrite) for (const name of existing) fs.unlinkSync(path.join(output, name));
	const label = config.label ?? `Пиксель батл ${config.year} ${episode === 'CURRENT' ? constants.episode : episode.toUpperCase()}`;
	const manifest = { episode, label, config, timeline, expansions, totalPixels: total, backgroundFrames: backgrounds.length, renderedFrames: 0, status: 'rendering' };
	const writeManifest = () => !preview && fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
	const replay = new Replay(pixelsFile, expansions);
	let browser, server, page;
	try {
		await replay.initialize(config.firstFrame && path.resolve(config.firstFrame));
		server = rendererServer(config, backgrounds);
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		const { chromium } = require('playwright');
		browser = await chromium.launch({ headless: !preview, args: ['--enable-unsafe-swiftshader', '--force-color-profile=srgb'] });
		page = await browser.newPage({ viewport: { width: config.width, height: config.height }, deviceScaleFactor: 1 });
		let pageError;
		page.on('pageerror', error => { pageError = error; });
		await page.goto(`http://127.0.0.1:${server.address().port}/`);
		await page.waitForFunction(() => typeof window.setupEpisode === 'function');
		await page.evaluate(options => window.setupEpisode(options), { config, expansions, label });
		writeManifest();
		console.log(`${total} pixels, ${expansions.length - 1} expansions, ${timeline.totalFrames} frames (${timeline.totalFrames / config.fps}s).`);
		if (preview) console.log('Preview: close the browser window to stop. No files will be saved.');
		let lastCount = -1, lastPart = -1;
		const started = performance.now();
		for (let frame = from; frame <= to; frame += preview ? 1 : config.render.every) {
			if (preview) {
				await delay(Math.max(0, (frame - from) * 1000 / config.fps - (performance.now() - started)));
				if (page.isClosed()) break;
				// Keep wall-clock playback speed even when rendering cannot reach the configured FPS.
				frame = Math.min(to, Math.max(frame, from + Math.floor((performance.now() - started) * config.fps / 1000)));
			}
			const sample = sampleTimeline(timeline, frame);
			await replay.advance(sample.count, sample.part);
			const changed = lastCount !== replay.count || lastPart !== replay.part;
			await page.evaluate(payload => window.renderEpisodeFrame(payload), {
				sample, pose: cameraAt(sample, config.camera), boardImage: changed ? replay.image() : null,
				background: backgrounds.length ? `/background/${frame % backgrounds.length}` : null,
			});
			if (pageError) throw pageError;
			lastCount = replay.count; lastPart = replay.part;
			if (!preview) await page.screenshot({ path: path.join(output, `${String(frame + 1).padStart(8, '0')}.png`), type: 'png', timeout: 120_000 });
			manifest.renderedFrames++;
			if (manifest.renderedFrames % 60 === 0) {
				writeManifest();
				console.log(`Frame ${frame + 1}/${timeline.totalFrames} · ${sample.kind} · ${replay.count}/${total} pixels`);
			}
		}
		manifest.status = 'complete';
		writeManifest();
		if (preview) {
			if (!page.isClosed()) {
				console.log('Preview finished. Close the browser window to exit.');
				await once(page, 'close');
			}
		} else console.log(`Saved ${manifest.renderedFrames} PNG frames to ${output}`);
		return manifest;
	} catch (error) {
		if (preview && page?.isClosed()) { manifest.status = 'closed'; return manifest; }
		manifest.status = 'failed'; manifest.error = error.message; writeManifest();
		throw error;
	} finally {
		await replay.close();
		await browser?.close();
		if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
	}
}

function parseCli(args) {
	const { values, positionals } = parseArgs({ args: args.map(String), options: { preview: { type: 'boolean', default: false } }, allowPositionals: true });
	if (positionals.length > 2) throw new Error('Usage: episodeAnimation [CURRENT|s<number>e<number>] [config.json] [--preview]');
	return [positionals[0], positionals[1], { preview: values.preview }];
}

const episodeAnimation = async (...args) => {
	try { return await run(...parseCli(args)); }
	catch (error) {
		console.error(`episodeAnimation: ${error.message}`);
		process.exitCode = 1;
	}
};
if (require.main === module) episodeAnimation(...process.argv.slice(2));
module.exports = { episodeAnimation, run, readConfig, backgroundFiles, parseCli };
