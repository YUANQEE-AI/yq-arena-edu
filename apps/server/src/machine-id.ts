import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SERIAL_SALT = 'yq-arena-os-edu-machine-serial-v1';

/**
 * 将任意本机硬件指纹映射为确定性商业设备序列号：YQSRV-XXXX-XXXX
 * 同一台机器重装软件保持同一序列号，不同电脑生成不同序列号，防止授权文件跨机复制盗用。
 */
export function deriveServerSerial(fingerprint: string): string {
  const clean = String(fingerprint || '').trim().toLowerCase();
  const digest = crypto
    .createHash('sha256')
    .update(`${SERIAL_SALT}:${clean}`)
    .digest('hex')
    .toUpperCase();
  return `YQSRV-${digest.slice(0, 4)}-${digest.slice(4, 8)}`;
}

function readWindowsMachineGuid(): string | null {
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    );
    const m = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{16,})/i.exec(out);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

function readLinuxMachineId(): string | null {
  for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      if (fs.existsSync(p)) {
        const val = fs.readFileSync(p, 'utf8').trim();
        if (val.length >= 16) return val;
      }
    } catch {
      // try next
    }
  }
  return null;
}

function readMacHardwareUuid(): string | null {
  try {
    const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

function readExistingPersistedSeed(dataDir: string): string | null {
  const seedFile = path.join(dataDir, '.machine_seed');
  try {
    if (fs.existsSync(seedFile)) {
      const existing = fs.readFileSync(seedFile, 'utf8').trim();
      if (existing.length >= 16) return `seed:${existing}`;
    }
  } catch {
    // ignore
  }
  return null;
}

function readOrCreatePersistedSeed(dataDir: string): string | null {
  const existing = readExistingPersistedSeed(dataDir);
  if (existing) return existing;
  const seedFile = path.join(dataDir, '.machine_seed');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(seedFile, generated, { encoding: 'utf8', mode: 0o600 });
    return `seed:${generated}`;
  } catch {
    return null;
  }
}

export function isRunningInContainer(): boolean {
  return (
    fs.existsSync('/.dockerenv') ||
    fs.existsSync('/run/.containerenv') ||
    Boolean(process.env.KUBERNETES_SERVICE_HOST)
  );
}

export function getFallbackHardwareFingerprint(
  dataDir: string,
  inContainer: boolean = isRunningInContainer(),
): string {
  // P2-15：只要持久化卷中已有 .machine_seed，一律优先复用，杜绝跨容器运行时（Docker/Podman/K8s）重建漂移
  const existingSeed = readExistingPersistedSeed(dataDir);
  if (existingSeed) return existingSeed;

  // P2-5 / P2-15：Docker / Podman / Kubernetes 容器环境优先持久化 .machine_seed
  if (inContainer) {
    const persistedSeed = readOrCreatePersistedSeed(dataDir);
    if (persistedSeed) return persistedSeed;
  }

  const ifaces = os.networkInterfaces();
  const macs: string[] = [];
  for (const list of Object.values(ifaces)) {
    for (const item of list ?? []) {
      if (!item.internal && item.mac && item.mac !== '00:00:00:00:00:00') {
        macs.push(item.mac.toUpperCase());
      }
    }
  }
  if (macs.length > 0) {
    macs.sort();
    return `mac:${macs[0]}:${os.hostname()}`;
  }
  // 极端无硬件标识环境下，在数据目录持久化生成一次随机种子，避免重启变号
  const persistedSeed = readOrCreatePersistedSeed(dataDir);
  if (persistedSeed) return persistedSeed;
  return `host:${os.hostname()}:${os.platform()}:${os.arch()}`;
}

export function getMachineServerSerial(dataDir: string, productionMode = false): string {
  if (!productionMode) {
    const override = process.env.YQ_SERVER_SERIAL?.trim();
    if (override) return override;
  }

  // 容器环境（Docker / Podman / K8s）优先依赖挂载持久化卷的 .machine_seed，避免临时 /etc/machine-id 漂移
  if (isRunningInContainer()) {
    return deriveServerSerial(getFallbackHardwareFingerprint(dataDir, true));
  }

  const existingSeed = readExistingPersistedSeed(dataDir);
  if (existingSeed) {
    return deriveServerSerial(existingSeed);
  }

  let hwId: string | null = null;
  if (process.platform === 'win32') {
    hwId = readWindowsMachineGuid();
  } else if (process.platform === 'darwin') {
    hwId = readMacHardwareUuid();
  } else {
    hwId = readLinuxMachineId();
  }

  const fingerprint = hwId ? `${process.platform}:${hwId}` : getFallbackHardwareFingerprint(dataDir);
  return deriveServerSerial(fingerprint);
}

/** 生成出厂一次性初始管理员密码（高熵、易手工录入，剔除易混淆字符 0/O/1/I） */
export function generateOneTimeSetupPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `YQ-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}
