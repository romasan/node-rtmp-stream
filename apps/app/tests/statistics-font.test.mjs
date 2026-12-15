import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createChatFontLoader } from '../web/chat-font.mjs';

const bridge = readFileSync(new URL('../web/bridge.js', import.meta.url), 'utf8');
const source = bridge.slice(bridge.indexOf('export function cancel_stats()'), bridge.indexOf('let messageSubmission;'))
    .replaceAll('export ', '');

function fixture({ failFonts = false } = {}) {
    let finishFonts;
    const fonts = new Promise(resolve => { finishFonts = resolve; });
    const loads = [];
    const installed = [];
    const shown = [];
    const statuses = [];
    const loader = name => createChatFontLoader(async () => {
        loads.push(name);
        await fonts;
        return { ok: !failFonts, status: 503, arrayBuffer: async () => new ArrayBuffer(1) };
    }, () => installed.push(name));
    const api = runInNewContext(`let statsRequest;\n${source}\n({ stats, cancel_stats })`, {
        AbortController, Promise,
        request: async () => ({ json: async () => ({
            total: 10, onlineCount: 1,
            leaderboard: [{ place: 1, name: 'ただ乗りする人😀', platform: 'twitch', count: 10 }],
            onlineList: [{ name: '日本語🌸', area: 'discord' }],
        }) }),
        loadChatFont: loader('japanese'), loadEmojiFont: loader('emoji'),
        client: {
            stats_status: text => statuses.push(text),
            load_stats: json => { shown.push(JSON.parse(json)); return true; },
        },
    });
    return { ...api, loads, installed, shown, statuses, finishFonts };
}

test('rating opened before chat installs fallback fonts before displaying both player lists', async () => {
    const f = fixture();
    const pending = f.stats();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.shown.length, 0);
    assert.deepEqual(f.loads.sort(), ['emoji', 'japanese']);
    f.finishFonts();
    await pending;
    assert.deepEqual(f.installed.sort(), ['emoji', 'japanese']);
    assert.equal(f.shown[0].leaderboard[0].name, 'ただ乗りする人😀');
    assert.equal(f.shown[0].onlineList[0].name, '日本語🌸');
    await f.stats();
    assert.equal(f.loads.length, 2, 'later openings reuse installed fonts');
});

test('closing or reopening rating during font loading discards stale results', async () => {
    const f = fixture();
    const first = f.stats();
    f.cancel_stats();
    const second = f.stats();
    f.finishFonts();
    await Promise.all([first, second]);
    assert.equal(f.shown.length, 1);
});

test('font download failures still allow rating data to be displayed', async () => {
    const f = fixture({ failFonts: true });
    const pending = f.stats();
    f.finishFonts();
    await pending;
    assert.equal(f.shown.length, 1);
    assert.deepEqual(f.installed, []);
    assert.deepEqual(f.statuses, ['Загрузка…']);
});
