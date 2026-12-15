import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLanAddresses, isPrivateIPv4 } from '../src/lan-detector.mjs';

test('isPrivateIPv4 validates RFC1918 addresses', () => {
  assert.equal(isPrivateIPv4('192.168.1.105'), true);
  assert.equal(isPrivateIPv4('10.0.0.42'), true);
  assert.equal(isPrivateIPv4('172.16.0.5'), true);
  assert.equal(isPrivateIPv4('8.8.8.8'), false);
  assert.equal(isPrivateIPv4('172.32.0.1'), false);
});

test('detectLanAddresses prefers Wi-Fi over virtual adapters and handles unavailable networks', () => {
  const multi = detectLanAddresses({
    'vEthernet (WSL)': [{ family: 'IPv4', internal: false, address: '172.24.160.1' }],
    'Wi-Fi': [{ family: 'IPv4', internal: false, address: '192.168.1.105' }],
    Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  });
  assert.equal(multi.available, true);
  assert.equal(multi.primary.address, '192.168.1.105');
  assert.equal(multi.primary.interfaceName, 'Wi-Fi');
  assert.equal(multi.candidates.length, 2);

  const empty = detectLanAddresses({
    Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  });
  assert.equal(empty.available, false);
  assert.equal(empty.primary, null);
  assert.ok(empty.reason.includes('No active private IPv4'));
});
