const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');

function load(file, dependencies) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; }, Date, Number, Math });
  return exports;
}

function setup() {
  const state = { session: true, authorized: true, connected: true, ready: true, time: true, paused: false,
    ban: {}, limit: false, expiration: 0, scheme: 'test', current: '#ffffff', draws: [], countdowns: [] };
  const utils = {
    checkSession: () => state.session, checkUserAuthByToken: () => state.authorized,
    checkHasWSConnect: () => state.connected, getStatus: () => state.ready,
    getValue: () => state.paused, checkBan: query => Object.keys(query).some(key => state.ban[key]),
    checkIPRateLimit: req => { assert.equal(req, request); return state.limit; },
    getUserData: () => ({ name: 'player', area: 'twitch' }), getExpiration: () => state.expiration,
    getExpand: () => ({ width: 10, height: 10, shiftX: 2, shiftY: 3, colorScheme: state.scheme }),
    getPixelColor: () => state.current, drawPix: pixel => state.draws.push(pixel),
    updateClientCountdown: token => { state.countdowns.push(token); state.expiration = Date.now() + 5000; },
    uptateActiveTime() {}, Log() {},
  };
  const request = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
  const { placePixel } = load('utils/placePixel.ts', {
    '../utils': utils, '../helpers': { checkStillTime: () => state.time, getIPAddress: () => '127.0.0.1' },
    '../constants/colorSchemes': { colorSchemes: { test: { red: '#ff0000' }, truecolor: {} } },
  });
  return { state, place: (payload = { x: -2, y: -3, color: 'red' }) => placePixel(request, 'session-token', payload) };
}

test('places a pixel with server identity and starts cooldown before the next command', () => {
  const { state, place } = setup();
  assert.equal(place(), 'ok');
  assert.deepEqual(JSON.parse(JSON.stringify(state.draws)), [{ x: -2, y: -3, color: '#ff0000', nickname: 'player', area: 'twitch', uuid: 'session-token', ip: '127.0.0.1' }]);
  assert.deepEqual(state.countdowns, ['session-token']);
  assert.equal(place(), 'await');
  assert.equal(state.draws.length, 1);
});
for (const field of ['session', 'authorized', 'connected', 'ready']) {
  test(`rejects when ${field} is lost on an existing connection`, () => {
    const { state, place } = setup(); state[field] = false;
    assert.equal(place(), 'fail'); assert.equal(state.draws.length, 0); assert.equal(state.countdowns.length, 0);
  });
}
for (const kind of ['token', 'ip', 'nick']) {
  test(`rejects a live ${kind} ban`, () => {
    const { state, place } = setup(); state.ban[kind] = true;
    assert.equal(place(), 'fail'); assert.equal(state.draws.length, 0);
  });
}
for (const [field, value, result] of [['limit', 'too many', 'fail'], ['paused', true, 'paused'], ['time', false, 'timeout'], ['expiration', Date.now() + 60000, 'await'], ['current', '#ff0000', 'skip']]) {
  test(`preserves ${field} guard`, () => {
    const { state, place } = setup(); state[field] = value;
    assert.equal(place(), result); assert.equal(state.draws.length, 0); assert.equal(state.countdowns.length, 0);
  });
}
for (const payload of [{}, { x: NaN, y: 0, color: 'red' }, { x: 0.5, y: 0, color: 'red' }, { x: 8, y: 0, color: 'red' }, { x: 0, y: 7, color: 'red' }, { x: -3, y: 0, color: 'red' }, { x: 0, y: 0, color: '__proto__' }]) {
  test(`rejects invalid pixel ${JSON.stringify(payload)}`, () => {
    const { state, place } = setup(); assert.notEqual(place(payload), 'ok'); assert.equal(state.draws.length, 0);
  });
}
test('accepts only RGB hex in truecolor mode', () => {
  const { state, place } = setup(); state.scheme = 'truecolor';
  assert.equal(place({ x: 0, y: 0, color: 'invalid' }), 'skip');
  assert.equal(place({ x: 0, y: 0, color: '#12af56' }), 'ok');
});

test('HTTP pixel endpoint keeps inspection and refuses placement', () => {
  const { pix } = load('api/pix.ts', {
    '../helpers': { checkStillTime: () => false, getSearch: () => ({ x: '-2', y: '3' }), isNumber: value => Number.isFinite(Number(value)) },
    '../utils': { getPixelAuthor: () => ({ area: 'twitch', nickname: 'player', time: 123 }), getPixelColor: () => '#ff0000' },
  });
  const result = {};
  const response = { writeHead: (status, headers) => Object.assign(result, { status, headers }), end: body => { result.body = body; } };
  pix({ method: 'PUT' }, response);
  assert.equal(result.status, 405); assert.equal(result.headers.Allow, 'GET');
  pix({ method: 'GET', url: '/pix?x=-2&y=3' }, response);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), { x: -2, y: 3, time: 123, color: '#ff0000', area: 'twitch', name: 'player' });
});
