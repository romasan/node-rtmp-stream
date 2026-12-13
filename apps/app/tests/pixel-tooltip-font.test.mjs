import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createChatFontLoader } from '../web/chat-font.mjs';

const bridge = readFileSync(new URL('../web/bridge.js', import.meta.url), 'utf8');
const source = bridge.slice(bridge.indexOf('let pixelInspection;'), bridge.indexOf('export async function place_pixel('))
    .replaceAll('export ', '');

function fixture() {
    let finishFonts;
    const fonts = new Promise(resolve => { finishFonts = resolve; });
    const installed = [];
    const shown = [];
    const timers = [];
    const loads = [];
    const loader = name => createChatFontLoader(async () => {
        loads.push(name);
        await fonts;
        return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
    }, () => installed.push(name));
    const api = runInNewContext(`${source}\n({ inspect_pixel, cancel_pixel_inspection })`, {
        AbortController, URLSearchParams, Promise,
        setTimeout: callback => { timers.push(callback); return timers.length; },
        clearTimeout() {},
        request: async () => ({ json: async () => ({ x: 1, y: 2, name: 'ただ乗りする人😀', area: 'twitch', time: 1000, color: '#000000' }) }),
        loadChatFont: loader('japanese'), loadEmojiFont: loader('emoji'),
        client: { pixel_details: (...args) => shown.push(args) },
    });
    return { ...api, installed, shown, loads, finishFonts, run: () => timers.shift()() };
}

// Inspect a pixel before opening chat: the font must be installed before layout.
test('tooltip loads Japanese and emoji fonts before displaying the author', async () => {
    const f = fixture();
    f.inspect_pixel(1, 2, false);
    const pending = f.run();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.shown.length, 0);
    assert.deepEqual(f.loads.sort(), ['emoji', 'japanese']);
    f.finishFonts();
    await pending;
    assert.deepEqual(f.installed.sort(), ['emoji', 'japanese']);
    assert.equal(f.shown[0][3], 'ただ乗りする人😀');
    f.inspect_pixel(1, 2, false);
    await f.run();
    assert.equal(f.loads.length, 2, 'later tooltips reuse the registered fonts');
});

test('moving away during font loading does not display a stale tooltip', async () => {
    const f = fixture();
    f.inspect_pixel(1, 2, false);
    const pending = f.run();
    await new Promise(resolve => setImmediate(resolve));
    f.cancel_pixel_inspection();
    f.finishFonts();
    await pending;
    assert.equal(f.shown.length, 0);
});
