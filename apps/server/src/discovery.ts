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

export function getLanIpAddresses(): string[] {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(ifaces)) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) {
        ips.push(item.address);
      }
    }
  }
  return ips.length > 0 ? ips : ['127.0.0.1'];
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
