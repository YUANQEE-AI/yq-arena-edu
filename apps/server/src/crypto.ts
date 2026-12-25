import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalJson,
  compareSemver,
  LicensePayloadSchema,
  normalizeLocale,
  SignedCoursePackSchema,
  SignedLicenseFileSchema,
  SignedUpdatePackSchema,
  SignedVoucherFileSchema,
  type CoursePackManifest,
  type ErrorCode,
  type LicensePayload,
  type LicenseType,
  type Locale,
  type SignedCoursePack,
  type SignedLicenseFile,
  type SignedUpdatePack,
  type SignedVoucherFile,
  type UpdatePackPayload,
  type VoucherPayload,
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

export function signLicensePayload(
  payload: Partial<LicensePayload> & Pick<LicensePayload, 'license_id' | 'school_name' | 'venue_name' | 'server_serial' | 'tier' | 'tier_label' | 'modes' | 'student_seats' | 'teacher_accounts' | 'packs' | 'service_start_date' | 'service_end_date' | 'issued_at'>,
  privateKeyPem: string,
  format: 'yq-license-v1' | 'yq-license-v2' = 'yq-license-v2',
): SignedLicenseFile {
  const normalized = LicensePayloadSchema.parse(payload);
  return {
    format,
    payload: normalized,
    signature: signCanonical(normalized, privateKeyPem),
  };
}

export function signVoucherPayload(payload: VoucherPayload, privateKeyPem: string): SignedVoucherFile {
  return {
    format: 'yq-voucher-v1',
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

function verifyWithAnyKey(
  rawPayload: unknown,
  parsedPayload: unknown,
  signatureB64: string,
  publicKeys: string | string[],
): boolean {
  const keys = Array.isArray(publicKeys) ? publicKeys : [publicKeys];
  for (const key of keys) {
    if (!key || !key.includes('BEGIN PUBLIC KEY')) continue;
    if (
      verifyCanonical(rawPayload, signatureB64, key) ||
      verifyCanonical(parsedPayload, signatureB64, key)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 仅校验授权文件结构、Ed25519 签名与区域码（不限制 server_serial，供跨机备份恢复预检区分换机与篡改）
 */
export function verifySignedLicenseSignatureAndRegion(
  raw: unknown,
  publicKeyPem: string | string[],
  expectedCountryCode?: string | null,
):
  | {
      ok: true;
      license: SignedLicenseFile;
      raw: { format: SignedLicenseFile['format']; payload: unknown; signature: string };
    }
  | { ok: false; code: ErrorCode; reason: string } {
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const parsed = SignedLicenseFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'E401', reason: '离线授权文件格式不正确' };
  }
  const file = parsed.data;
  const rawPayload = rawObj?.payload ?? file.payload;
  if (!verifyWithAnyKey(rawPayload, file.payload, file.signature, publicKeyPem)) {
    return { ok: false, code: 'E401', reason: '硬件绑定加密授权校验未通过，文件可能已损坏或被修改' };
  }
  if (
    expectedCountryCode &&
    file.payload.country_code &&
    file.payload.country_code.toUpperCase() !== expectedCountryCode.toUpperCase()
  ) {
    return {
      ok: false,
      code: 'E409',
      reason: `离线授权文件绑定区域为 ${file.payload.country_code}，与本机区域 ${expectedCountryCode} 不符`,
    };
  }
  return {
    ok: true,
    license: file,
    raw: {
      format: file.format,
      payload: rawPayload,
      signature: file.signature,
    },
  };
}

/**
 * SV-05：授权文件签名与服务器序列号校验（兼容厂商公钥与官网总部已固定公钥）
 */
export function verifySignedLicenseFile(
  raw: unknown,
  expectedSerial: string,
  publicKeyPem: string | string[],
  expectedCountryCode?: string | null,
):
  | {
      ok: true;
      license: SignedLicenseFile;
      raw: { format: SignedLicenseFile['format']; payload: unknown; signature: string };
    }
  | { ok: false; code: ErrorCode; reason: string } {
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const parsed = SignedLicenseFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'E401', reason: '离线授权文件格式不正确' };
  }
  const file = parsed.data;
  const rawPayload = rawObj?.payload ?? file.payload;
  if (!verifyWithAnyKey(rawPayload, file.payload, file.signature, publicKeyPem)) {
    return { ok: false, code: 'E401', reason: '硬件绑定加密授权校验未通过，文件可能已损坏或被修改' };
  }
  if (file.payload.server_serial !== expectedSerial) {
    return {
      ok: false,
      code: 'E401',
      reason: `服务器序列号不符（文件绑定 ${file.payload.server_serial}，本机为 ${expectedSerial}）`,
    };
  }
  if (
    expectedCountryCode &&
    file.payload.country_code &&
    file.payload.country_code.toUpperCase() !== expectedCountryCode.toUpperCase()
  ) {
    return {
      ok: false,
      code: 'E409',
      reason: `离线授权文件绑定区域为 ${file.payload.country_code}，与本机区域 ${expectedCountryCode} 不符`,
    };
  }
  return {
    ok: true,
    license: file,
    raw: {
      format: file.format,
      payload: rawPayload,
      signature: file.signature,
    },
  };
}

/**
 * PRD V2.0 3.2：防重放离线点卡充值包验签与硬件序列号绑定校验
 */
export function verifySignedVoucherFile(
  raw: unknown,
  expectedSerial: string,
  publicKeyPem: string | string[],
):
  | {
      ok: true;
      voucher: SignedVoucherFile;
      raw: { format: SignedVoucherFile['format']; payload: unknown; signature: string };
    }
  | { ok: false; code: ErrorCode; reason: string } {
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const parsed = SignedVoucherFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'E407', reason: '离线点卡充值包格式不正确' };
  }
  const file = parsed.data;
  const rawPayload = rawObj?.payload ?? file.payload;
  if (!verifyWithAnyKey(rawPayload, file.payload, file.signature, publicKeyPem)) {
    return { ok: false, code: 'E407', reason: '离线点卡签名校验未通过，文件可能已损坏或被修改' };
  }
  if (file.payload.server_serial !== expectedSerial) {
    return {
      ok: false,
      code: 'E407',
      reason: `点卡绑定的服务器序列号（${file.payload.server_serial}）与本机（${expectedSerial}）不符`,
    };
  }
  return {
    ok: true,
    voucher: file,
    raw: {
      format: file.format,
      payload: rawPayload,
      signature: file.signature,
    },
  };
}

export interface LicenseEvaluation {
  license_type: LicenseType;
  sku: string;
  expire_at: string | null;
  expired: boolean;
  days_until_expiry: number | null;
  reminder_threshold_days: number | null;
  expiring_soon: boolean;
  can_start_session: boolean;
  read_only_archive: boolean;
  watermark_text: string | null;
  meter_enabled: boolean;
  country_code: string;
  locale: Locale;
  service_expired: boolean;
}

/**
 * PRD V2.0 3.1：四大授权模式实时状态与到期控盘评估
 * - perpetual：永久有效；service_end_date 到期仅禁导入新更新包，上课不受影响
 * - subscription：到期当日 24:00 自动锁新开课/下发任务，永久保留历史档案只读导出；前 30 天提醒
 * - metered：开启离线点数池与双口径扣点核销
 * - demo：90 天到期自动锁机（前 15 天提醒）+ 强制代理商水印 + 学生端演示快切
 */
export function evaluateLicenseStatus(
  license: LicensePayload | null,
  now: Date = new Date(),
): LicenseEvaluation {
  if (!license) {
    return {
      license_type: 'perpetual',
      sku: 'UNLICENSED',
      expire_at: null,
      expired: false,
      days_until_expiry: null,
      reminder_threshold_days: null,
      expiring_soon: false,
      can_start_session: false,
      read_only_archive: true,
      watermark_text: null,
      meter_enabled: false,
      country_code: 'CN',
      locale: 'zh-CN',
      service_expired: false,
    };
  }

  const licenseType: LicenseType = license.license_type ?? 'perpetual';
  const defaultSku =
    licenseType === 'subscription'
      ? 'EDU-S1'
      : licenseType === 'metered'
        ? 'EDU-Y1'
        : licenseType === 'demo'
          ? 'DEMO-KIT'
          : 'EDU-H1';
  const todayStr = now.toISOString().slice(0, 10);
  const serviceEnd = license.service_until || license.service_end_date;
  const serviceExpired = todayStr > serviceEnd;

  const enforcesExpiry = licenseType === 'subscription' || licenseType === 'demo';
  const rawExpire = license.expire_at ?? (enforcesExpiry ? serviceEnd : null);
  const expireDateOnly = rawExpire ? rawExpire.slice(0, 10) : null;

  let expired = false;
  let daysUntilExpiry: number | null = null;
  if (enforcesExpiry && expireDateOnly) {
    // 到期当日 24:00（即次日 00:00）自动锁机
    const endOfDayMs = Date.parse(`${expireDateOnly}T23:59:59.999Z`);
    const diffMs = endOfDayMs - now.getTime();
    expired = diffMs < 0;
    daysUntilExpiry = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  }

  const reminderThreshold = licenseType === 'demo' ? 15 : licenseType === 'subscription' ? 30 : null;
  const expiringSoon = Boolean(
    !expired && daysUntilExpiry !== null && reminderThreshold !== null && daysUntilExpiry <= reminderThreshold,
  );

  const watermarkText =
    licenseType === 'demo'
      ? (license.watermark_text?.trim() || `演示专用 · ${license.school_name} 授权演示`)
      : null;

  return {
    license_type: licenseType,
    sku: license.sku || defaultSku,
    expire_at: expireDateOnly,
    expired,
    days_until_expiry: daysUntilExpiry,
    reminder_threshold_days: reminderThreshold,
    expiring_soon: expiringSoon,
    can_start_session: !expired,
    read_only_archive: expired,
    watermark_text: watermarkText,
    meter_enabled: Boolean(licenseType === 'metered' || license.meter_enabled),
    country_code: license.country_code || 'CN',
    locale: normalizeLocale(license.locale),
    service_expired: serviceExpired,
  };
}

export function hashVoucherId(voucherId: string): string {
  return crypto.createHash('sha256').update(voucherId.trim()).digest('hex');
}

export function computeMeterLedgerHash(
  prevHash: string,
  entry: Record<string, unknown>,
  secretHex: string,
): string {
  return crypto
    .createHmac('sha256', Buffer.from(secretHex, 'hex'))
    .update(`${prevHash}|${canonicalJson(entry)}`)
    .digest('hex');
}

export function signMeterGuardState(state: Record<string, unknown>, secretHex: string): string {
  return crypto
    .createHmac('sha256', Buffer.from(secretHex, 'hex'))
    .update(canonicalJson(state))
    .digest('hex');
}

/**
 * SV-08 / CL-02：课程包签名与运行环境版本校验
 */
export function verifySignedCoursePackFile(
  raw: unknown,
  currentRuntimeVersion: string,
  publicKeyPem: string | string[],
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
  if (!verifyWithAnyKey(rawBody, parsedBody, file.signature, publicKeyPem)) {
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
  if (parts.length === 4 && parts[0] === 'pbkdf2') {
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations <= 0 || iterations > 1_000_000) return false;
    try {
      const salt = Buffer.from(parts[2], 'base64');
      const expected = Buffer.from(parts[3], 'base64');
      if (salt.length === 0 || expected.length === 0) return false;
      const derived = crypto.pbkdf2Sync(password, salt, iterations, expected.length, 'sha256');
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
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

export interface SyncedTeacherItem {
  uid: string;
  username: string;
  display_name: string;
  password_hash: string;
  active: boolean;
  updated_at?: string;
}

export function verifySignedTeacherRoster(
  raw: unknown,
  expectedSerial: string,
  publicKeys: string | string[],
): { ok: true; teachers: SyncedTeacherItem[] } | { ok: false; code: 'E401'; reason: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, code: 'E401', reason: '教师同步清单格式无效' };
  }
  const obj = raw as { format?: unknown; payload?: Record<string, unknown>; signature?: unknown };
  if (obj.format !== 'yq-teacher-roster-v1' || !obj.payload || typeof obj.payload !== 'object' || typeof obj.signature !== 'string') {
    return { ok: false, code: 'E401', reason: '教师同步清单缺少必要字段' };
  }
  const keys = Array.isArray(publicKeys) ? publicKeys : [publicKeys];
  const validSig = keys.some((k) => k && k.includes('BEGIN PUBLIC KEY') && verifyCanonical(obj.payload, obj.signature as string, k));
  if (!validSig) {
    return { ok: false, code: 'E401', reason: '教师同步清单数字签名校验失败' };
  }
  const targetSerial = String(obj.payload.server_serial ?? '').trim().toUpperCase();
  if (!targetSerial || targetSerial !== expectedSerial.trim().toUpperCase()) {
    return { ok: false, code: 'E401', reason: `教师同步清单序列号不匹配（期望 ${expectedSerial}，实际 ${targetSerial}）` };
  }
  const list = Array.isArray(obj.payload.teachers) ? (obj.payload.teachers as SyncedTeacherItem[]) : [];
  return { ok: true, teachers: list };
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
  tv?: number;
  exp: number;
}

export function createAuthToken(payload: Omit<AuthTokenPayload, 'exp'>, secretHex: string, ttlSec = 43200): string {
  const full: AuthTokenPayload = {
    ...payload,
    tv: payload.tv ?? 1,
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  };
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
