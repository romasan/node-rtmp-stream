const fs = require('node:fs');
const readline = require('node:readline');
const { createCanvas, loadImage } = require('canvas');

function readExpansions(file) {
	const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(s => s.trim());
	if (!rows.length) throw new Error('expands.log is empty.');
	return rows.map((row, index) => {
		const [time, , width, height, shiftX, shiftY] = row.split(';');
		const e = { time: Number(time), width: Number(width), height: Number(height), shiftX: Number(shiftX || 0), shiftY: Number(shiftY || 0), pixel: 0 };
		if (!Object.values(e).every(Number.isFinite) || !Number.isInteger(e.width) || !Number.isInteger(e.height)
			|| e.width < 1 || e.height < 1 || e.width * e.height > 16_777_216
			|| !Number.isInteger(e.shiftX) || !Number.isInteger(e.shiftY)) throw new Error(`Invalid expansion row ${index + 1}.`);
		if (index && e.time < Number(rows[index - 1].split(';')[0])) throw new Error('Expansion times must be sorted.');
		return e;
	});
}

function parsePixel(line, number) {
	const [time, , x, y, color] = line.split(';');
	const pixel = { time: Number(time), x: Number(x), y: Number(y), color };
	if (!time || !x || !y || !Number.isFinite(pixel.time) || !Number.isInteger(pixel.x) || !Number.isInteger(pixel.y)
		|| !/^#[\da-f]{6}$/i.test(color)) throw new Error(`Invalid pixel row ${number}. Expected timestamp;provider;x;y;#rrggbb;...`);
	return pixel;
}

async function* pixels(file) {
	const stream = fs.createReadStream(file);
	const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
	let number = 0;
	try {
		for await (const line of lines) {
			number++;
			if (line.trim()) yield parsePixel(line, number);
		}
	} finally { lines.close(); stream.destroy(); }
}

async function inspectReplay(file, expansions) {
	let count = 0, next = 1, lastTime = -Infinity;
	for await (const p of pixels(file)) {
		if (p.time < lastTime) throw new Error('Pixel timestamps must be sorted.');
		lastTime = p.time;
		while (next < expansions.length && p.time >= expansions[next].time) expansions[next++].pixel = count;
		count++;
	}
	while (next < expansions.length) expansions[next++].pixel = count;
	return count;
}

class Replay {
	constructor(file, expansions) {
		this.iterator = pixels(file)[Symbol.asyncIterator]();
		this.expansions = expansions;
		this.count = 0;
		this.part = 0;
		this.canvas = createCanvas(expansions[0].width, expansions[0].height);
		this.ctx = this.canvas.getContext('2d');
		this.ctx.fillStyle = '#fff';
		this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
	}
	async initialize(firstFrame) {
		if (firstFrame) this.ctx.drawImage(await loadImage(firstFrame), 0, 0);
	}
	expand() {
		const before = this.expansions[this.part], after = this.expansions[++this.part];
		const next = createCanvas(after.width, after.height), ctx = next.getContext('2d');
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, after.width, after.height);
		ctx.drawImage(this.canvas, after.shiftX - before.shiftX, after.shiftY - before.shiftY);
		this.canvas = next;
		this.ctx = ctx;
	}
	async advance(count, part) {
		if (count < this.count || part < this.part) throw new Error('Replay cannot move backwards.');
		while (this.count < count) {
			while (this.part + 1 < this.expansions.length && this.count >= this.expansions[this.part + 1].pixel) this.expand();
			const { value: p, done } = await this.iterator.next();
			if (done) throw new Error('pixels.log changed or ended during rendering.');
			const e = this.expansions[this.part];
			this.ctx.fillStyle = p.color;
			this.ctx.fillRect(p.x + e.shiftX, p.y + e.shiftY, 1, 1);
			this.count++;
		}
		while (this.part < part) this.expand();
	}
	image() { return 'data:image/png;base64,' + this.canvas.toBuffer('image/png').toString('base64'); }
	async close() { await this.iterator.return(); }
}

module.exports = { readExpansions, inspectReplay, Replay };
