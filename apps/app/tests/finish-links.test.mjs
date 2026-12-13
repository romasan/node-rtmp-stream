import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const bridge = readFileSync(new URL('../web/bridge.js', import.meta.url), 'utf8');
const source = bridge.slice(bridge.indexOf('export function open_finish_link('), bridge.indexOf('export function open_chat_link(')).replace('export ', '');

function follow(url, origin = 'https://pixelbattles.ru', hash = '') {
    const assigned = [];
    const opened = [];
    const open = runInNewContext(`${source}\nopen_finish_link`, {
        URL,
        location: { origin, hash, assign: url => assigned.push(url) },
        window: { open: (...args) => opened.push(args) },
        timelapsePath: '/timelapse/',
    });
    open(url);
    return { assigned, opened };
}

test('external finish links open a separate tab for HTTP and HTTPS', () => {
    for (const url of ['https://youtube.com/watch?v=123', 'http://example.com/', 'https://pixelbattles.ru.example.com/']) {
        assert.deepEqual(follow(url), { assigned: [], opened: [[url, '_blank', 'noopener,noreferrer']] });
    }
});

test('platform links keep the current tab, including canonical links on localhost', () => {
    for (const [url, origin] of [
        ['https://pixelbattles.ru/game', 'https://pixelbattles.ru'],
        ['https://www.pixelbattles.ru/game', 'http://localhost:1234'],
        ['http://localhost:1234/game', 'http://localhost:1234'],
    ]) {
        assert.deepEqual(follow(url, origin), { assigned: [url], opened: [] });
    }
});

test('internal timelapse links preserve the local route, query and replay hash', () => {
    assert.deepEqual(follow('https://pixelbattles.ru/timelapse/?season=1', 'http://localhost:1234', '#staticHost=local'), {
        assigned: ['/timelapse/?season=1#staticHost=local'], opened: [],
    });
    assert.deepEqual(follow('https://pixelbattles.ru/timelapse/#season=2'), {
        assigned: ['/timelapse/#season=2'], opened: [],
    });
});

test('non-HTTP finish links do not navigate', () => {
    assert.deepEqual(follow('javascript:alert(1)'), { assigned: [], opened: [] });
});
