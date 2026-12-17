import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalJson,
  compareSemver,
  SignedCoursePackSchema,
  SignedLicenseFileSchema,
  SignedUpdatePackSchema,
  type CoursePackManifest,
  type ErrorCode,
  type LicensePayload,
  type SignedCoursePack,
  type SignedLicenseFile,
  type SignedUpdatePack,
  type UpdatePackPayload,
} from '@yq-edu/shared';

export interface KeyPairPem {
  publicKeyPem: string;
  privateKeyPem: string | null;
}

export function ensureVendorKeyPair(privateKeyDir: string, publicKeyPath: string): KeyPairPem {
  fs.mkdirSync(path.dirname(publicKeyPath), { recursive: true });
  const privPath = path.join(privateKeyDir, 'vendor_ed25519_private.pem');

  if (fs.existsSync(publicKeyPath)) {
    // 生产部署仅保留公钥（SV-16）：切勿覆盖真实厂商公钥！
    return {
      publicKeyPem: fs.readFileSync(publicKeyPath, 'utf8'),
      privateKeyPem: fs.existsSync(privPath) ? fs.readFileSync(privPath, 'utf8') : null,
    };
  }

  fs.mkdirSync(privateKeyDir, { recursive: true });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  fs.writeFileSync(privPath, privateKeyPem, { mode: 0o600 });
  fs.writeFileSync(publicKeyPath, publicKeyPem, { mode: 0o644 });
  return { publicKeyPem, privateKeyPem };
}

export function signCanonical(data: unknown, privateKeyPem: string): string {
  const bytes = Buffer.from(canonicalJson(data), 'utf8');
  return crypto.sign(null, bytes, privateKeyPem).toString('base64');
}

export function verifyCanonical(data: unknown, signatureB64: string, publicKeyPem: string): boolean {
  try {
    const bytes = Buffer.from(canonicalJson(data), 'utf8');
    const sig = Buffer.from(signatureB64, 'base64');
    return crypto.verify(null, bytes, publicKeyPem, sig);
  } catch {
    return false;
  }
}

export function signLicensePayload(payload: LicensePayload, privateKeyPem: string): SignedLicenseFile {
  return {
    format: 'yq-license-v1',
    payload,
    signature: signCanonical(payload, privateKeyPem),
  };
}

export function signCoursePack(
  manifest: CoursePackManifest,
  privateKeyPem: string,
  units?: SignedCoursePack['units'],
): SignedCoursePack {
  const body = units ? { manifest, units } : { manifest };
  return {
    format: 'yq-course-pack-v1',
    manifest,
    ...(units ? { units } : {}),
    signature: signCanonical(body, privateKeyPem),
  };
}

export function signUpdatePack(payload: UpdatePackPayload, privateKeyPem: string): SignedUpdatePack {
  return {
    format: 'yq-update-pack-v1',
    payload,
    signature: signCanonical(payload, privateKeyPem),
  };
}

/**
 * SV-05：授权文件签名与服务器序列号校验
 */
export function verifySignedLicenseFile(
  raw: unknown,
  expectedSerial: string,
  publicKeyPem: string,
): { ok: true; license: SignedLicenseFile } | { ok: false; code: ErrorCode; reason: string } {
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const parsed = SignedLicenseFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'E401', reason: '授权文件格式不正确' };
  }
  const file = parsed.data;
  const rawPayload = rawObj?.payload ?? file.payload;
  if (
    !verifyCanonical(rawPayload, file.signature, publicKeyPem) &&
    !verifyCanonical(file.payload, file.signature, publicKeyPem)
  ) {
    return { ok: false, code: 'E401', reason: '授权签名校验未通过，文件可能已损坏或被修改' };
  }
  if (file.payload.server_serial !== expectedSerial) {
    return {
      ok: false,
      code: 'E401',
      reason: `服务器序列号不符（文件绑定 ${file.payload.server_serial}，本机为 ${expectedSerial}）`,
    };
  }
  return { ok: true, license: file };
}

/**
 * SV-08 / CL-02：课程包签名与运行环境版本校验
 */
export function verifySignedCoursePackFile(
  raw: unknown,
  currentRuntimeVersion: string,
  publicKeyPem: string,
): { ok: true; pack: SignedCoursePack } | { ok: false; code: ErrorCode; reason: string } {
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const parsed = SignedCoursePackSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'E401', reason: '课程包格式不正确' };
  }
  const file = parsed.data;
  // 先对原始未注入 Zod default 的对象验签，再校验结构
  const rawBody =
    rawObj && rawObj.units !== undefined
      ? { manifest: rawObj.manifest, units: rawObj.units }
      : { manifest: rawObj?.manifest };
  const parsedBody = file.units ? { manifest: file.manifest, units: file.units } : { manifest: file.manifest };
  if (
    !verifyCanonical(rawBody, file.signature, publicKeyPem) &&
    !verifyCanonical(parsedBody, file.signature, publicKeyPem)
  ) {
    return { ok: false, code: 'E401', reason: '课程包签名校验失败' };
  }
  if (compareSemver(currentRuntimeVersion, file.manifest.min_runtime_version) < 0) {
    return {
      ok: false,
      code: 'E302',
      reason: `需要运行环境 ${file.manifest.min_runtime_version} 及以上（当前 ${currentRuntimeVersion}）`,
    };
  }
  return { ok: true, pack: file };
}

/**
 * SV-07 / SV-08 / CL-06：更新包签名、兼容版本与年度服务期校验
 */
export function verifySignedUpdatePackFile(
  raw: unknown,
  currentServerVersion: string,
  license: LicensePayload | null,
  publicKeyPem: string,
): { ok: true; update: SignedUpdatePack } | { ok: false; code: ErrorCode; reason: string } {
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const parsed = SignedUpdatePackSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'E401', reason: '更新包格式不正确' };
  }
  const file = parsed.data;
  const rawPayload = rawObj?.payload ?? file.payload;
  if (
    !verifyCanonical(rawPayload, file.signature, publicKeyPem) &&
    !verifyCanonical(file.payload, file.signature, publicKeyPem)
  ) {
    return { ok: false, code: 'E401', reason: '更新包签名校验失败' };
  }
  if (compareSemver(currentServerVersion, file.payload.min_server_version) < 0) {
    return {
      ok: false,
      code: 'E302',
      reason: `需要服务端版本 ${file.payload.min_server_version} 及以上（当前 ${currentServerVersion}）`,
    };
  }
  if (!license) {
    return { ok: false, code: 'E109', reason: '请先导入有效授权文件' };
  }
  // 只能导入年度服务期内发布的更新包
  if (file.payload.published_at > license.service_end_date) {
    return {
      ok: false,
      code: 'E403',
      reason: `更新包发布日期（${file.payload.published_at}）晚于年度服务截止日（${license.service_end_date}）`,
    };
  }
  return { ok: true, update: file };
}

/**
 * NF-08：教师与管理员密码加盐慢哈希（scrypt）
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || N <= 0 || r <= 0 || p <= 0) {
    return false;
  }
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N, r, p });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * SV-09 / NF-08：AES-256-GCM 数据与备份加密
 */
export function generateMasterKeyHex(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function encryptBuffer(plain: Buffer, keyHex: string): Buffer {
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Magic "YQBK"(4) + iv(12) + tag(16) + ciphertext
  return Buffer.concat([Buffer.from('YQBK', 'ascii'), iv, tag, enc]);
}

export function decryptBuffer(blob: Buffer, keyHex: string): Buffer {
  if (blob.length < 32 || blob.subarray(0, 4).toString('ascii') !== 'YQBK') {
    throw new Error('无效的加密数据格式');
  }
  const key = Buffer.from(keyHex, 'hex');
  const iv = blob.subarray(4, 16);
  const tag = blob.subarray(16, 32);
  const ciphertext = blob.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptString(text: string, keyHex: string): string {
  return encryptBuffer(Buffer.from(text, 'utf8'), keyHex).toString('base64');
}

export function decryptString(b64: string, keyHex: string): string {
  return decryptBuffer(Buffer.from(b64, 'base64'), keyHex).toString('utf8');
}

/**
 * HMAC-SHA256 签名会话令牌
 */
export interface AuthTokenPayload {
  uid: string;
  username: string;
  role: 'teacher' | 'admin';
  displayName: string;
  exp: number;
}

export function createAuthToken(payload: Omit<AuthTokenPayload, 'exp'>, secretHex: string, ttlSec = 43200): string {
  const full: AuthTokenPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', Buffer.from(secretHex, 'hex')).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAuthToken(token: string, secretHex: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', Buffer.from(secretHex, 'hex')).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}
