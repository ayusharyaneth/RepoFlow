import os from 'node:os';

const VIRTUAL_INTERFACE_PATTERNS = [
  /vethernet/i,
  /hyper-v/i,
  /wsl/i,
  /docker/i,
  /vmware/i,
  /virtualbox/i,
  /vbox/i,
  /loopback/i,
  /tailscale/i,
  /zerotier/i,
  /hamachi/i,
  /utun/i,
  /tun\d/i,
  /tap\d/i,
];

const WIFI_OR_PHYSICAL_PATTERNS = [
  /wi-?fi/i,
  /wlan/i,
  /wireless/i,
  /en0/i,
  /eth\d/i,
  /ethernet/i,
];

export function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

export function isLinkLocalIPv4(ip) {
  return ip.startsWith('169.254.');
}

function scoreInterface(name, address) {
  let score = 0;
  if (isPrivateIPv4(address)) score += 100;
  if (address.startsWith('192.168.')) score += 25;
  if (WIFI_OR_PHYSICAL_PATTERNS.some((re) => re.test(name))) score += 50;
  if (VIRTUAL_INTERFACE_PATTERNS.some((re) => re.test(name))) score -= 120;
  if (isLinkLocalIPv4(address)) score -= 200;
  return score;
}

/**
 * Detects reachable private IPv4 addresses on local network interfaces.
 * Accepts an optional `interfacesMap` for deterministic unit testing.
 */
export function detectLanAddresses(interfacesMap = os.networkInterfaces()) {
  const candidates = [];

  for (const [name, addrs] of Object.entries(interfacesMap || {})) {
    if (!Array.isArray(addrs)) continue;
    for (const info of addrs) {
      const family = typeof info.family === 'string' ? info.family : info.family === 4 ? 'IPv4' : '';
      if (family !== 'IPv4' || info.internal) continue;
      if (!isPrivateIPv4(info.address)) continue;

      const isVirtual = VIRTUAL_INTERFACE_PATTERNS.some((re) => re.test(name));
      candidates.push({
        interfaceName: name,
        address: info.address,
        netmask: info.netmask || null,
        isVirtual,
        score: scoreInterface(name, info.address),
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const primary = candidates.find((c) => !c.isVirtual) || candidates[0] || null;
  return {
    available: Boolean(primary),
    primary,
    candidates,
    reason: primary
      ? null
      : 'No active private IPv4 LAN interface was detected. Connect to a Wi-Fi or local Ethernet network and try again.',
  };
}

export function getLanSecurityNotice(lanAddress, port) {
  return {
    warning:
      'LAN access is active. Any device connected to the same Wi-Fi / local network can access this development server.',
    sameWifiNote: `Make sure your phone and this computer are connected to the same Wi-Fi network, then open http://${lanAddress}:${port} on your phone.`,
    troubleshooting: [
      'If your phone cannot load the URL, check whether your Wi-Fi network has AP/client isolation enabled (common on public or guest Wi-Fi).',
      'Check if Windows Defender Firewall or a local firewall is blocking incoming connections to Node.js or the dev server port (do not disable your firewall globally).',
    ],
  };
}
