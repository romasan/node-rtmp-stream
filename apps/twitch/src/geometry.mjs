export function zoomAt(view, x, y, factor) {
    const scale = Math.min(80, Math.max(0.05, view.scale * factor));
    return { scale, x: x - (x - view.x) * scale / view.scale, y: y - (y - view.y) * scale / view.scale };
}
export function cellAt(view, geometry, x, y) {
    const column = Math.floor((x - view.x) / view.scale), row = Math.floor((y - view.y) / view.scale);
    if (column < 0 || row < 0 || column >= geometry.width || row >= geometry.height) return null;
    return { column, row, x: column - (geometry.shiftX || 0), y: row - (geometry.shiftY || 0) };
}
export function fitBoard(width, height, geometry) {
    const scale = Math.max(0.05, Math.min((width - 24) / geometry.width, Math.max(1, height - 140) / geometry.height));
    return { scale, x: (width - geometry.width * scale) / 2, y: (height - geometry.height * scale) / 2 };
}
