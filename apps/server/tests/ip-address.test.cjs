const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function resolveIP(proxyIp, forwarded, remoteAddress = '192.0.2.1') {
  const exports = {};
  const source = fs.readFileSync(require.resolve('../helpers/getIPAddress.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports, URL, require: name => name === '../config.json' ? { server: { proxyIp } } : require(name),
  });
  return exports.getIPAddress({ headers: { 'x-forwarded-for': forwarded }, socket: { remoteAddress } });
}

test('ignores forwarded headers when proxy support is disabled', () => {
  assert.equal(resolveIP(false, '198.51.100.1'), '192.0.2.1');
});
test('uses the address appended by the nearest proxy instead of a client-supplied prefix', () => {
  assert.equal(resolveIP(true, '198.51.100.1,  203.0.113.2 '), '203.0.113.2');
  assert.equal(resolveIP(true, ['198.51.100.1', '203.0.113.2']), '203.0.113.2');
});
test('missing, empty or invalid proxy headers fall back to the socket address', () => {
  for (const header of [undefined, '', 'unknown', '192.0.2.10, invalid', '192.0.2.10,', '192.0.2.10:1234', 'fe80::1%eth0']) {
    assert.equal(resolveIP(true, header), '192.0.2.1', String(header));
  }
});
test('canonicalizes equivalent IPv6 and IPv4-mapped IPv6 addresses', () => {
  assert.equal(resolveIP(true, '2001:0DB8:0000:0000:0000:0000:0000:0001'), '2001:db8::1');
  assert.equal(resolveIP(true, '::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(resolveIP(true, '0:0:0:0:0:ffff:c000:201'), '192.0.2.1');
  assert.equal(resolveIP(false, undefined, '::ffff:192.0.2.1'), '192.0.2.1');
});

function limitKey(ip) {
  const exports = {};
  const source = fs.readFileSync(require.resolve('../helpers/getIPAddress.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports, URL, require: name => name === '../config.json' ? { server: { proxyIp: false } } : require(name),
  });
  return exports.getIPLimitKey(ip);
}

test('IPv4 addresses are used as the limit key unchanged', () => {
  assert.equal(limitKey('192.0.2.1'), '192.0.2.1');
});

test('IPv6 addresses in one /64 share a limit key', () => {
  assert.equal(limitKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(limitKey('2001:db8:1:2:ffff:aaaa:bbbb:cccc'), '2001:db8:1:2::/64');
  assert.equal(limitKey('2001:0DB8:0001:0002:0000:0000:0000:0001'), '2001:db8:1:2::/64');
});

test('different IPv6 /64s get different limit keys', () => {
  assert.notEqual(limitKey('2001:db8:1:2::1'), limitKey('2001:db8:1:3::1'));
});

test('missing or invalid addresses do not produce a shared key', () => {
  assert.equal(limitKey(undefined), '');
  assert.equal(limitKey(''), '');
  assert.equal(limitKey('not-an-ip'), 'not-an-ip');
});
