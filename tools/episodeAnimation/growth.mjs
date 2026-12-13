// Move edges and crop the texture instead of stretching the existing artwork.
export function expansionCrop(before, after, progress) {
	const p = Math.max(0, Math.min(1, progress));
	const t = p * p * (3 - 2 * p);
	const rect = e => ({ left: -e.shiftX, right: e.width - e.shiftX, bottom: e.shiftY - e.height, top: e.shiftY });
	const old = rect(before), full = rect(after);
	const edge = key => Math.round(old[key] + (full[key] - old[key]) * t) || 0;
	const left = edge('left'), right = edge('right'), bottom = edge('bottom'), top = edge('top');
	const width = right - left, height = top - bottom;
	return {
		left, right, bottom, top, width, height,
		u: (left - full.left) / after.width,
		v: (bottom - full.bottom) / after.height,
		uScale: width / after.width,
		vScale: height / after.height,
	};
}
