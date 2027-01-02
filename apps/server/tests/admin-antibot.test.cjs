require('../../../tools/register-typescript');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, requireDependency) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, require: requireDependency });
    return exports;
}
function response() {
    return { headers: {}, setHeader(key, value) { this.headers[key] = value; },
        writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); }, end(body) { this.body = body; } };
}

test('admin routing never exposes antibot without both a valid session and moderator rights', async () => {
    let called = 0, session = false, admin = false;
    const router = load('../api/admin/index.ts', name => {
        if (name === '../../utils/canvasMaintenance') return require('../utils/canvasMaintenance');
        if (name === '../../constants/moderation') return require('../constants/moderation');
        if (name === '../../utils/auth') return { getAdminAccess: () => ({ administrator: true, permissions: [] }) };
        if (name === '../../utils') return { getToken: () => 'session', checkSession: () => session, checkIsAdmin: () => admin };
        if (name === './antibot') return { antibot: () => { called++; } };
        return {};
    }).default;
    for (const [hasSession, isAdmin] of [[false, false], [false, true], [true, false]]) {
        session = hasSession; admin = isAdmin;
        await router({ url: '/admin/antibot' }, response(), { getInfo() {} });
        assert.equal(called, 0);
    }
    session = true; admin = true;
    await router({ url: '/admin/antibot' }, response(), { getInfo() {} });
    assert.equal(called, 1);
});

test('GET only reads antibot state; explicit commands validate methods and payloads', async () => {
    const calls = [];
    const handler = load('../api/admin/antibot.ts', name => {
        if (name === '../../utils/adminActions') return { recordAdminAction() {} };
        if (name === '../../helpers') return { getPostPayload: req => req.payload };
        if (name === '../../utils/auth') return { getAuthID: () => 'twitch:admin' };
        if (name === '../../utils/sessions') return { getToken: () => 'session' };
        if (name === '../../utils/antibot') return {
            getAntiBotState: () => ({ running: false }), runAntiBotAnalysis: async () => calls.push('analyze'),
            updateAntiBotSettings: (...args) => calls.push(args), moderateAntiBotAccount: (...args) => calls.push(args),
        };
        assert.fail(name);
    }).antibot;
    const read = response(); await handler({ method: 'GET' }, read);
    assert.equal(read.status, 200); assert.equal(read.headers['Cache-Control'], 'no-store'); assert.equal(calls.length, 0);
    const invalid = response(); await handler({ method: 'PUT', payload: {} }, invalid); assert.equal(invalid.status, 400);
    const method = response(); await handler({ method: 'DELETE' }, method); assert.equal(method.status, 405);
    const update = response(); await handler({ method: 'PUT', payload: { command: 'settings', settings: { enabled: true } } }, update);
    assert.equal(update.status, 200); assert.deepEqual(calls[0], [{ enabled: true }, 'twitch:admin']);
});
