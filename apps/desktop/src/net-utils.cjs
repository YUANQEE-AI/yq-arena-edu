/**
 * 纯函数工具（不依赖 Electron 运行时，便于在 Node/Vitest 下直接单元测试）
 * - 优先筛选真实物理网卡 MAC 与局域网定向广播地址，避免 Clash/WSL/vEthernet 虚拟网卡干扰
 * - 统一解析桌面客户端入口（开发热更新 URL / 打包离线 client-dist / 工作区 dist / 默认本机服务）
 */

const VIRTUAL_INTERFACE_PATTERN =
  /clash|flclash|mihomo|meta|wintun|tun\b|tap\b|vethernet|wsl|docker|vmware|virtualbox|vbox|tailscale|zerotier|wireguard|wg\d|utun|loopback|hamachi|npcap|hyper-v/i;

function isPrivateLanIpv4(ip) {
  if (typeof ip !== 'string') return false;
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function selectPrimaryMacAddress(ifaces) {
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    const isVirtual = VIRTUAL_INTERFACE_PATTERN.test(name);
    for (const item of list || []) {
      if (
        !item ||
        item.internal ||
        item.family !== 'IPv4' ||
        !item.mac ||
        item.mac === '00:00:00:00:00:00'
      ) {
        continue;
      }
      let score = 0;
      if (!isVirtual) score += 100;
      if (isPrivateLanIpv4(item.address)) score += 50;
      candidates.push({ mac: item.mac.toUpperCase(), score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.length > 0 ? candidates[0].mac : null;
}

function ipv4ToInt(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

function intToIpv4(num) {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

function ipv4BroadcastAddress(ip, netmask) {
  const ipInt = ipv4ToInt(ip);
  const maskInt = ipv4ToInt(netmask);
  if (ipInt === null || maskInt === null) return null;
  const bcast = (ipInt | (~maskInt >>> 0)) >>> 0;
  return intToIpv4(bcast);
}

function getDiscoveryTargets(ifaces) {
  const targets = ['127.0.0.1'];
  for (const [name, list] of Object.entries(ifaces || {})) {
    if (VIRTUAL_INTERFACE_PATTERN.test(name)) continue;
    for (const item of list || []) {
      if (!item || item.internal || item.family !== 'IPv4') continue;
      if (!isPrivateLanIpv4(item.address)) continue;
      const bcast = ipv4BroadcastAddress(item.address, item.netmask);
      if (bcast && bcast !== item.address) {
        targets.push(bcast);
      }
    }
  }
  targets.push('255.255.255.255');
  return Array.from(new Set(targets));
}

function normalizeHttpUrl(raw) {
  let clean = String(raw || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  return clean;
}

function resolveRendererTarget(opts) {
  const clientUrl = normalizeHttpUrl(opts.clientUrl);
  const serverUrl = normalizeHttpUrl(opts.serverUrl);
  const existsSync = opts.existsSync;

  if (clientUrl) {
    return { type: 'url', target: clientUrl };
  }
  if (serverUrl && opts.loadRemote) {
    return { type: 'url', target: serverUrl };
  }
  if (opts.packagedDistPath && existsSync(opts.packagedDistPath)) {
    return { type: 'file', target: opts.packagedDistPath };
  }
  if (opts.devDistPath && existsSync(opts.devDistPath)) {
    return { type: 'file', target: opts.devDistPath };
  }
  return { type: 'url', target: serverUrl || 'http://127.0.0.1:8780' };
}

const AUTO_LAUNCH_REG_NAME = 'YQArenaOSEdu';
const AUTO_LAUNCH_FLAG = '--autostart';

function isLaunchedAtLogin(argv) {
  return Array.isArray(argv) && argv.includes(AUTO_LAUNCH_FLAG);
}

function buildAutoLaunchSettings(opts) {
  const args = [];
  if (!opts.isPackaged && opts.appPath) {
    args.push(opts.appPath);
  }
  args.push(AUTO_LAUNCH_FLAG);
  if (opts.cacheDir) {
    args.push(`--cache-dir=${opts.cacheDir}`);
  }
  if (opts.serverUrl) {
    args.push(`--server-url=${opts.serverUrl}`);
  }
  return {
    name: AUTO_LAUNCH_REG_NAME,
    openAtLogin: Boolean(opts.enabled),
    path: opts.execPath,
    args,
  };
}

function isTeacherEmergencyUnlockShortcut(input) {
  if (!input || input.type === 'keyUp') return false;
  const key = String(input.key || '').toLowerCase();
  return Boolean(input.control && input.shift && input.alt && key === 'u');
}

function shouldBlockLockedShortcut(input) {
  if (!input || input.type === 'keyUp') return false;
  if (isTeacherEmergencyUnlockShortcut(input)) return false;
  const key = String(input.key || '').toLowerCase();
  if (input.alt && key === 'f4') return true;
  if ((input.control || input.meta) && (key === 'w' || key === 'q' || key === 'r' || key === 'l' || key === 't' || key === 'n')) {
    return true;
  }
  if (key === 'f5' || key === 'f11' || key === 'escape') return true;
  return false;
}

module.exports = {
  AUTO_LAUNCH_REG_NAME,
  AUTO_LAUNCH_FLAG,
  selectPrimaryMacAddress,
  ipv4BroadcastAddress,
  getDiscoveryTargets,
  normalizeHttpUrl,
  resolveRendererTarget,
  isLaunchedAtLogin,
  buildAutoLaunchSettings,
  isTeacherEmergencyUnlockShortcut,
  shouldBlockLockedShortcut,
};
