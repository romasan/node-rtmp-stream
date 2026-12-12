const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(require.resolve('../../apps/admin/pages/login/index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);

async function openLogin(url, window = {}) {
    const location = new URL(url);
    const content = { innerHTML: 'Авторизация' };
    const forms = [];
    const context = vm.createContext({
        location,
        window,
        console: { log() {} },
        document: {
            location,
            createElement: tag => ({ tag, children: [], appendChild(child) { this.children.push(child); }, submit() { forms.push(this); } }),
            head: { appendChild(script) { script.onload(); } },
            body: { appendChild() {} },
            querySelector: selector => {
                assert.equal(selector, '#content');
                return content;
            },
        },
        // A failed or throttled guest-session request must not hide the login form.
        fetch: () => Promise.reject(new Error('/start is unavailable')),
    });
    for (const script of scripts) vm.runInContext(script, context);
    await new Promise(setImmediate);
    return { content: content.innerHTML, location, forms };
}

test('local login remains available without a preliminary guest-session request', async () => {
    for (const [url, action] of [
        ['http://localhost:1234/login/?local', 'http://localhost:1234/__api/auth/local'],
        ['http://127.0.0.1:1234/login/?local', 'http://127.0.0.1:1234/__api/auth/local'],
        ['http://localhost:1420/login/?local', 'http://localhost:1420/__api/auth/local'],
        ['http://localhost:1235/login/?local', 'http://localhost:8080/auth/local'],
    ]) {
        const { content, location } = await openLogin(url);
        assert.ok(content.includes(`action="${action}" method="POST"`), url);
        assert.match(content, /name="login"/);
        assert.match(content, /type="password" name="password"/);
        assert.equal(location.href, url);
    }
});

test('VK SDK access token is submitted to the local API without leaving it in the URL', async () => {
    let configured;
    const sdk = {
        Config: { init(config) { configured = config; } },
        ConfigResponseMode: { Callback: 'callback' },
        ConfigSource: { LOWCODE: 'lowcode' },
        WidgetEvents: { ERROR: 'error' },
        OneTapInternalEvents: { LOGIN_SUCCESS: 'success' },
        Auth: { exchangeCode: async (code, deviceId) => {
            assert.equal(code, 'vk-code');
            assert.equal(deviceId, 'vk-device');
            return { access_token: 'vk-access-without-id-token' };
        } },
        OneTap: class {
            render() { return this; }
            on(event, callback) {
                if (event === 'success') callback({ code: 'vk-code', device_id: 'vk-device' });
                return this;
            }
        },
    };
    const page = await openLogin('http://localhost:1234/login/?vk', { VKIDSDK: sdk });
    assert.equal(configured.redirectUrl, 'http://localhost:1234/');
    assert.equal(page.forms.length, 1);
    assert.equal(page.forms[0].method, 'POST');
    assert.equal(page.forms[0].action, 'http://localhost:1234/__api/auth/vk');
    assert.equal(page.forms[0].children[0].name, 'access_token');
    assert.equal(page.forms[0].children[0].value, 'vk-access-without-id-token');
    assert.equal(page.location.href, 'http://localhost:1234/login/?vk');
});

test('provider login uses the same API host as the game on each site hostname', async () => {
    for (const [url, target] of [
        ['http://localhost:1234/login/?twitch', 'http://localhost:1234/__api/auth/twitch'],
        ['http://127.0.0.1:1420/login/?twitch', 'http://127.0.0.1:1420/__api/auth/twitch'],
        ['https://pixelbattles.ru/login/?discord', 'https://api.pixelbattles.ru/auth/discord'],
        ['https://www.pixelbattles.ru/login/?steam', 'https://api.pixelbattles.ru/auth/steam'],
        ['https://tg.pixelbattles.ru/login/?twitch', 'https://api.pixelbattles.ru/auth/twitch'],
    ]) {
        assert.equal((await openLogin(url)).location.href, target, url);
    }
});
