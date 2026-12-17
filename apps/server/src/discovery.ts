import dgram from 'node:dgram';
import os from 'node:os';

export interface DiscoveryServiceOptions {
  httpPort: number;
  udpPort?: number;
  getServerInfo: () => {
    server_serial: string;
    school_name: string;
    venue_name: string;
    version: string;
    setup_completed: boolean;
  };
}

const VIRTUAL_INTERFACE_PATTERN =
  /clash|flclash|mihomo|meta|wintun|tun\b|tap\b|vethernet|wsl|docker|vmware|virtualbox|vbox|tailscale|zerotier|wireguard|wg\d|utun|loopback|hamachi|npcap|hyper-v/i;

function isPrivateLanIpv4(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function isLinkLocalOrBenchmarkIpv4(ip: string): boolean {
  return ip.startsWith('169.254.') || ip.startsWith('198.18.') || ip.startsWith('198.19.');
}

/**
 * 对本机非回环 IPv4 地址按局域网可达性排序：
 * 优先物理网卡的私有局域网段（192.168/10/172.16-31），将 Clash/TUN/vEthernet/WSL 等虚拟网卡后置。
 */
export function rankLanIpAddresses(
  ifaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
): string[] {
  const candidates: Array<{ address: string; score: number }> = [];
  for (const [name, list] of Object.entries(ifaces)) {
    const isVirtualName = VIRTUAL_INTERFACE_PATTERN.test(name);
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      let score = 0;
      if (isPrivateLanIpv4(item.address)) score += 100;
      if (!isLinkLocalOrBenchmarkIpv4(item.address)) score += 40;
      if (!isVirtualName) score += 50;
      if (item.mac && item.mac !== '00:00:00:00:00:00') score += 20;
      candidates.push({ address: item.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const unique = Array.from(new Set(candidates.map((c) => c.address)));
  return unique.length > 0 ? unique : ['127.0.0.1'];
}

export function getLanIpAddresses(): string[] {
  return rankLanIpAddresses(os.networkInterfaces());
}

/**
 * SV-03 / IF-01：局域网 UDP 自动服务发现响应器
 * 学生机/教师机向 UDP 41234 广播 "YQ_ARENA_DISCOVER"，服务器 10ms 内回复 JSON 地址与版本。
 */
export function startLanDiscoveryResponder(opts: DiscoveryServiceOptions): { close: () => void } {
  const udpPort = opts.udpPort ?? 41234;
  let socket: dgram.Socket | null = null;
  try {
    let bound = false;
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', () => {
      // 仅在绑定阶段失败时优雅关闭，避免单次发包瞬态错误永久杀死发现服务
      if (!bound) {
        try {
          socket?.close();
        } catch {
          // ignore
        }
        socket = null;
      }
    });
    socket.on('listening', () => {
      bound = true;
    });
    socket.on('message', (msg, rinfo) => {
      try {
        if (msg.toString('utf8').trim() !== 'YQ_ARENA_DISCOVER') return;
        const info = opts.getServerInfo();
        const ips = getLanIpAddresses();
        const reply = JSON.stringify({
          service: 'yq-arena-os-edu',
          url: `http://${ips[0]}:${opts.httpPort}`,
          ips,
          port: opts.httpPort,
          ...info,
        });
        socket?.send(Buffer.from(reply, 'utf8'), rinfo.port, rinfo.address, () => {
          // 忽略单包发送瞬态错误
        });
      } catch {
        // 忽略异常广播包或临时状态错误
      }
    });
    socket.bind(udpPort);
  } catch {
    socket = null;
  }

  return {
    close: () => {
      try {
        socket?.close();
      } catch {
        // ignore
      }
    },
  };
}
