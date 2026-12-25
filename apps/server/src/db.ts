import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_STUDENT_SEATS,
  MAX_STUDENT_SEATS,
  normalizeLocale,
  type LicensePayload,
  type Locale,
  type MeterBillingMode,
  type RunRecord,
  type SeatDashboardItem,
  type SignedLicenseFile,
  type SignedVoucherFile,
  type WorkRecord,
} from '@yq-edu/shared';
import {
  decryptString,
  encryptString,
  ensureVendorKeyPair,
  evaluateLicenseStatus,
  signLicensePayload,
  verifySignedLicenseFile,
  type LicenseEvaluation,
} from './crypto.js';
import { getMachineServerSerial } from './machine-id.js';
import { EMBEDDED_VENDOR_PUBLIC_KEY_PEM } from './vendor-public-key.js';
import { initArenaSchema } from './db/schema.js';
import { createEncryptedBackup as createBackupImpl, restoreFromEncryptedBackup as restoreBackupImpl } from './db/backup.js';
import { bootstrapArenaDatabase, ensureSamplePackages as ensureSamplesImpl } from './db/seed.js';
import {
  buildDashboard as buildDashboardImpl,
  buildStudentPortfolio as buildPortfolioImpl,
  computeAnonymizedMetrics as computeMetricsImpl,
  deleteStudentCompletely as deleteStudentImpl,
  getSeatQuiz as getSeatQuizImpl,
  getSeatRuns as getSeatRunsImpl,
  getSeatWork as getSeatWorkImpl,
  upsertSeatQuiz as upsertSeatQuizImpl,
} from './db/classroom.js';
import {
  checkAndTouchMonotonicClock as checkClockImpl,
  deductStudyTourSeat as deductTourImpl,
  getAllMeterLedgerEntries as getAllMeterLedgerImpl,
  getMeterState as getMeterStateImpl,
  importVerifiedVoucher as importVoucherImpl,
  recordAfterSchoolLessons as record430Impl,
  refundStudyTourGraceSeat as refundTourImpl,
} from './db/metering.js';

export const DEFAULT_SERVER_SERIAL = 'YQSRV-24A7-0091';
export const DEMO_SCHOOL_OPTIONS = ['香洲区暨大未来小学', '金钟小学'] as const;
export const DEFAULT_DEMO_SCHOOL = DEMO_SCHOOL_OPTIONS[0];
const LEGACY_DEMO_SCHOOL = '香洲实验小学';

export interface ServerConfigRow {
  server_serial: string;
  school_name: string;
  venue_name: string;
  network_address: string;
  setup_completed: boolean;
  server_version: string;
  runtime_version: string;
  client_version: string;
  curriculum_version_label: string;
  master_key_hex: string;
  token_secret_hex: string;
  remote_support_enabled: boolean;
  remote_support_expires_at: string | null;
  remote_support_purpose: string | null;
  initial_admin_otp: string | null;
  last_backup_at: string | null;
  last_backup_status: string | null;
  lab_seat_claim_mode: boolean;
  last_monotonic_ts: string | null;
  meter_security_locked: boolean;
  meter_security_reason: string | null;
  default_locale: Locale;
}

export interface ArenaDatabaseOptions {
  freshInstall?: boolean;
  /** 正式商业发行模式：仅使用厂商内嵌验签公钥、绑定硬件设备序列号、生成随机一次性初始化密码、不生成任何测试私钥或测试体验包 */
  productionMode?: boolean;
  vendorPublicKeyPem?: string;
  serverSerial?: string;
  /** 独立备份盘目录（如 Ubuntu 双盘一体机 /data/backup） */
  backupDir?: string;
}

export class ArenaDatabase {
  public db: DatabaseSync;
  public readonly dataDir: string;
  public readonly dbPath: string;
  public readonly backupDir: string;
  public readonly sampleDir: string;
  public readonly vendorKeyDir: string;
  public readonly publicKeyPath: string;
  public readonly firstRunPasswordFile: string;
  public readonly meterGuardPath: string;
  public readonly productionMode: boolean;
  public readonly publicKeyPem: string;
  private readonly vendorPrivateKeyPem: string | null;
  private lastRejectedLicenseKey: string | null = null;

  constructor(dataDir: string, options?: ArenaDatabaseOptions) {
    this.dataDir = dataDir;
    this.productionMode = Boolean(options?.productionMode);
    this.dbPath = path.join(dataDir, 'arena_edu.sqlite');
    this.backupDir = options?.backupDir ? path.resolve(options.backupDir) : path.join(dataDir, 'backups');
    this.sampleDir = path.join(dataDir, 'sample-packages');
    this.vendorKeyDir = path.join(dataDir, 'vendor-private');
    this.publicKeyPath = path.join(dataDir, 'yq_vendor_public.pem');
    this.firstRunPasswordFile = path.join(dataDir, 'FIRST_RUN_SETUP_PASSWORD.txt');
    this.meterGuardPath = path.join(dataDir, '.meter_guard.json');

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(this.backupDir, { recursive: true });

    if (this.productionMode) {
      // 正式商业版严禁在客户机器生成或持有厂商私钥，且仅认编译内嵌厂商根公钥（SV-16）
      this.publicKeyPem = options?.vendorPublicKeyPem ?? EMBEDDED_VENDOR_PUBLIC_KEY_PEM;
      this.vendorPrivateKeyPem = null;
    } else {
      fs.mkdirSync(this.sampleDir, { recursive: true });
      const kp = ensureVendorKeyPair(this.vendorKeyDir, this.publicKeyPath);
      this.publicKeyPem = options?.vendorPublicKeyPem ?? kp.publicKeyPem;
      this.vendorPrivateKeyPem = kp.privateKeyPem;
    }

    const isNew = !fs.existsSync(this.dbPath);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
      PRAGMA mmap_size = 67108864;
    `);
    this.initSchema();

    const cfgCount = (this.db.prepare('SELECT COUNT(*) as c FROM server_config').get() as { c: number }).c;
    if (isNew || cfgCount === 0) {
      const serial = this.productionMode
        ? (options?.serverSerial ?? getMachineServerSerial(dataDir, true))
        : (options?.serverSerial ?? DEFAULT_SERVER_SERIAL);
      this.bootstrap(this.productionMode ? true : Boolean(options?.freshInstall), serial);
    } else if (!this.productionMode && this.getConfig().school_name === LEGACY_DEMO_SCHOOL) {
      // 平滑迁移旧测试库默认校名至新测试列表首项
      this.switchDemoSchool(DEFAULT_DEMO_SCHOOL, false);
    }
    if (!this.productionMode) {
      this.ensureSamplePackages();
    }

    // P1-11 / P1-7: 启动时对计次 / 年租 / 演示授权，或已存在哨兵文件 .meter_guard.json 时统一执行单调时钟与防篡改校验
    const startupEval = this.evaluateCurrentLicense();
    if (
      startupEval.meter_enabled ||
      startupEval.license_type === 'subscription' ||
      startupEval.license_type === 'demo' ||
      fs.existsSync(this.meterGuardPath)
    ) {
      this.checkAndTouchMonotonicClock();
    }
  }

  public clearFirstRunPasswordFile(): void {
    try {
      if (fs.existsSync(this.firstRunPasswordFile)) {
        fs.unlinkSync(this.firstRunPasswordFile);
      }
    } catch {
      // ignore cleanup error
    }
  }

  /**
   * 测试模式切换当前学校名称（严格由上层按 DEMO_SCHOOL_OPTIONS 白名单校验）
   * 同步更新 server_config，若存在开发私钥则重签当前测试授权与示例包，确保 Ed25519 签名保持有效。
   */
  public switchDemoSchool(schoolName: string, recordAudit = true): ServerConfigRow {
    const clean = schoolName.trim();
    const prev = this.getConfig().school_name;
    this.db.prepare('UPDATE server_config SET school_name = ? WHERE id = 1').run(clean);

    const licRow = this.db
      .prepare('SELECT id, signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1')
      .get() as { id: number; signed_json: string } | undefined;
    if (licRow && this.vendorPrivateKeyPem) {
      try {
        const parsed = JSON.parse(licRow.signed_json) as SignedLicenseFile;
        const updatedPayload: LicensePayload = {
          ...parsed.payload,
          school_name: clean,
        };
        const resigned = signLicensePayload(updatedPayload, this.vendorPrivateKeyPem);
        this.db.prepare('UPDATE licenses SET signed_json = ? WHERE id = ?').run(JSON.stringify(resigned), licRow.id);
      } catch {
        // 若历史授权 JSON 异常则保留原记录，仅更新 server_config
      }
    }

    if (recordAudit && prev !== clean) {
      this.logAudit('demo_switch', 'admin', 'switch_demo_school', `切换测试学校：${prev} -> ${clean}`);
    }
    this.ensureSamplePackages();
    return this.getConfig();
  }
  public getConfig(): ServerConfigRow {
    const r = this.db.prepare('SELECT * FROM server_config WHERE id = 1').get() as Record<string, unknown>;
    return {
      server_serial: String(r.server_serial),
      school_name: String(r.school_name),
      venue_name: String(r.venue_name),
      network_address: String(r.network_address),
      setup_completed: Boolean(r.setup_completed),
      server_version: String(r.server_version),
      runtime_version: String(r.runtime_version),
      client_version: String(r.client_version),
      curriculum_version_label: String(r.curriculum_version_label),
      master_key_hex: String(r.master_key_hex),
      token_secret_hex: String(r.token_secret_hex),
      remote_support_enabled: Boolean(r.remote_support_enabled),
      remote_support_expires_at: r.remote_support_expires_at ? String(r.remote_support_expires_at) : null,
      remote_support_purpose: r.remote_support_purpose ? String(r.remote_support_purpose) : null,
      initial_admin_otp: r.initial_admin_otp ? String(r.initial_admin_otp) : null,
      last_backup_at: r.last_backup_at ? String(r.last_backup_at) : null,
      last_backup_status: r.last_backup_status ? String(r.last_backup_status) : null,
      lab_seat_claim_mode: Boolean(r.lab_seat_claim_mode),
      last_monotonic_ts: r.last_monotonic_ts ? String(r.last_monotonic_ts) : null,
      meter_security_locked: Boolean(r.meter_security_locked),
      meter_security_reason: r.meter_security_reason ? String(r.meter_security_reason) : null,
      default_locale: normalizeLocale(r.default_locale ? String(r.default_locale) : undefined),
    };
  }

  public getSeatCapacity(): number {
    const lic = this.getCurrentLicense();
    const raw = lic?.payload.student_seats ?? DEFAULT_STUDENT_SEATS;
    return Math.min(MAX_STUDENT_SEATS, Math.max(1, raw));
  }

  public evaluateCurrentLicense(now?: Date): LicenseEvaluation {
    const lic = this.getCurrentLicense();
    return evaluateLicenseStatus(lic?.payload ?? null, now);
  }

  public getCurrentLicense(): SignedLicenseFile | null {
    const row = this.db
      .prepare('SELECT id, signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1')
      .get() as { id: number; signed_json: string } | undefined;
    if (!row) return null;

    const rejectOnce = (reason: string): null => {
      const key = `${row.id}:${reason}`;
      if (this.lastRejectedLicenseKey !== key) {
        this.lastRejectedLicenseKey = key;
        try {
          this.logAudit('system', 'admin', 'license_integrity_rejected', `拒绝加载校验失败的当前授权（行 #${row.id}）：${reason}`);
        } catch {
          // ignore transient audit error
        }
      }
      return null;
    };

    let parsed: unknown;
    try {
      parsed = JSON.parse(row.signed_json);
    } catch {
      return rejectOnce('授权 JSON 损坏');
    }

    const rawObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    if (rawObj?.signature === 'DEMO_LOCAL_SEED') {
      if (this.productionMode) {
        return rejectOnce('生产模式禁止加载未签名的演示种子授权（DEMO_LOCAL_SEED）');
      }
      return parsed as SignedLicenseFile;
    }

    const cfgRow = this.db.prepare('SELECT server_serial FROM server_config WHERE id = 1').get() as
      | { server_serial: string }
      | undefined;
    const expectedSerial = cfgRow?.server_serial ? String(cfgRow.server_serial) : '';
    const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();
    const verified = verifySignedLicenseFile(parsed, expectedSerial, this.getTrustedPublicKeys(), expectedRegion);
    if (!verified.ok) {
      return rejectOnce(`${verified.code}: ${verified.reason}`);
    }
    this.lastRejectedLicenseKey = null;
    return verified.license;
  }

  public getPinnedHqPublicKeyPem(): string | null {
    const row = this.db
      .prepare('SELECT hq_public_key_pem FROM server_config WHERE id = 1')
      .get() as { hq_public_key_pem?: string | null } | undefined;
    const hqPub = row?.hq_public_key_pem ? String(row.hq_public_key_pem).trim() : '';
    return hqPub && hqPub.includes('BEGIN PUBLIC KEY') ? hqPub : null;
  }

  public getTrustedPublicKeys(): string[] {
    const keys = [this.publicKeyPem];
    const hqPub = this.getPinnedHqPublicKeyPem();
    if (hqPub && !keys.includes(hqPub)) {
      keys.push(hqPub);
    }
    return keys;
  }

  public getCloudConfig(): {
    hq_api_url: string;
    hq_sync_enabled: boolean;
    has_device_secret: boolean;
    device_secret_plain: string | null;
    device_secret_hint: string | null;
    has_hq_public_key: boolean;
    source: 'db' | 'env' | 'none';
  } {
    const r = this.db
      .prepare(
        'SELECT master_key_hex, hq_api_url, hq_sync_enabled, hq_device_secret_enc, hq_public_key_pem FROM server_config WHERE id = 1',
      )
      .get() as {
      master_key_hex: string;
      hq_api_url: string | null;
      hq_sync_enabled: number;
      hq_device_secret_enc: string | null;
      hq_public_key_pem: string | null;
    };
    const dbUrl = r.hq_api_url !== null && r.hq_api_url !== undefined ? String(r.hq_api_url).trim() : null;
    const envUrl = (process.env.YQ_HQ_API_URL ?? '').trim();
    const effectiveUrl = (dbUrl !== null ? dbUrl : envUrl).replace(/\/+$/, '');
    const source: 'db' | 'env' | 'none' = dbUrl !== null ? (dbUrl ? 'db' : 'none') : envUrl ? 'env' : 'none';

    let secretPlain: string | null = null;
    if (r.hq_device_secret_enc) {
      try {
        const dec = decryptString(String(r.hq_device_secret_enc), String(r.master_key_hex)).trim();
        if (dec) secretPlain = dec;
      } catch {
        secretPlain = null;
      }
    }
    if (!secretPlain && process.env.YQ_HQ_DEVICE_SECRET?.trim()) {
      secretPlain = process.env.YQ_HQ_DEVICE_SECRET.trim();
    }
    const hint = secretPlain
      ? secretPlain.length > 4
        ? `****${secretPlain.slice(-4)}`
        : '****'
      : null;

    return {
      hq_api_url: effectiveUrl,
      hq_sync_enabled: Boolean(r.hq_sync_enabled),
      has_device_secret: Boolean(secretPlain),
      device_secret_plain: secretPlain,
      device_secret_hint: hint,
      has_hq_public_key: Boolean(r.hq_public_key_pem && String(r.hq_public_key_pem).includes('BEGIN PUBLIC KEY')),
      source,
    };
  }

  public updateCloudConfig(patch: {
    hq_api_url?: string | null;
    hq_sync_enabled?: boolean;
    hq_device_secret?: string | null;
    clear_secret?: boolean;
    hq_public_key_pem?: string | null;
  }): void {
    const sets: string[] = [];
    const args: Array<string | number | null> = [];
    if (patch.hq_api_url !== undefined) {
      sets.push('hq_api_url = ?');
      args.push(patch.hq_api_url === null ? null : String(patch.hq_api_url).trim().replace(/\/+$/, ''));
    }
    if (patch.hq_sync_enabled !== undefined) {
      sets.push('hq_sync_enabled = ?');
      args.push(patch.hq_sync_enabled ? 1 : 0);
    }
    if (patch.clear_secret) {
      sets.push('hq_device_secret_enc = NULL');
    } else if (patch.hq_device_secret !== undefined && patch.hq_device_secret !== null) {
      const trimmed = patch.hq_device_secret.trim();
      if (trimmed) {
        const enc = encryptString(trimmed, this.getConfig().master_key_hex);
        sets.push('hq_device_secret_enc = ?');
        args.push(enc);
      }
    }
    if (patch.hq_public_key_pem !== undefined) {
      const pem = patch.hq_public_key_pem ? String(patch.hq_public_key_pem).trim() : null;
      if (!pem || pem.includes('BEGIN PUBLIC KEY')) {
        sets.push('hq_public_key_pem = ?');
        args.push(pem);
      }
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE server_config SET ${sets.join(', ')} WHERE id = 1`).run(...args);
  }

  public getPersistedCloudPolicy(): {
    registered: boolean;
    locked: boolean;
    lock_reason: string | null;
    announcement: string | null;
    synced_at: string | null;
    last_signed_policy_at: string | null;
    last_command_ack: {
      command_id: string;
      command_type: string;
      acked_at: string;
      message: string;
    } | null;
  } {
    const r = this.db
      .prepare(
        'SELECT cloud_registered, cloud_locked, cloud_lock_reason, cloud_announcement, cloud_synced_at, cloud_last_signed_policy_at, cloud_last_command_ack_json FROM server_config WHERE id = 1',
      )
      .get() as {
      cloud_registered: number;
      cloud_locked: number;
      cloud_lock_reason: string | null;
      cloud_announcement: string | null;
      cloud_synced_at: string | null;
      cloud_last_signed_policy_at: string | null;
      cloud_last_command_ack_json: string | null;
    };
    let lastAck: {
      command_id: string;
      command_type: string;
      acked_at: string;
      message: string;
    } | null = null;
    if (r.cloud_last_command_ack_json) {
      try {
        lastAck = JSON.parse(String(r.cloud_last_command_ack_json));
      } catch {
        lastAck = null;
      }
    }
    return {
      registered: Boolean(r.cloud_registered),
      locked: Boolean(r.cloud_locked),
      lock_reason: r.cloud_lock_reason ? String(r.cloud_lock_reason) : null,
      announcement: r.cloud_announcement ? String(r.cloud_announcement) : null,
      synced_at: r.cloud_synced_at ? String(r.cloud_synced_at) : null,
      last_signed_policy_at: r.cloud_last_signed_policy_at ? String(r.cloud_last_signed_policy_at) : null,
      last_command_ack: lastAck,
    };
  }

  public savePersistedCloudPolicy(policy: {
    registered: boolean;
    locked: boolean;
    lock_reason: string | null;
    announcement: string | null;
    synced_at: string | null;
    last_signed_policy_at?: string | null;
    last_command_ack: {
      command_id: string;
      command_type: string;
      acked_at: string;
      message: string;
    } | null;
  }): void {
    this.db
      .prepare(
        `UPDATE server_config
         SET cloud_registered = ?,
             cloud_locked = ?,
             cloud_lock_reason = ?,
             cloud_announcement = ?,
             cloud_synced_at = ?,
             cloud_last_signed_policy_at = COALESCE(?, cloud_last_signed_policy_at),
             cloud_last_command_ack_json = ?
         WHERE id = 1`,
      )
      .run(
        policy.registered ? 1 : 0,
        policy.locked ? 1 : 0,
        policy.lock_reason,
        policy.announcement,
        policy.synced_at,
        policy.last_signed_policy_at ?? null,
        policy.last_command_ack ? JSON.stringify(policy.last_command_ack) : null,
      );
  }

  public applyVerifiedLicense(license: SignedLicenseFile, rawForStorage?: unknown): void {
    this.writeTransaction(() => {
      this.db.prepare('UPDATE licenses SET is_current = 0').run();
      this.db
        .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
        .run(license.payload.license_id, JSON.stringify(rawForStorage ?? license), new Date().toISOString());
      this.db
        .prepare('UPDATE server_config SET school_name = ?, venue_name = ?, default_locale = ? WHERE id = 1')
        .run(license.payload.school_name, license.payload.venue_name, normalizeLocale(license.payload.locale));
    });
  }

  public getAuthorizedPackIds(): Set<string> {
    const lic = this.getCurrentLicense();
    if (!lic) return new Set();
    const out = new Set<string>();
    for (const p of lic.payload.packs) {
      const id = p.pack_id;
      if (!id) continue;
      out.add(id);
      if (id === 'base_v2') {
        out.add('PACK-BASE-1.0');
      } else if (id === 'arm_expansion' || id === 'secondary_virtual_lab') {
        out.add('PACK-BASE-1.0');
        out.add('PACK-BOT-MICRODUCK-1.0');
      } else if (id === 'park_expansion') {
        out.add('PACK-SCN-PARK-1.0');
        out.add('PACK-BOT-FENGHUOLUN-1.0');
      } else if (id === 'campus_custom') {
        out.add('PACK-CAMPUS-CUSTOM-1.0');
      }
    }
    return out;
  }

  public getInstalledPackIds(): Set<string> {
    const rows = this.db.prepare('SELECT pack_id FROM installed_packs').all() as Array<{ pack_id: string }>;
    return new Set(rows.map((r) => r.pack_id));
  }

  public logAudit(actor: string, role: string, action: string, detail: string): void {
    this.db
      .prepare('INSERT INTO audit_logs (actor, role, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(actor, role, action, detail, new Date().toISOString());
  }

  public syncHqTeachers(
    teachers: Array<{ uid?: string; username?: string; display_name?: string; password_hash?: string; active?: boolean }>,
  ): { changed: number; total: number; revokedUids: string[] } {
    return this.writeTransaction(() => {
      const now = new Date().toISOString();
      const seenUids = new Set<string>();
      const revokedUids: string[] = [];
      let changed = 0;

      for (const t of teachers) {
        const rawUid = String(t.uid ?? '').trim();
        const username = String(t.username ?? '').trim();
        const displayName = String(t.display_name ?? username).trim();
        const pwHash = String(t.password_hash ?? '').trim();
        const active = t.active === false ? 0 : 1;
        if (!rawUid || !username || !pwHash) continue;

        const localUid = rawUid.startsWith('hq_') ? rawUid : `hq_${rawUid}`;
        seenUids.add(localUid);

        const existing = this.db
          .prepare('SELECT uid, role, display_name, password_hash, active FROM users WHERE username = ?')
          .get(username) as { uid: string; role: string; display_name: string; password_hash: string; active: number } | undefined;

        if (existing) {
          if (existing.role !== 'teacher') continue; // Never overwrite local admin account
          if (existing.display_name !== displayName || existing.password_hash !== pwHash || existing.active !== active) {
            const shouldBumpTokenVersion = existing.password_hash !== pwHash || (existing.active === 1 && active === 0);
            this.db
              .prepare(
                `UPDATE users
                 SET display_name = ?, password_hash = ?, active = ?,
                     token_version = token_version + ?,
                     failed_attempts = 0, locked_until = NULL, updated_at = ?
                 WHERE username = ? AND role = 'teacher'`,
              )
              .run(displayName, pwHash, active, shouldBumpTokenVersion ? 1 : 0, now, username);
            if (shouldBumpTokenVersion) {
              revokedUids.push(existing.uid);
            }
            changed += 1;
          }
        } else {
          this.db
            .prepare(
              "INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?, ?, ?, 'teacher', ?, ?, ?, ?)",
            )
            .run(localUid, username, displayName, pwHash, active, now, now);
          changed += 1;
        }
      }

      const syncedActive = this.db
        .prepare("SELECT uid FROM users WHERE role = 'teacher' AND uid LIKE 'hq_%' AND active = 1")
        .all() as Array<{ uid: string }>;
      for (const row of syncedActive) {
        if (!seenUids.has(row.uid)) {
          this.db
            .prepare('UPDATE users SET active = 0, token_version = token_version + 1, updated_at = ? WHERE uid = ?')
            .run(now, row.uid);
          revokedUids.push(row.uid);
          changed += 1;
        }
      }

      return { changed, total: seenUids.size, revokedUids };
    });
  }

  public encryptStudentName(name: string): string {
    return encryptString(name, this.getConfig().master_key_hex);
  }

  public decryptStudentName(enc: string): string {
    try {
      return decryptString(enc, this.getConfig().master_key_hex);
    } catch {
      return '[密钥不匹配]';
    }
  }

  public getStudentNameMap(): Map<string, string> {
    const rows = this.db.prepare('SELECT student_no, name_enc FROM students').all() as Array<{
      student_no: string;
      name_enc: string;
    }>;
    const map = new Map<string, string>();
    for (const r of rows) {
      map.set(r.student_no, this.decryptStudentName(r.name_enc));
    }
    return map;
  }

  public getStudentNameMapForClass(classId: string): Map<string, string> {
    const rows = this.db
      .prepare('SELECT student_no, name_enc FROM students WHERE class_id = ?')
      .all(classId) as Array<{ student_no: string; name_enc: string }>;
    const map = new Map<string, string>();
    for (const r of rows) {
      map.set(r.student_no, this.decryptStudentName(r.name_enc));
    }
    return map;
  }

  public getStudentNameMapForNos(studentNos: string[]): Map<string, string> {
    const map = new Map<string, string>();
    if (studentNos.length === 0) return map;
    const stmt = this.db.prepare('SELECT name_enc FROM students WHERE student_no = ?');
    for (const sno of studentNos) {
      const row = stmt.get(sno) as { name_enc: string } | undefined;
      if (row) map.set(sno, this.decryptStudentName(row.name_enc));
    }
    return map;
  }

  public getAllStudentSensitiveStrings(): string[] {
    const rows = this.db.prepare('SELECT student_no, name_enc FROM students').all() as Array<{
      student_no: string;
      name_enc: string;
    }>;
    const out: string[] = [];
    for (const r of rows) {
      out.push(r.student_no);
      const name = this.decryptStudentName(r.name_enc);
      if (name && name !== '[密钥不匹配]') out.push(name);
    }
    return out;
  }

  public getVendorPrivateKeyPem(): string | null {
    return this.vendorPrivateKeyPem;
  }

  public initSchema(): void {
    initArenaSchema(this.db);
  }

  private bootstrap(freshInstall: boolean, serverSerial = DEFAULT_SERVER_SERIAL): void {
    bootstrapArenaDatabase(this, freshInstall, serverSerial);
  }

  public ensureSamplePackages(): void {
    ensureSamplesImpl(this);
  }

  public createEncryptedBackup(kind: 'auto' | 'manual' | 'pre_upgrade') {
    return createBackupImpl(this, kind);
  }

  public restoreFromEncryptedBackup(blob: Buffer, keyHex?: string): void {
    restoreBackupImpl(this, blob, keyHex);
  }

  public buildDashboard(
    sessionId: string,
    onlineSeatMap: Map<number, { clientVersion: string | null }>,
    runningSeats: Set<number>,
    focusMap?: Map<number, { focused: boolean; awayCount: number }>,
    guardMap?: Map<number, { osGuardActive: boolean; clientPlatform: 'desktop' | 'web' | null }>,
    agentSeatSet?: Set<number>,
  ) {
    return buildDashboardImpl(this, sessionId, onlineSeatMap, runningSeats, focusMap, guardMap, agentSeatSet);
  }

  public buildStudentPortfolio(studentNo: string) {
    return buildPortfolioImpl(this, studentNo);
  }

  public computeAnonymizedMetrics() {
    return computeMetricsImpl(this);
  }

  public deleteStudentCompletely(studentNo: string, actor?: string, actorRole?: string) {
    return deleteStudentImpl(this, studentNo, actor, actorRole);
  }

  public getSeatRuns(sessionId: string, seatNo: number, unitId: string): RunRecord[] {
    return getSeatRunsImpl(this, sessionId, seatNo, unitId);
  }

  public getSeatQuiz(
    sessionId: string,
    seatNo: number,
    unitId: string,
  ): {
    answers: Record<string, number>;
    correct_count: number;
    total_count: number;
    passed: boolean;
    badge_name: string | null;
    updated_at: string;
  } | null {
    return getSeatQuizImpl(this, sessionId, seatNo, unitId);
  }

  public upsertSeatQuiz(params: {
    sessionId: string;
    seatNo: number;
    studentNos: string[];
    unitId: string;
    answers: Record<string, number>;
    correctCount: number;
    totalCount: number;
    passed: boolean;
    badgeName: string | null;
  }) {
    return upsertSeatQuizImpl(this, params);
  }

  public getSessionPlan(sessionId: string) {
    return this.db.prepare(
      `SELECT COALESCE(s.plan_title_snapshot, p.title) AS title,
              COALESCE(s.plan_units_snapshot_json, p.units_json) AS units_json
       FROM sessions s LEFT JOIN lesson_plans p ON p.plan_id = s.plan_id
       WHERE s.session_id = ?`,
    ).get(sessionId) as { title: string; units_json: string } | undefined;
  }

  public getSeatWork(sessionId: string, seatNo: number, unitId: string): WorkRecord | null {
    return getSeatWorkImpl(this, sessionId, seatNo, unitId);
  }

  public writeTransaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // SQLite can already have rolled back a failed write.
      }
      throw error;
    }
  }

  public checkAndTouchMonotonicClock(now: Date = new Date()) {
    return checkClockImpl(this, now);
  }

  public getMeterState() {
    return getMeterStateImpl(this);
  }

  public getAllMeterLedgerEntries() {
    return getAllMeterLedgerImpl(this);
  }

  public importVerifiedVoucher(voucher: SignedVoucherFile, actor: string, rawVoucherJson?: unknown) {
    return importVoucherImpl(this, voucher, actor, rawVoucherJson);
  }

  public deductStudyTourSeat(sessionId: string, classId: string, seatNo: number, studentKey: string) {
    return deductTourImpl(this, sessionId, classId, seatNo, studentKey);
  }

  public refundStudyTourGraceSeat(sessionId: string, classId: string, seatNo: number): boolean {
    return refundTourImpl(this, sessionId, classId, seatNo);
  }

  public recordAfterSchoolLessons(classId: string, sessionId: string, studentKeys: string[], seatNo?: number | null) {
    return record430Impl(this, classId, sessionId, studentKeys, seatNo);
  }
}
