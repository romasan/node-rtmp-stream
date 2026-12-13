const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const directory = path.resolve(__dirname, '../../apps/admin/src/components/Tools/components/AntiBot');
function load(file, fetch) {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(directory, file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, fetch, Date, require: () => ({ APIhost: 'https://admin.test' }) });
    return exports;
}
const state = { settings: { enabled: false }, running: false, audit: [], report: null };

test('antibot API uses credentials, GET for reading and PUT for explicit mutations', async () => {
    const calls = [];
    const api = load('api.ts', async (...args) => { calls.push(args); return Response.json(state); });
    assert.equal((await api.requestAntiBot()).settings.enabled, false);
    await api.requestAntiBot({ command: 'moderate', id: 'account:twitch:42', action: 'timeout', minutes: 15 });
    assert.equal(calls[0][0], 'https://admin.test/admin/antibot');
    assert.equal(calls[0][1].credentials, 'include');
    assert.equal(calls[0][1].method, undefined);
    assert.equal(calls[1][1].method, 'PUT');
    assert.equal(JSON.parse(calls[1][1].body).action, 'timeout');
});
test('invalid reports and authentication failures are displayed as errors', async () => {
    for (const response of [new Response('login'), Response.json({}), Response.json({ error: 'Forbidden' }, { status: 403 })]) {
        const api = load('api.ts', async () => response);
        await assert.rejects(api.requestAntiBot());
    }
});
test('filters distinguish account restrictions, shared IP restrictions and dismissed records', () => {
    const { filterAccounts } = load('model.ts');
    const row = (id, patch = {}) => ({ id, nicknames: [id], ips: ['192.0.2.1'], signals: ['regular'], ...patch });
    const rows = [row('review'), row('account-ban', { restriction: true }), row('ip-ban', { ipRestrictions: { '192.0.2.1': true } }),
        row('dismissed', { dismissedUntil: Date.now() + 10000 }), row('expired', { restriction: Date.now() - 1 })];
    assert.deepEqual(Array.from(filterAccounts(rows, 'suspects', ''), item => item.id), ['review', 'expired']);
    assert.equal(filterAccounts(rows, 'restricted', '').length, 2);
    assert.equal(filterAccounts(rows, 'dismissed', '').length, 1);
    assert.equal(filterAccounts(rows, 'all', 'ровный ритм').length, 5);
    assert.equal(filterAccounts(rows, 'all', '192.0.2.1').length, 5);
});
