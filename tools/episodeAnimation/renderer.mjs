import * as THREE from '/three/three.module.js';
import { RoundedBoxGeometry } from '/addons/geometries/RoundedBoxGeometry.js';
import { expansionCrop } from '/growth.mjs';

const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setClearColor(0, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.append(renderer.domElement);
const camera = new THREE.PerspectiveCamera(38, 16 / 9, .005, 1000);
scene.add(new THREE.HemisphereLight(0xffffff, 0x76618a, 2.4));
const light = new THREE.DirectionalLight(0xffffff, 3);
light.position.set(-2, 4, 8);
scene.add(light);
const board = new THREE.Group();
scene.add(board);
let texture, surface, slab, config, expansions, unit, previousImage;
const bg = document.querySelector('#bg'), fade = document.querySelector('#fade'), title = document.querySelector('#title');
const clamp = x => Math.max(0, Math.min(1, x));
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const mix = (a, b, t) => a + (b - a) * t;
const deg = THREE.MathUtils.degToRad;
let tiles, tileSeeds, tileGeometry;
const gridStrength = { value: 0 };

function bounds(e) {
	return { x: (e.width / 2 - e.shiftX) * unit, y: (e.shiftY - e.height / 2) * unit, w: e.width * unit, h: e.height * unit };
}

async function image(src) {
	const img = new Image();
	img.src = src;
	await img.decode();
	return img;
}

window.setupEpisode = async (options) => {
	config = options.config;
	expansions = options.expansions;
	unit = 1 / Math.max(expansions[0].width, expansions[0].height);
	renderer.setSize(config.width, config.height);
	camera.aspect = config.width / config.height;
	camera.updateProjectionMatrix();
	document.querySelector('#label').textContent = options.label;
	title.style.transform = `translate(-50%, -50%) scale(${config.width / 960})`;
	bg.style.background = config.backgroundColor;
	await document.fonts.ready;
	let seed = config.seed >>> 0;
	const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
	// Each instance lands on one actual pixel; large boards use a distributed subset.
	const cells = expansions[0].width * expansions[0].height;
	tileSeeds = Array.from({ length: Math.min(cells, 8192) }, () => Array.from({ length: 8 }, rand));
	tileGeometry = new RoundedBoxGeometry(1, 1, .13, 2, .075);
	tiles = new THREE.InstancedMesh(tileGeometry, new THREE.MeshStandardMaterial({ color: '#fff7ff', roughness: .4, metalness: .03 }), tileSeeds.length);
	scene.add(tiles);
};

async function setBoard(src, part) {
	if (previousImage === src) return;
	previousImage = src;
	const img = await image(src);
	const e = expansions[part], b = bounds(e);
	texture?.dispose();
	texture = new THREE.Texture(img);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.magFilter = THREE.NearestFilter;
	texture.minFilter = THREE.NearestFilter;
	texture.generateMipmaps = false;
	texture.needsUpdate = true;
	if (surface) {
		board.remove(surface, slab);
		surface.geometry.dispose(); surface.material.dispose();
		slab.geometry.dispose(); slab.material.dispose();
	}
	const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
	// Shared strength also applies when a changed texture compiles a new material this frame.
	material.onBeforeCompile = shader => {
		shader.uniforms.gridStrength = gridStrength;
		shader.uniforms.gridSize = { value: new THREE.Vector2(e.width, e.height) };
		shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float gridStrength;\nuniform vec2 gridSize;');
		shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
			vec2 grid = fract(vMapUv * gridSize);
			float edge = min(min(grid.x, 1.0-grid.x), min(grid.y, 1.0-grid.y));
			diffuseColor.rgb *= 1.0 - gridStrength * (1.0 - smoothstep(0.01, 0.055, edge));`);
	};
	surface = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h), material);
	surface.position.set(b.x, b.y, .004);
	slab = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, .016), new THREE.MeshStandardMaterial({ color: '#e8dcf0', roughness: .7, transparent: true }));
	slab.position.set(b.x, b.y, -.008);
	board.add(slab, surface);
}

function animateTiles(sample) {
	const p = sample.progress;
	const b = bounds(expansions[0]);
	const e = expansions[0];
	const dummy = new THREE.Object3D();
	const heroCount = 7;
	tiles.visible = sample.kind === 'intro' && p < .94;
	if (!tiles.visible) return;
	for (let i = 0; i < tileSeeds.length; i++) {
		const r = tileSeeds[i], hero = i < heroCount;
		const cell = Math.floor(i * e.width * e.height / tileSeeds.length);
		const tx = b.x + ((cell % e.width + .5) / e.width - .5) * b.w;
		const ty = b.y + (.5 - (Math.floor(cell / e.width) + .5) / e.height) * b.h;
		const startX = hero ? Math.sin(i * 2.4) * .65 : (r[0] - .5) * 7;
		const startY = hero ? Math.cos(i * 2.4) * .6 : (r[1] - .5) * 5;
		const local = smooth((p - .48 - r[2] * .07) / .37);
		dummy.position.set(mix(startX + .06 * Math.sin(sample.time + i), tx, local), mix(startY + .08 * Math.cos(sample.time * .8 + i), ty, local), mix(hero ? .25 : -1 - r[3] * 3, 0, local));
		dummy.rotation.set((r[4] - .5 + sample.time * .1) * (1 - local), (r[5] * 2 + sample.time * .18) * (1 - local), (r[6] + sample.time * .09) * (1 - local));
		const size = mix(hero ? .19 + r[7] * .08 : .04, unit * .96, local);
		const visibility = hero ? 1 : smooth((p - .38) / .15);
		dummy.scale.setScalar(size * visibility * (1 - smooth((p - .89) / .05)));
		dummy.updateMatrix(); tiles.setMatrixAt(i, dummy.matrix);
	}
	tiles.instanceMatrix.needsUpdate = true;
}

window.renderEpisodeFrame = async ({ sample, pose, boardImage, background }) => {
	if (background && bg.dataset.src !== background) {
		const img = await image(background);
		bg.replaceChildren(img);
		bg.dataset.src = background;
	}
	if (boardImage) await setBoard(boardImage, sample.part);
	const current = bounds(expansions[sample.part]);
	// The replay snapshot already has the final size. Reveal it by growing both
	// meshes and cropping their texture, keeping old pixels fixed in world space.
	const crop = expansionCrop(
		expansions[sample.kind === 'expansion' ? sample.part - 1 : sample.part],
		expansions[sample.part], sample.kind === 'expansion' ? sample.progress : 1,
	);
	if (surface) {
		const x = (crop.left + crop.right) / 2 * unit, y = (crop.bottom + crop.top) / 2 * unit;
		surface.scale.set(crop.uScale, crop.vScale, 1);
		slab.scale.set(crop.uScale, crop.vScale, 1);
		surface.position.set(x, y, .004);
		slab.position.set(x, y, -.008);
		texture.offset.set(crop.u, crop.v);
		texture.repeat.set(crop.uScale, crop.vScale);
	}
	let b = current;
	if (sample.kind === 'expansion') {
		const old = bounds(expansions[sample.part - 1]), t = smooth(sample.progress);
		b = Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, mix(old[k], current[k], t)]));
	}
	const fit = Math.max(b.h, b.w / camera.aspect) / (2 * Math.tan(deg(camera.fov / 2))) * 1.13;
	let distance = fit / pose.zoom;
	if (sample.kind === 'zoom') distance *= Math.exp(-6 * sample.progress ** 3);
	const target = new THREE.Vector3(b.x + pose.x * b.w, b.y + pose.y * b.h, 0);
	const tilt = deg(pose.tilt), yaw = deg(pose.yaw);
	camera.position.copy(target).add(new THREE.Vector3(Math.sin(yaw) * Math.cos(tilt), -Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)).multiplyScalar(distance));
	camera.up.set(0, 1, 0);
	camera.lookAt(target);
	camera.near = Math.max(.00001, distance / 1000);
	camera.updateProjectionMatrix();
	const introOpacity = sample.kind === 'intro' ? smooth((sample.progress - .82) / .13) : 1;
	board.visible = sample.kind !== 'outro';
	if (surface) {
		surface.material.opacity = introOpacity;
		slab.material.opacity = introOpacity;
	}
	gridStrength.value = .24 * (1 - smooth((sample.time - config.intro) / .75));
	animateTiles(sample);
	let black = sample.kind === 'intro' ? 1 - smooth(sample.progress / .06) : 0;
	if (sample.kind === 'zoom') black = smooth((sample.progress - .85) / .15);
	if (sample.kind === 'outro') black = 1;
	fade.style.opacity = black;
	title.style.opacity = sample.kind === 'outro' ? smooth(sample.progress / .22) : 0;
	renderer.render(scene, camera);
	// Readback makes the capture independent of RAF, playback speed and wall time.
	renderer.getContext().finish();
};
