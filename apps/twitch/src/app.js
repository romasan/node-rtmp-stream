import { decodeFrame, encodePixel } from './protocol.mjs';
import { Connection } from './connection.mjs';
import { zoomAt, cellAt, fitBoard } from './geometry.mjs';
import config from '../generated/palette.json';

const API = 'https://api.pixelbattles.ru';
const $ = id => document.getElementById(id);
const mobile = new URLSearchParams(location.search).get('platform') === 'mobile' || matchMedia('(pointer: coarse)').matches;
document.documentElement.dataset.mobile = String(mobile);
const sdk = window.Twitch?.ext;
const field = $('field'), ctx = field.getContext('2d');
const board = document.createElement('canvas'), pixels = board.getContext('2d');
let geometry, view = { scale: 1, x: 0, y: 0 }, ready = false, active = false, connected = false;
let authorized = false, name = '', paused = false, finishAt = Infinity, cooldownAt = 0, cooldownDuration = 0;
let selected = '', selectedColor = '#000000', pendingCell, inspecting, inspectController, inspectTimer;
let snapshotController, snapshotVersion = 0, buffered = [], placing = null, requestId = 0, picking = false;
let cooldownTimer, renderRequested = false, editKey = '', focusedBeforeDialog;
let custom;
try { custom = JSON.parse(localStorage.getItem('palette'));
    if (!custom || typeof custom !== 'object' || Array.isArray(custom)) custom = null;
    else custom = Object.fromEntries(Object.entries(custom).filter(([, value]) => /^#[\da-f]{6}$/i.test(value)));
} catch { /* Storage is optional in the Twitch iframe. */ }
custom ??= { ...config.colorSchemes.truecolor };

function status(text) { $('status').textContent = text; }
function resetPlacement() { if (placing) clearTimeout(placing.timer); placing = null; }
function clearInspection() { clearTimeout(inspectTimer); inspectController?.abort(); inspecting = null; $('pixel').hidden = true; }
const connection = new Connection({ api: API, onFrame(data) {
    try {
        if (!(data instanceof ArrayBuffer)) return;
        const bytes = new Uint8Array(data);
        if (bytes.length === 1 && bytes[0] === 7) return;
        const frame = decodeFrame(bytes);
        if (frame.init) {
            const init = frame.init;
            connected = true; authorized = Boolean(init.isAuthorized); name = init.name || '';
            paused = Boolean(init.paused); finishAt = init.hasFinish ? Date.now() + Number(init.finishMs || 0) : Infinity;
            setCooldown(init.countdown || 0);
            if (authorized) closeDialog('identity');
            void snapshot(init.canvas); updateStatus();
        }
        if (frame.expand) void snapshot(frame.expand);
        if (frame.reloadCanvas) void snapshot(frame.reloadCanvas);
        if (frame.drawPix) {
            if (!ready) { buffered.push(frame.drawPix); if (buffered.length > 100000) { buffered = []; void snapshot(geometry); } }
            else { drawPixel(frame.drawPix); draw(); }
        }
        if (frame.cooldown) setCooldown(frame.cooldown.milliseconds || 0);
        if (frame.pause) { paused = Boolean(frame.pause.paused); updateStatus(); }
        if (frame.placePixelResult && frame.placePixelResult.requestId === placing?.id) {
            const result = frame.placePixelResult.status; resetPlacement();
            if (result === 'ok' || result === 'skip') { pendingCell = null; $('confirm').hidden = true; updateStatus(); }
            else status(({ await: 'Дождитесь окончания кулдауна', paused: 'Пауза', timeout: 'Сезон завершён', fail: 'Пиксель не поставлен' })[result] || 'Ошибка постановки пикселя');
            draw();
        }
    } catch { status('Ошибка данных. Переподключение…'); connection.open(); }
}, onState(state) {
    connected = false; ready = false; resetPlacement();
    snapshotController?.abort(); clearInspection();
    $('retry').hidden = !active || ['connecting', 'closed'].includes(state);
    status(({ waiting: 'Ожидание Twitch…', connecting: 'Подключение…', disconnected: 'Соединение потеряно. Повторяем…', denied: 'Доступ ограничен', unauthorized: 'Обновите расширение для входа через Twitch' })[state] || '');
} });

async function snapshot(nextGeometry) {
    if (!nextGeometry) return;
    const version = ++snapshotVersion;
    snapshotController?.abort(); snapshotController = new AbortController();
    const controller = snapshotController;
    const deadline = setTimeout(() => controller.abort(new Error('Snapshot timeout')), 15000);
    ready = false; buffered = []; clearInspection(); pendingCell = null; $('confirm').hidden = true;
    const previous = geometry; geometry = { shiftX: 0, shiftY: 0, ...nextGeometry };
    if (!previous) view = fitBoard(innerWidth, innerHeight, geometry);
    else { view.x -= (geometry.shiftX - previous.shiftX) * view.scale; view.y -= (geometry.shiftY - previous.shiftY) * view.scale; }
    palette(); status('Загрузка полотна…');
    try {
        const response = await connection.request('/canvas.png', { cache: 'no-store', signal: snapshotController.signal });
        const image = await createImageBitmap(await response.blob());
        if (version !== snapshotVersion || !active || !connected) { image.close(); return; }
        if (image.width !== geometry.width || image.height !== geometry.height) { image.close(); throw new Error('Canvas dimensions changed'); }
        board.width = geometry.width; board.height = geometry.height;
        pixels.drawImage(image, 0, 0); image.close();
        buffered.forEach(drawPixel); buffered = []; ready = true; draw(); updateStatus(); $('retry').hidden = true;
    } catch (error) {
        if (error.name !== 'AbortError' && version === snapshotVersion && active) { status('Не удалось загрузить полотно'); $('retry').hidden = false; }
    } finally {
        clearTimeout(deadline);
    }
}
function drawPixel(pixel) {
    const x = pixel.x + geometry.shiftX, y = pixel.y + geometry.shiftY;
    if (x >= 0 && y >= 0 && x < board.width && y < board.height) { pixels.fillStyle = pixel.color; pixels.fillRect(x, y, 1, 1); }
}
function draw() {
    if (!active || renderRequested) return;
    renderRequested = true;
    requestAnimationFrame(() => {
        renderRequested = false;
        const dpr = devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, innerWidth, innerHeight); ctx.imageSmoothingEnabled = false;
        if (!ready) return;
        ctx.drawImage(board, view.x, view.y, board.width * view.scale, board.height * view.scale);
        if (pendingCell) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(view.x + pendingCell.column * view.scale, view.y + pendingCell.row * view.scale, view.scale, view.scale); }
    });
}
function resize() {
    field.width = Math.round(innerWidth * devicePixelRatio); field.height = Math.round(innerHeight * devicePixelRatio);
    for (const id of ['identity', 'color-dialog']) if (!$(id).hidden) snapWindow($(id));
    draw();
}
addEventListener('resize', resize);
function zoom(factor, x = innerWidth / 2, y = innerHeight / 2) { if (!ready) return; clearInspection(); view = zoomAt(view, x, y, factor); draw(); }
$('zoom-in').onclick = () => zoom(1.3);
$('zoom-out').onclick = () => zoom(1 / 1.3);
field.addEventListener('wheel', event => { event.preventDefault(); zoom(event.deltaY > 0 ? 1 / 1.1 : 1.1, event.clientX, event.clientY); }, { passive: false });
function setCooldown(duration) { cooldownAt = Date.now() + duration; cooldownDuration = duration; tick(); }
function updateStatus() {
    if (!connected || !ready) return;
    status(paused ? 'Пауза' : Date.now() >= finishAt ? 'Сезон завершён' : picking ? 'Выберите цвет на полотне' : authorized ? `Играете как ${name}` : 'Выберите цвет и пиксель');
}
function tick() {
    const remaining = Math.max(0, cooldownAt - Date.now());
    $('cooldown').hidden = remaining <= 0;
    $('cooldown-fill').style.width = `${cooldownDuration ? 100 * (1 - remaining / cooldownDuration) : 100}%`;
    $('cooldown-text').textContent = `${(remaining / 1000).toFixed(1)} с`;
    $('confirm').disabled = !ready || paused || Date.now() >= finishAt || remaining > 0 || Boolean(placing);
    if (finishAt <= Date.now()) updateStatus();
}
function persist() { try { localStorage.setItem('palette', JSON.stringify(custom)); } catch { /* Optional storage. */ } }
function palette() {
    const truecolor = geometry?.colorScheme === 'truecolor';
    const colors = truecolor ? custom : config.colorSchemes[geometry?.colorScheme] || {};
    if (!Object.prototype.hasOwnProperty.call(colors, selected)) selected = Object.keys(colors).at(-1) || '';
    selectedColor = colors[selected] || '#000000';
    $('selected').style.background = selectedColor; $('selected').disabled = !truecolor;
    $('selected').title = selectedColor; $('add-color').hidden = !truecolor;
    const addColor = $('add-color');
    $('palette').style.setProperty('--palette-width', `${81 + Math.ceil((Object.keys(colors).length + Number(truecolor)) / 2) * 21 - 1 + 9}px`);
    $('swatches').replaceChildren(...Object.entries(colors).map(([key, color]) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'swatch';
        button.style.background = color; button.title = color; button.setAttribute('aria-label', `Цвет ${color}`); button.setAttribute('aria-pressed', String(key === selected));
        button.onclick = () => { selected = key; palette(); };
        button.ondblclick = () => { if (truecolor && !mobile) editColor(key); };
        button.oncontextmenu = event => { event.preventDefault(); if (truecolor) editColor(key); };
        return button;
    }), addColor);
}
function snapWindow(element) {
    const rect = element.getBoundingClientRect();
    element.style.left = `${Math.round(Math.max(0, Math.min(innerWidth - rect.width, rect.left)))}px`;
    element.style.top = `${Math.round(Math.max(0, Math.min(innerHeight - rect.height, rect.top)))}px`;
    element.style.transform = 'none';
}
function updateDialogLayer() {
    const open = ['identity', 'color-dialog'].some(id => !$(id).hidden);
    for (const child of $('game').children) child.inert = open && !['identity', 'color-dialog', 'identity-backdrop'].includes(child.id);
    $('identity-backdrop').hidden = $('identity').hidden;
}
function openDialog(id) {
    focusedBeforeDialog = document.activeElement;
    for (const dialog of ['identity', 'color-dialog']) $(dialog).hidden = dialog !== id;
    updateDialogLayer(); snapWindow($(id));
    $(id).querySelector('button, input')?.focus();
    if (id === 'color-dialog') paintColor();
}
function closeDialog(id) {
    const wasOpen = !$(id).hidden;
    $(id).hidden = true; updateDialogLayer();
    if (wasOpen && ['identity', 'color-dialog'].every(dialog => $(dialog).hidden)) focusedBeforeDialog?.focus?.({ preventScroll: true });
}
function draggable(handle, element, minimumY = 0) {
    let drag;
    handle.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        const rect = element.getBoundingClientRect();
        drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
        handle.setPointerCapture(event.pointerId); event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
        if (!drag) return;
        const rect = element.getBoundingClientRect();
        element.style.left = `${Math.round(Math.max(0, Math.min(innerWidth - rect.width, drag.left + event.clientX - drag.x)))}px`;
        element.style.top = `${Math.round(Math.max(minimumY, Math.min(innerHeight - rect.height, drag.top + event.clientY - drag.y)))}px`;
        element.style.bottom = 'auto'; element.style.transform = 'none';
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, () => { drag = null; });
}
draggable($('palette-grip'), $('bottom'), 40);
for (const id of ['identity', 'color-dialog']) draggable($(id).querySelector('header'), $(id));
// Keep keyboard focus within a visible dialog. No game keyboard shortcuts.
for (const id of ['identity', 'color-dialog']) $(id).addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const items = [...$(id).querySelectorAll('button:not([hidden]), input')].filter(item => !item.disabled);
    const first = items[0], last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) { last.focus(); event.preventDefault(); }
    else if (!event.shiftKey && document.activeElement === last) { first.focus(); event.preventDefault(); }
});
function requireIdentity() {
    const loggedIn = !String(sdk?.viewer?.opaqueId || '').startsWith('A');
    $('identity-message').textContent = loggedIn ? 'Чтобы рисовать под своим ником и использовать общий кулдаун с сайтом, разрешите Twitch передать игре ваш ID.' : 'Для участия сначала войдите в свой аккаунт Twitch, затем откройте расширение снова.';
    $('share').hidden = !loggedIn; openDialog('identity');
}
$('share').onclick = () => { sdk?.actions.requestIdShare(); };
for (const id of ['identity-close', 'identity-dismiss']) $(id).onclick = () => closeDialog('identity');
function place(cell) {
    if (!ready || !connected || !cell || picking) return;
    if (!authorized) { requireIdentity(); return; }
    if (paused || Date.now() >= finishAt || Date.now() < cooldownAt || placing || !selected) return;
    const id = ++requestId;
    if (!connection.send(encodePixel(cell.x, cell.y, selected, id))) { status('Нет подключения'); return; }
    placing = { id, timer: setTimeout(() => { resetPlacement(); status('Ответ не получен. Проверьте полотно перед повтором.'); }, 10000) };
    status('Ставим пиксель…'); tick();
}
$('confirm').onclick = () => place(pendingCell);
function inspect(cell) {
    if (!cell) { clearInspection(); return; }
    const key = `${cell.x}:${cell.y}`;
    if (inspecting === key) return;
    clearInspection(); inspecting = key;
    inspectTimer = setTimeout(async () => {
        inspectController = new AbortController();
        try {
            const response = await connection.request(`/twitch/pix?x=${cell.x}&y=${cell.y}`, { signal: inspectController.signal });
            const pixel = await response.json();
            if (inspecting !== key || !active) return;
            const time = pixel.time < 0 ? '' : new Date(finishAt <= Date.now() ? pixel.time : Date.now() - pixel.time).toLocaleString('ru');
            $('pixel').textContent = `(${cell.x}, ${cell.y}) ${pixel.color || ''}\n${pixel.name || 'Нет автора'}${pixel.area ? ` · ${pixel.area}` : ''}${time ? `\n${time}` : ''}`;
            $('pixel').hidden = false;
        } catch { /* Hover details are optional when the connection is lost. */ }
    }, 400);
}
function activateCell(cell, touch) {
    if (!cell || !ready) return;
    if (picking) {
        const color = pixels.getImageData(cell.column, cell.row, 1, 1).data;
        picking = false; setHex(`#${[...color].slice(0, 3).map(value => value.toString(16).padStart(2, '0')).join('')}`); openDialog('color-dialog'); updateStatus(); return;
    }
    if (touch) { pendingCell = cell; $('confirm').hidden = false; inspect(cell); draw(); tick(); }
    else place(cell);
}
const pointers = new Map(); let gesture = null, moved = false, longPress;
function measure() { const points = [...pointers.values()]; const a = points[0], b = points[1] || a; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) }; }
field.onpointerdown = event => {
    if (event.button !== 0 || !ready || !geometry) return;
    field.setPointerCapture(event.pointerId); pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture = measure(); if (pointers.size === 1) moved = false; else moved = true;
    clearTimeout(longPress);
    if (event.pointerType !== 'mouse' && pointers.size === 1) longPress = setTimeout(() => { moved = true; inspect(cellAt(view, geometry, event.clientX, event.clientY)); }, 500);
};
field.onpointermove = event => {
    if (!geometry) return;
    if (!pointers.has(event.pointerId)) { if (ready) inspect(cellAt(view, geometry, event.clientX, event.clientY)); return; }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const next = measure(), dx = next.x - gesture.x, dy = next.y - gesture.y;
    // Accumulate movement against the original down position until a drag starts.
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true; clearTimeout(longPress); clearInspection();
    view.x += dx; view.y += dy;
    if (pointers.size > 1 && gesture.distance > 0) view = zoomAt(view, next.x, next.y, next.distance / gesture.distance);
    gesture = next; draw();
};
function release(event, cancelled = false) {
    clearTimeout(longPress);
    if (!pointers.has(event.pointerId)) return;
    if (!cancelled && !moved && pointers.size === 1 && geometry) activateCell(cellAt(view, geometry, event.clientX, event.clientY), mobile || event.pointerType !== 'mouse');
    pointers.delete(event.pointerId); if (pointers.size) gesture = measure();
}
field.onpointerup = event => release(event);
field.onpointercancel = event => release(event, true);
field.onlostpointercapture = event => release(event, true);
field.onpointerleave = () => { if (!pointers.size) clearInspection(); };
field.oncontextmenu = event => { event.preventDefault(); if (ready) inspect(cellAt(view, geometry, event.clientX, event.clientY)); };

let hsv = { h: 0, s: 1, v: 1 };
function hsvHex() {
    const { h, s, v } = hsv, c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    const rgb = [[c,x,0],[x,c,0],[0,c,x],[0,x,c],[x,0,c],[c,0,x]][Math.floor(h / 60) % 6];
    return '#' + rgb.map(value => Math.round((value + m) * 255).toString(16).padStart(2, '0')).join('');
}
function setHex(hex) {
    if (!/^#[\da-f]{6}$/i.test(hex)) return;
    const [r,g,b] = [1,3,5].map(index => parseInt(hex.slice(index,index+2),16) / 255);
    const max = Math.max(r,g,b), min = Math.min(r,g,b), d = max-min;
    let h = !d ? 0 : max === r ? ((g-b)/d)%6 : max === g ? (b-r)/d+2 : (r-g)/d+4;
    hsv = { h: (h*60+360)%360, s: max ? d/max : 0, v: max }; paintColor();
}
function paintColor() {
    $('hue').value = hsv.h;
    $('hex').value = hsvHex(); $('color-preview').style.background = hsvHex(); $('color-save').disabled = false;
    const canvas = $('saturation'), context = canvas.getContext('2d');
    if (canvas.clientWidth && canvas.clientHeight) { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; }
    $('hue-marker').style.top = `${Math.round(3 + hsv.h / 360 * Math.max(0, $('hue-well').clientHeight - 8))}px`;
    context.fillStyle = `hsl(${hsv.h} 100% 50%)`; context.fillRect(0,0,canvas.width,canvas.height);
    const white = context.createLinearGradient(0,0,canvas.width,0); white.addColorStop(0,'white'); white.addColorStop(1,'transparent'); context.fillStyle=white; context.fillRect(0,0,canvas.width,canvas.height);
    const black = context.createLinearGradient(0,0,0,canvas.height); black.addColorStop(0,'transparent'); black.addColorStop(1,'black'); context.fillStyle=black; context.fillRect(0,0,canvas.width,canvas.height);
    const color = hsvHex();
    context.fillStyle = '#' + [1,3,5].map(index => (255 - parseInt(color.slice(index,index+2),16)).toString(16).padStart(2,'0')).join('');
    const x = Math.round(hsv.s * canvas.width) - 8, y = Math.round((1-hsv.v) * canvas.height) - 8;
    for (const [dx,dy,width,height] of [[7,0,2,5],[7,11,2,5],[0,7,5,2],[11,7,5,2]]) context.fillRect(x+dx,y+dy,width,height);
}
function editColor(key) {
    picking = false; editKey = key; $('color-delete').hidden = !key; setHex(custom[key] || selectedColor); openDialog('color-dialog'); updateStatus();
}
$('selected').onclick = () => editColor(selected);
$('add-color').onclick = () => editColor('');
for (const id of ['color-close','color-cancel']) $(id).onclick = () => closeDialog('color-dialog');
$('hue').oninput = () => { hsv.h = Number($('hue').value); paintColor(); };
function huePoint(event) { const rect = $('hue').getBoundingClientRect(); hsv.h = Math.max(0, Math.min(360, (event.clientY - rect.top) / rect.height * 360)); paintColor(); }
$('hue').onpointerdown = event => { event.preventDefault(); $('hue').focus(); $('hue').setPointerCapture(event.pointerId); huePoint(event); };
$('hue').onpointermove = event => { if ($('hue').hasPointerCapture(event.pointerId)) huePoint(event); };
new ResizeObserver(() => { if (!$('color-dialog').hidden) paintColor(); }).observe($('saturation-well'));
$('hex').oninput = () => { if ($('hex').checkValidity()) setHex($('hex').value); else $('color-save').disabled = true; };
function saturationPoint(event) { const rect = $('saturation').getBoundingClientRect(); hsv.s = Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)); hsv.v = 1-Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height)); paintColor(); }
$('saturation').onpointerdown = event => { $('saturation').setPointerCapture(event.pointerId); saturationPoint(event); };
$('saturation').onpointermove = event => { if (event.buttons) saturationPoint(event); };
$('color-save').onclick = () => { const color = hsvHex(); const existing = Object.entries(custom).find(([, value]) => value.toLowerCase() === color); if (editKey) delete custom[editKey]; selected = existing?.[0] !== editKey && existing ? existing[0] : color; custom[selected] = color; persist(); palette(); closeDialog('color-dialog'); };
$('color-delete').onclick = () => { delete custom[editKey]; persist(); palette(); closeDialog('color-dialog'); };
$('eyedropper').onclick = () => { picking = true; closeDialog('color-dialog'); updateStatus(); };

$('play').onclick = () => {
    active = true; $('play').hidden = true; $('game').hidden = false; resize();
    cooldownTimer = setInterval(tick, 100); connection.open(); $('collapse').focus();
};
function collapse() {
    active = false; ready = false; connected = false; connection.close(); clearInterval(cooldownTimer);
    snapshotController?.abort(); ++snapshotVersion; clearInspection(); resetPlacement(); pointers.clear(); clearTimeout(longPress);
    for (const id of ['identity','color-dialog']) closeDialog(id);
    $('game').hidden = true; $('play').hidden = false; $('play').focus();
}
$('collapse').onclick = collapse;
$('retry').onclick = () => connection.open();
addEventListener('pagehide', () => { if (active) collapse(); });
addEventListener('online', () => { if (active) connection.open(); });
if (sdk) {
    sdk.onAuthorized(auth => { authorized = false; connection.setAuth(auth); });
    sdk.onVisibilityChanged(visible => { if (!visible) { connection.close(); connected = false; ready = false; } else if (active) connection.open(); });
    sdk.onContext(context => {
        if (mobile || context.arePlayerControlsVisible === undefined) return;
        document.documentElement.style.setProperty('--safe-bottom', context.arePlayerControlsVisible ? '64px' : '16px');
    });
    sdk.onError(() => status('Ошибка Twitch. Попробуйте открыть расширение снова.'));
} else { $('play').disabled = true; $('play').textContent = 'Откройте игру в Twitch'; }
