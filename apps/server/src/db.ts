import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  APP_VERSION,
  CURRICULUM_VERSION_DEFAULT,
  DEFAULT_STUDENT_SEATS,
  MAX_STUDENT_SEATS,
  RUNTIME_VERSION,
  type EvaluationRecord,
  type HelpRecord,
  type LessonPlan,
  type LicensePayload,
  type MeterBillingMode,
  type RunRecord,
  type SeatDashboardItem,
  type SignedLicenseFile,
  type SignedVoucherFile,
  type WorkRecord,
} from '@yq-edu/shared';
import {
  COURSE_PACK_CATALOG,
  getSceneDefinition,
  getSceneFamilyName,
  getUnitBundle,
} from '@yq-edu/curriculum';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import {
  computeMeterLedgerHash,
  decryptBuffer,
  decryptString,
  encryptBuffer,
  encryptString,
  ensureVendorKeyPair,
  evaluateLicenseStatus,
  generateMasterKeyHex,
  hashPassword,
  hashVoucherId,
  signCoursePack,
  signLicensePayload,
  signMeterGuardState,
  signUpdatePack,
  signVoucherPayload,
  type LicenseEvaluation,
} from './crypto.js';
import { generateOneTimeSetupPassword, getMachineServerSerial } from './machine-id.js';
import { EMBEDDED_VENDOR_PUBLIC_KEY_PEM } from './vendor-public-key.js';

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
  default_locale: 'zh-CN' | 'en-US';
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
      // 正式商业版严禁在客户机器生成或持有厂商私钥（SV-16）
      const externalPubPath = process.env.YQ_VENDOR_PUBLIC_KEY_PATH?.trim();
      const loadedPub =
        options?.vendorPublicKeyPem ??
        (externalPubPath && fs.existsSync(externalPubPath)
          ? fs.readFileSync(externalPubPath, 'utf8')
          : EMBEDDED_VENDOR_PUBLIC_KEY_PEM);
      this.publicKeyPem = loadedPub;
      this.vendorPrivateKeyPem = null;
    } else {
      fs.mkdirSync(this.sampleDir, { recursive: true });
      const kp = ensureVendorKeyPair(this.vendorKeyDir, this.publicKeyPath);
      this.publicKeyPem = options?.vendorPublicKeyPem ?? kp.publicKeyPem;
      this.vendorPrivateKeyPem = kp.privateKeyPem;
    }

    const isNew = !fs.existsSync(this.dbPath);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();

    const cfgCount = (this.db.prepare('SELECT COUNT(*) as c FROM server_config').get() as { c: number }).c;
    if (isNew || cfgCount === 0) {
      const serial = this.productionMode
        ? (options?.serverSerial ?? getMachineServerSerial(dataDir))
        : (options?.serverSerial ?? DEFAULT_SERVER_SERIAL);
      this.bootstrap(this.productionMode ? true : Boolean(options?.freshInstall), serial);
    } else if (!this.productionMode && this.getConfig().school_name === LEGACY_DEMO_SCHOOL) {
      // 平滑迁移旧测试库默认校名至新测试列表首项
      this.switchDemoSchool(DEFAULT_DEMO_SCHOOL, false);
    }
    if (!this.productionMode) {
      this.ensureSamplePackages();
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

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS server_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        server_serial TEXT NOT NULL,
        school_name TEXT NOT NULL,
        venue_name TEXT NOT NULL,
        network_address TEXT NOT NULL,
        setup_completed INTEGER NOT NULL DEFAULT 0,
        server_version TEXT NOT NULL,
        runtime_version TEXT NOT NULL,
        client_version TEXT NOT NULL,
        curriculum_version_label TEXT NOT NULL,
        master_key_hex TEXT NOT NULL,
        token_secret_hex TEXT NOT NULL,
        remote_support_enabled INTEGER NOT NULL DEFAULT 0,
        remote_support_expires_at TEXT,
        remote_support_purpose TEXT,
        initial_admin_otp TEXT,
        last_backup_at TEXT,
        last_backup_status TEXT,
        lab_seat_claim_mode INTEGER NOT NULL DEFAULT 0,
        last_monotonic_ts TEXT,
        meter_security_locked INTEGER NOT NULL DEFAULT 0,
        meter_security_reason TEXT,
        default_locale TEXT NOT NULL DEFAULT 'zh-CN'
      );

      CREATE TABLE IF NOT EXISTS users (
        uid TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('teacher', 'admin')),
        password_hash TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS licenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        license_id TEXT NOT NULL,
        signed_json TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        is_current INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS installed_packs (
        pack_id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        imported_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seat_registry (
        seat_no INTEGER PRIMARY KEY,
        mac_address TEXT UNIQUE,
        ip_address TEXT,
        device_token TEXT,
        binding_source TEXT DEFAULT 'ip',
        label TEXT,
        last_seen_at TEXT,
        client_version TEXT,
        cache_synced INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS classes (
        class_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        grade TEXT NOT NULL,
        teacher_uid TEXT NOT NULL,
        teacher_name TEXT NOT NULL,
        display_mode TEXT NOT NULL DEFAULT 'name' CHECK (display_mode IN ('name', 'student_no')),
        semester TEXT NOT NULL DEFAULT '2027 春季学期',
        archived INTEGER NOT NULL DEFAULT 0,
        is_batch INTEGER NOT NULL DEFAULT 0,
        billing_mode TEXT,
        meter_settled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        student_no TEXT PRIMARY KEY,
        name_enc TEXT NOT NULL,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seat_maps (
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        PRIMARY KEY (class_id, seat_no)
      );

      CREATE TABLE IF NOT EXISTS lesson_plans (
        plan_id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        units_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        prep_duration_s INTEGER NOT NULL DEFAULT 180,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL,
        class_code TEXT NOT NULL,
        active_unit_index INTEGER NOT NULL DEFAULT 0,
        paused INTEGER NOT NULL DEFAULT 0,
        focus_locked INTEGER NOT NULL DEFAULT 0,
        locked_seats_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL CHECK (status IN ('active', 'ended')),
        billing_mode TEXT,
        temp_seating_json TEXT NOT NULL DEFAULT '{}',
        absent_nos_json TEXT NOT NULL DEFAULT '[]',
        started_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS works (
        work_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        program_json TEXT NOT NULL,
        params_json TEXT NOT NULL,
        weights_json TEXT,
        saved_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('editing', 'submitted', 'returned', 'pending_sync')),
        auto_submitted INTEGER NOT NULL DEFAULT 0,
        UNIQUE(session_id, seat_no, unit_id)
      );

      CREATE TABLE IF NOT EXISTS work_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        program_json TEXT NOT NULL,
        params_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS run_records (
        run_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        program_json TEXT NOT NULL,
        params_json TEXT NOT NULL,
        weights_json TEXT,
        seed INTEGER NOT NULL,
        started_at TEXT NOT NULL,
        duration_s REAL NOT NULL,
        outcome TEXT NOT NULL,
        error_code TEXT NOT NULL,
        auto_score REAL NOT NULL,
        collision_pos_json TEXT,
        photos_count INTEGER NOT NULL DEFAULT 0,
        events_json TEXT NOT NULL,
        speed_multiplier REAL NOT NULL DEFAULT 1,
        load_time_ms INTEGER,
        avg_fps REAL
      );

      CREATE TABLE IF NOT EXISTS help_records (
        help_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS evaluations (
        eval_id TEXT PRIMARY KEY,
        student_no TEXT NOT NULL,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        unit_id TEXT NOT NULL,
        rubric_scores_json TEXT NOT NULL,
        overall_grade TEXT NOT NULL,
        comment TEXT NOT NULL,
        teacher_name TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(student_no, unit_id)
      );

      CREATE TABLE IF NOT EXISTS portfolio_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL,
        student_no TEXT NOT NULL,
        semester TEXT NOT NULL,
        payload_enc TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS remote_support_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        purpose TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS backups (
        backup_id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telemetry_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seat_no INTEGER,
        event_type TEXT NOT NULL,
        value_num REAL,
        detail TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meter_vouchers (
        voucher_hash TEXT PRIMARY KEY,
        voucher_id TEXT NOT NULL,
        points INTEGER NOT NULL,
        tier_label TEXT,
        imported_at TEXT NOT NULL,
        actor TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meter_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_type TEXT NOT NULL,
        delta_points INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        billing_mode TEXT,
        class_id TEXT,
        session_id TEXT,
        seat_no INTEGER,
        student_key TEXT,
        voucher_id TEXT,
        detail TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS afterschool_attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        class_id TEXT NOT NULL,
        student_no TEXT NOT NULL,
        session_id TEXT NOT NULL,
        credited INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(class_id, student_no, session_id)
      );

      CREATE TABLE IF NOT EXISTS lesson_quiz_records (
        quiz_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        answers_json TEXT NOT NULL,
        correct_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0,
        passed INTEGER NOT NULL DEFAULT 0,
        badge_name TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(session_id, seat_no, unit_id)
      );
    `);

    const addColIfMissing = (table: string, col: string, ddl: string) => {
      const cols = (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
      if (!cols.includes(col)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      }
    };
    addColIfMissing('help_records', 'unit_id', 'unit_id TEXT');
    addColIfMissing('sessions', 'focus_locked', 'focus_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('sessions', 'locked_seats_json', "locked_seats_json TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('sessions', 'black_screen', 'black_screen INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('sessions', 'black_screen_seats_json', "black_screen_seats_json TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('sessions', 'input_locked', 'input_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('sessions', 'input_locked_seats_json', "input_locked_seats_json TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('sessions', 'billing_mode', 'billing_mode TEXT');
    addColIfMissing('server_config', 'lab_seat_claim_mode', 'lab_seat_claim_mode INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'last_monotonic_ts', 'last_monotonic_ts TEXT');
    addColIfMissing('server_config', 'meter_security_locked', 'meter_security_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'meter_security_reason', 'meter_security_reason TEXT');
    addColIfMissing('server_config', 'default_locale', "default_locale TEXT NOT NULL DEFAULT 'zh-CN'");
    addColIfMissing('server_config', 'hq_api_url', 'hq_api_url TEXT');
    addColIfMissing('server_config', 'hq_sync_enabled', 'hq_sync_enabled INTEGER NOT NULL DEFAULT 1');
    addColIfMissing('server_config', 'hq_device_secret_enc', 'hq_device_secret_enc TEXT');
    addColIfMissing('server_config', 'hq_public_key_pem', 'hq_public_key_pem TEXT');
    addColIfMissing('server_config', 'cloud_locked', 'cloud_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'cloud_lock_reason', 'cloud_lock_reason TEXT');
    addColIfMissing('server_config', 'cloud_announcement', 'cloud_announcement TEXT');
    addColIfMissing('server_config', 'cloud_synced_at', 'cloud_synced_at TEXT');
    addColIfMissing('server_config', 'cloud_registered', 'cloud_registered INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'cloud_last_command_ack_json', 'cloud_last_command_ack_json TEXT');
    addColIfMissing('seat_registry', 'ip_address', 'ip_address TEXT');
    addColIfMissing('seat_registry', 'device_token', 'device_token TEXT');
    addColIfMissing('seat_registry', 'binding_source', "binding_source TEXT DEFAULT 'ip'");
    addColIfMissing('classes', 'billing_mode', 'billing_mode TEXT');
    addColIfMissing('classes', 'meter_settled', 'meter_settled INTEGER NOT NULL DEFAULT 0');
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
      default_locale: r.default_locale === 'en-US' ? 'en-US' : 'zh-CN',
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
      .prepare('SELECT signed_json FROM licenses WHERE is_current = 1 ORDER BY id DESC LIMIT 1')
      .get() as { signed_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.signed_json) as SignedLicenseFile;
  }

  public getTrustedPublicKeys(): string[] {
    const row = this.db
      .prepare('SELECT hq_public_key_pem FROM server_config WHERE id = 1')
      .get() as { hq_public_key_pem?: string | null } | undefined;
    const keys = [this.publicKeyPem];
    const hqPub = row?.hq_public_key_pem ? String(row.hq_public_key_pem).trim() : '';
    if (hqPub && hqPub.includes('BEGIN PUBLIC KEY') && !keys.includes(hqPub)) {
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
    last_command_ack: {
      command_id: string;
      command_type: string;
      acked_at: string;
      message: string;
    } | null;
  } {
    const r = this.db
      .prepare(
        'SELECT cloud_registered, cloud_locked, cloud_lock_reason, cloud_announcement, cloud_synced_at, cloud_last_command_ack_json FROM server_config WHERE id = 1',
      )
      .get() as {
      cloud_registered: number;
      cloud_locked: number;
      cloud_lock_reason: string | null;
      cloud_announcement: string | null;
      cloud_synced_at: string | null;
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
      last_command_ack: lastAck,
    };
  }

  public savePersistedCloudPolicy(policy: {
    registered: boolean;
    locked: boolean;
    lock_reason: string | null;
    announcement: string | null;
    synced_at: string | null;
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
             cloud_last_command_ack_json = ?
         WHERE id = 1`,
      )
      .run(
        policy.registered ? 1 : 0,
        policy.locked ? 1 : 0,
        policy.lock_reason,
        policy.announcement,
        policy.synced_at,
        policy.last_command_ack ? JSON.stringify(policy.last_command_ack) : null,
      );
  }

  public applyVerifiedLicense(license: SignedLicenseFile): void {
    this.db.prepare('UPDATE licenses SET is_current = 0').run();
    this.db
      .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
      .run(license.payload.license_id, JSON.stringify(license), new Date().toISOString());
    this.db
      .prepare('UPDATE server_config SET school_name = ?, venue_name = ? WHERE id = 1')
      .run(license.payload.school_name, license.payload.venue_name);
  }

  public getAuthorizedPackIds(): Set<string> {
    const lic = this.getCurrentLicense();
    if (!lic) return new Set();
    return new Set(lic.payload.packs.map((p) => p.pack_id));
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

  /**
   * 创建 AES-256-GCM 加密备份文件并执行 30 天滚动保留（SV-10）
   */
  public createEncryptedBackup(kind: 'auto' | 'manual' | 'pre_upgrade'): {
    backup_id: string;
    filename: string;
    filePath: string;
    size_bytes: number;
    created_at: string;
  } {
    const cfg = this.getConfig();
    const created_at = new Date().toISOString();
    const stamp = created_at.replace(/[:.]/g, '-');
    const backup_id = `BAK-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const filename = `yq_arena_${kind}_${stamp}.yqbak`;
    const tempSqlite = path.join(this.backupDir, `.tmp_${backup_id}.sqlite`);
    const filePath = path.join(this.backupDir, filename);

    // 导出一致快照（VACUUM INTO 或 WAL checkpoint + copy）
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    let plain: Buffer;
    try {
      fs.copyFileSync(this.dbPath, tempSqlite);
      plain = fs.readFileSync(tempSqlite);
    } finally {
      if (fs.existsSync(tempSqlite)) fs.unlinkSync(tempSqlite);
    }

    const encrypted = encryptBuffer(plain, cfg.master_key_hex);
    fs.writeFileSync(filePath, encrypted);

    this.db
      .prepare('INSERT INTO backups (backup_id, filename, size_bytes, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(backup_id, filename, encrypted.length, kind, '成功', created_at);
    this.db
      .prepare('UPDATE server_config SET last_backup_at = ?, last_backup_status = ? WHERE id = 1')
      .run(created_at, '成功');

    // 30 天滚动清理（同时最多保留 60 份防止测试刷爆磁盘）
    const cutoff = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const expired = this.db
      .prepare('SELECT backup_id, filename FROM backups WHERE created_at < ?')
      .all(cutoff) as Array<{ backup_id: string; filename: string }>;
    for (const e of expired) {
      const p = path.join(this.backupDir, e.filename);
      if (fs.existsSync(p)) fs.unlinkSync(p);
      this.db.prepare('DELETE FROM backups WHERE backup_id = ?').run(e.backup_id);
    }

    return { backup_id, filename, filePath, size_bytes: encrypted.length, created_at };
  }

  /**
   * 从加密 .yqbak 备份恢复数据库（SV-10）
   */
  public restoreFromEncryptedBackup(blob: Buffer, keyHex?: string): void {
    const cfg = this.getConfig();
    const useKey = (keyHex ?? cfg.master_key_hex).trim();
    const plain = decryptBuffer(blob, useKey);
    // 校验 SQLite 文件头
    if (plain.subarray(0, 16).toString('ascii') !== 'SQLite format 3\0') {
      throw new Error('解密后的文件不是有效的 SQLite 数据库');
    }
    const localSerial = cfg.server_serial;
    const preRestore = path.join(this.backupDir, `.pre_restore_${Date.now()}.sqlite`);
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    fs.copyFileSync(this.dbPath, preRestore);
    this.db.close();
    try {
      for (const ext of ['-wal', '-shm']) {
        if (fs.existsSync(this.dbPath + ext)) fs.unlinkSync(this.dbPath + ext);
      }
      fs.writeFileSync(this.dbPath, plain);
      this.db = new DatabaseSync(this.dbPath);
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      // 完整自检：确保 server_config 存在 id=1 唯一行且数据库结构完整
      const row = this.db.prepare('SELECT COUNT(*) as c FROM server_config WHERE id = 1').get() as { c: number } | undefined;
      if (!row || row.c !== 1) {
        throw new Error('备份数据库缺少有效的 server_config 配置行');
      }
      const qc = this.db.prepare('PRAGMA quick_check').get() as Record<string, string> | undefined;
      const qcVal = qc ? Object.values(qc)[0] : '';
      if (qcVal && qcVal.toLowerCase() !== 'ok') {
        throw new Error(`备份数据库完整性校验失败：${qcVal}`);
      }
      // 换机恢复时保留本机硬件序列号（SV-10）
      if (keyHex && keyHex.trim() && keyHex.trim() !== cfg.master_key_hex) {
        this.db.prepare('UPDATE server_config SET server_serial = ? WHERE id = 1').run(localSerial);
      }
      // 恢复后平滑补齐 V2.0 字段，并执行计次防回滚审计（E408）
      this.initSchema();
      this.checkAndTouchMonotonicClock(new Date());
      if (fs.existsSync(preRestore)) fs.unlinkSync(preRestore);
    } catch (err) {
      try {
        this.db.close();
      } catch {
        // ignore if already closed
      }
      for (const ext of ['-wal', '-shm']) {
        if (fs.existsSync(this.dbPath + ext)) fs.unlinkSync(this.dbPath + ext);
      }
      fs.copyFileSync(preRestore, this.dbPath);
      if (fs.existsSync(preRestore)) fs.unlinkSync(preRestore);
      this.db = new DatabaseSync(this.dbPath);
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      throw err;
    }
  }

  private bootstrap(freshInstall: boolean, serverSerial = DEFAULT_SERVER_SERIAL): void {
    const now = new Date().toISOString();
    const masterKey = generateMasterKeyHex();
    const tokenSecret = generateMasterKeyHex();
    const initialOtp = this.productionMode ? generateOneTimeSetupPassword() : 'YQ-INIT-2027';

    this.db
      .prepare(
        `INSERT INTO server_config (
          id, server_serial, school_name, venue_name, network_address, setup_completed,
          server_version, runtime_version, client_version, curriculum_version_label,
          master_key_hex, token_secret_hex, remote_support_enabled, initial_admin_otp,
          last_backup_at, last_backup_status
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        serverSerial,
        freshInstall ? '未设置学校' : DEFAULT_DEMO_SCHOOL,
        freshInstall ? '未设置场地' : '信息科技教室 1',
        'http://127.0.0.1:8780',
        freshInstall ? 0 : 1,
        APP_VERSION,
        RUNTIME_VERSION,
        APP_VERSION,
        CURRICULUM_VERSION_DEFAULT,
        masterKey,
        tokenSecret,
        freshInstall ? initialOtp : null,
        freshInstall ? null : now,
        freshInstall ? null : '成功',
      );

    // 预装基础课程库资源（SV-01）
    const basePack = COURSE_PACK_CATALOG[0];
    this.db
      .prepare('INSERT INTO installed_packs (pack_id, version, manifest_json, imported_at) VALUES (?, ?, ?, ?)')
      .run(basePack.pack_id, basePack.version, JSON.stringify(basePack), now);

    // 管理员账号
    this.db
      .prepare(
        `INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', ?, 1, ?, ?)`,
      )
      .run(
        'usr_admin',
        'admin',
        '实验室管理员',
        hashPassword(freshInstall ? initialOtp : 'admin123'),
        now,
        now,
      );

    if (freshInstall) {
      if (this.productionMode) {
        try {
          const guide = [
            '==============================================================',
            'YQ Arena 具身智能教育实训平台 · 首次初始化一次性凭据',
            '==============================================================',
            `设备序列号：${serverSerial}`,
            `管理员账号：admin`,
            `一次性初始密码：${initialOtp}`,
            '',
            '激活步骤：',
            '1. 将上方「设备序列号」发给元企科技获取本机专属离线授权文件。',
            '2. 打开浏览器或客户端进入「首次设置向导」，输入一次性初始密码、设置新管理员密码并导入离线授权文件。',
            '3. 完成初始化后，本文件将自动销毁以确保安全。',
            '==============================================================',
          ].join('\n');
          fs.writeFileSync(this.firstRunPasswordFile, guide, { encoding: 'utf8', mode: 0o600 });
        } catch {
          // ignore file write issues
        }
      }
      this.logAudit('system', 'admin', 'factory_preinstall', `出厂预装完成，序列号 ${serverSerial}，等待首次设置向导`);
      return;
    }

    // 测试/出厂就绪模式：签发 PRD V2.0 标准 45 席整班离线授权（EDU-H1 永久买断）
    const licensePayload: LicensePayload = {
      license_id: 'EDUH1-2027-000123',
      school_name: DEFAULT_DEMO_SCHOOL,
      venue_name: '信息科技教室 1',
      server_serial: serverSerial,
      tier: 'maker_classroom',
      tier_label: '科创教室 45 席永久买断版（EDU-H1）',
      modes: ['guided'],
      student_seats: DEFAULT_STUDENT_SEATS,
      teacher_accounts: 1,
      packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
      service_start_date: '2026-09-01',
      service_end_date: '2027-08-31',
      issued_at: '2026-12-16T08:00:00.000Z',
      license_type: 'perpetual',
      sku: 'EDU-H1',
      expire_at: null,
      watermark_text: null,
      meter_enabled: false,
      country_code: 'CN',
      locale: 'zh-CN',
      enabled_packs: ['PACK-BASE-1.0'],
      service_until: '2027-08-31',
    };
    if (this.vendorPrivateKeyPem) {
      const signedLic = signLicensePayload(licensePayload, this.vendorPrivateKeyPem, 'yq-license-v2');
      this.db
        .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
        .run(licensePayload.license_id, JSON.stringify(signedLic), now);
    }

    // 默认教师账号（1个，契合基础授权配额）
    this.db
      .prepare(
        `INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at)
         VALUES (?, ?, ?, 'teacher', ?, 1, ?, ?)`,
      )
      .run('usr_teacher_1', 'teacher', '陈老师', hashPassword('teacher123'), now, now);

    // PRD V2.0：预登记 01-45 号机位（固定内网 IP 段 + 兼容可选 MAC，消除旧版 E501 历史包袱）
    const insertSeat = this.db.prepare(
      'INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
    );
    for (let i = 1; i <= DEFAULT_STUDENT_SEATS; i++) {
      const hex = i.toString(16).padStart(2, '0').toUpperCase();
      insertSeat.run(
        i,
        `00:1A:2B:07:01:${hex}`,
        `192.168.10.${100 + i}`,
        'ip',
        `${String(i).padStart(2, '0')} 号机位`,
        now,
        APP_VERSION,
      );
    }

    // 班级 1：三年级（2）班（精确对应线框图 W07/W10/W11）
    this.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at)
         VALUES ('cls_3_2', '三年级（2）班', '三年级', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?)`,
      )
      .run(now);
    // 班级 2：五年级（1）班
    this.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at)
         VALUES ('cls_5_1', '五年级（1）班', '五年级', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?)`,
      )
      .run(now);
    // 班级 3：高一（3）班（用于测试第四档评分权重与 Python 对照视图）
    this.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at)
         VALUES ('cls_10_3', '高一（3）班', '高一', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?)`,
      )
      .run(now);

    const insertStudent = this.db.prepare(
      'INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const enc = (s: string) => encryptString(s, masterKey);

    const cls32Students: Array<[string, string]> = [
      ['20230201', '王同学'],
      ['20230202', '赵同学'],
      ['20230203', '钱同学'],
      ['20230204', '孙同学'],
      ['20230205', '周同学'],
      ['20230206', '吴同学'],
      ['20230207', '张同学'],
      ['20230208', '李同学'],
      ['20230209', '郑同学'],
      ['20230210', '陈同学'],
      ['20230211', '褚同学'],
      ['20230212', '卫同学'],
      ['20230213', '蒋同学'],
      ['20230214', '沈同学'],
      ['20230215', '韩同学'],
      ['20230216', '杨同学'],
      ['20230217', '朱同学'],
      ['20230218', '秦同学'],
      ['20230219', '尤同学'],
      ['20230220', '许同学'],
      // 未排座 2 人（对应线框图 W07 右侧拖拽池）
      ['20230221', '何同学'],
      ['20230222', '吕同学'],
    ];
    for (const [no, name] of cls32Students) {
      insertStudent.run(no, enc(name), 'cls_3_2', 'active', now);
    }

    const seatAssignments: Array<[number, string[]]> = [
      [1, ['20230201']],
      [2, ['20230202', '20230203']],
      [3, ['20230204']],
      [4, ['20230205']],
      [5, ['20230206']],
      [6, ['20230209']],
      [7, ['20230207', '20230208']], // 07 号座位：张同学、李同学（线框图 W01/W07/W10）
      [8, ['20230210']],
      [9, ['20230211']],
      [10, ['20230212']],
      [11, ['20230213']],
      [12, ['20230214']],
      [13, ['20230215']],
      [14, ['20230216']],
      [15, ['20230217']],
      [16, ['20230218']],
      [17, ['20230219']],
      [18, ['20230220']],
      [19, []],
      [20, []],
    ];
    const insertSeatMap = this.db.prepare(
      'INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?, ?, ?)',
    );
    for (const [sno, nos] of seatAssignments) {
      insertSeatMap.run('cls_3_2', sno, JSON.stringify(nos));
    }

    // 五年级（1）班与高一（3）班学生
    for (let i = 1; i <= 8; i++) {
      const no5 = `2021010${i}`;
      insertStudent.run(no5, enc(`林小${i}`), 'cls_5_1', 'active', now);
      insertSeatMap.run('cls_5_1', i, JSON.stringify([no5]));
      const no10 = `2026100${i}`;
      insertStudent.run(no10, enc(`周明${i}`), 'cls_10_3', 'active', now);
      insertSeatMap.run('cls_10_3', i, JSON.stringify([no10]));
    }

    // 课堂计划（对应线框图 W09：第 2 课 = 巡检三个点位 + 绕开快递箱）
    const planXq: LessonPlan = {
      plan_id: 'plan_xq_lesson2',
      class_id: 'cls_3_2',
      title: '第 2 课 · 小区巡检与避障',
      units: [
        {
          unit_id: 'BASE-XQ-03',
          level: 2,
          allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'repeat', 'back_to_start'],
          open_params: [
            { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.5, default: 0.5, step: 0.1, unit: 'm' },
            { name: 'speed', label: '速度', block: 'goto', min: 0.2, max: 1.0, default: 0.5, step: 0.1, unit: 'm/s' },
          ],
          enable_python_view: false,
        },
        {
          unit_id: 'BASE-XQ-02',
          level: 2,
          allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'back_to_start'],
          open_params: [
            { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.2, default: 0.5, step: 0.1, unit: 'm' },
            { name: 'speed', label: '速度', block: 'goto', min: 0.3, max: 0.8, default: 0.5, step: 0.1, unit: 'm/s' },
          ],
          enable_python_view: false,
        },
      ],
      created_by: '陈老师',
      prep_duration_s: 215,
      created_at: now,
      updated_at: now,
    };

    const planArm: LessonPlan = {
      plan_id: 'plan_cc_arm',
      class_id: 'cls_5_1',
      title: '第 3 课 · 机械臂颜色分拣',
      units: [
        {
          unit_id: 'BASE-CC-01',
          level: 1,
          allowed_blocks: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose'],
          open_params: [
            { name: 'grasp_height_cm', label: '抓取高度', block: 'pick', min: 0, max: 8, default: 2, step: 1, unit: 'cm' },
          ],
          enable_python_view: false,
        },
        {
          unit_id: 'BASE-CC-02',
          level: 2,
          allowed_blocks: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose', 'recognize_color', 'photo'],
          open_params: [
            { name: 'grasp_height_cm', label: '抓取高度', block: 'pick', min: 0, max: 8, default: 2, step: 1, unit: 'cm' },
          ],
          enable_python_view: false,
        },
      ],
      created_by: '陈老师',
      prep_duration_s: 168,
      created_at: now,
      updated_at: now,
    };

    const planHigh: LessonPlan = {
      plan_id: 'plan_hs_l4',
      class_id: 'cls_10_3',
      title: '探究课 · 夜间巡检与评分权重',
      units: [
        {
          unit_id: 'BASE-XQ-06',
          level: 4,
          allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'read_meter', 'photo', 'if_do', 'wait', 'repeat', 'back_to_start', 'set_var', 'change_var'],
          open_params: [
            { name: 'speed', label: '速度', block: 'goto', min: 0.2, max: 1.0, default: 0.7, step: 0.1, unit: 'm/s' },
            { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.5, default: 0.6, step: 0.1, unit: 'm' },
          ],
          enable_python_view: true,
          weight_ranges: {
            完成: { min: 0.3, max: 0.8, default: 0.6 },
            用时: { min: 0.1, max: 0.5, default: 0.2 },
            无碰撞: { min: 0.1, max: 0.5, default: 0.2 },
          },
        },
      ],
      created_by: '陈老师',
      prep_duration_s: 290,
      created_at: now,
      updated_at: now,
    };

    const insertPlan = this.db.prepare(
      'INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const p of [planXq, planArm, planHigh]) {
      insertPlan.run(p.plan_id, p.class_id, p.title, JSON.stringify(p.units), p.created_by, p.prep_duration_s, p.created_at, p.updated_at);
    }

    // 历史已结束课堂（用于档案页 W11 显示门岗到车棚、绕开快递箱记录）
    const pastTime = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (session_id, class_id, plan_id, class_code, active_unit_index, paused, status, started_at, ended_at)
         VALUES ('ses_past_01', 'cls_3_2', 'plan_xq_lesson2', '1042', 0, 0, 'ended', ?, ?)`,
      )
      .run(pastTime, pastTime);

    // 当前进行中的课堂（开箱即可在学生端 & 教师看板 W10 体验！）
    const activeStart = new Date(Date.now() - 14 * 60 * 1000).toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (session_id, class_id, plan_id, class_code, active_unit_index, paused, status, started_at)
         VALUES ('ses_live_01', 'cls_3_2', 'plan_xq_lesson2', '2027', 0, 0, 'active', ?)`,
      )
      .run(activeStart);

    // 真实运行仿真引擎生成 07 号座位（张同学、李同学）等座位的确定性记录
    const xq03 = getUnitBundle('BASE-XQ-03')!;
    const xq02 = getUnitBundle('BASE-XQ-02')!;
    const xq01 = getUnitBundle('BASE-XQ-01')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(xq03.task.scene.scene_id), xq03.task.scene.anchors);
    const runRef48 = backend.executeProgram(xq03.task, xq03.referenceProgram, { speed: 0.5, safety_distance: 0.5 });
    const runSlow73 = backend.executeProgram(xq03.task, xq03.referenceProgram, { speed: 0.3, safety_distance: 0.5 });

    const insertRun = this.db.prepare(
      `INSERT INTO run_records (
        run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json,
        seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
        photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );

    // 07 号座历史单元记录
    backend.loadScene(getSceneDefinition(xq01.task.scene.scene_id), xq01.task.scene.anchors);
    const runXq01 = backend.executeProgram(xq01.task, xq01.referenceProgram);
    insertRun.run(
      'run_hist_01', 'ses_past_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-01',
      JSON.stringify(xq01.referenceProgram), JSON.stringify({ speed: 0.5 }), xq01.task.seed,
      pastTime, runXq01.durationS, runXq01.outcome, runXq01.errorCode, runXq01.autoScore, null, 0, '[]', 1420, 58,
    );
    backend.loadScene(getSceneDefinition(xq02.task.scene.scene_id), xq02.task.scene.anchors);
    const runXq02 = backend.executeProgram(xq02.task, xq02.referenceProgram);
    insertRun.run(
      'run_hist_02', 'ses_past_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-02',
      JSON.stringify(xq02.referenceProgram), JSON.stringify({ speed: 0.5, safety_distance: 0.5 }), xq02.task.seed,
      pastTime, runXq02.durationS, runXq02.outcome, runXq02.errorCode, runXq02.autoScore, null, 1, '[]', 1380, 59,
    );

    // 07 号座本节课 3 次运行（对应线框图 W04 对比表）
    const t1 = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const t2 = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    const t3 = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    insertRun.run(
      'run_07_1', 'ses_live_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-03',
      JSON.stringify(xq03.referenceProgram), JSON.stringify({ safety_distance: 1.0, speed: 0.2 }), xq03.task.seed,
      t1, 120, 'timeout', 'E204', 20, null, 2, '[]', 1510, 56,
    );
    insertRun.run(
      'run_07_2', 'ses_live_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-03',
      JSON.stringify(xq03.referenceProgram), JSON.stringify({ safety_distance: 0.5, speed: 0.5 }), xq03.task.seed,
      t2, runRef48.durationS, runRef48.outcome, runRef48.errorCode, runRef48.autoScore, null, runRef48.photosCount, JSON.stringify(runRef48.events), 1210, 60,
    );
    insertRun.run(
      'run_07_3', 'ses_live_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-03',
      JSON.stringify(xq03.referenceProgram), JSON.stringify({ safety_distance: 0.5, speed: 0.3 }), xq03.task.seed,
      t3, runSlow73.durationS, runSlow73.outcome, runSlow73.errorCode, runSlow73.autoScore, null, runSlow73.photosCount, JSON.stringify(runSlow73.events), 1180, 59,
    );

    // 其他代表性座位运行记录（让教师看板 W10 立即丰满生动）
    const demoSeats: Array<[number, string[], 'editing' | 'submitted', number, boolean]> = [
      [1, ['20230201'], 'editing', 4, true],
      [2, ['20230202', '20230203'], 'editing', 2, false],
      [4, ['20230205'], 'submitted', 2, true],
      [5, ['20230206'], 'editing', 3, false],
      [7, ['20230207', '20230208'], 'editing', 0, true],
      [11, ['20230213'], 'editing', 2, false],
      [12, ['20230214'], 'editing', 3, true],
      [17, ['20230219'], 'submitted', 2, true],
    ];
    const insertWork = this.db.prepare(
      `INSERT OR REPLACE INTO works (work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, saved_at, status, auto_submitted)
       VALUES (?, 'ses_live_01', ?, ?, 'BASE-XQ-03', ?, ?, ?, ?, 0)`,
    );
    for (const [sno, nos, wstatus, runs, isDone] of demoSeats) {
      insertWork.run(
        `work_live_${sno}`,
        sno,
        JSON.stringify(nos),
        JSON.stringify(isDone ? xq03.referenceProgram : xq03.initialProgram),
        JSON.stringify({ safety_distance: 0.5, speed: sno === 4 ? 0.6 : 0.5 }),
        t3,
        wstatus,
      );
      for (let r = 1; r <= runs; r++) {
        const ok = isDone && r === runs;
        insertRun.run(
          `run_s${sno}_${r}`,
          'ses_live_01',
          sno,
          JSON.stringify(nos),
          'BASE-XQ-03',
          JSON.stringify(xq03.referenceProgram),
          JSON.stringify({ safety_distance: 0.5, speed: ok && sno === 4 ? 0.6 : 0.5 }),
          xq03.task.seed,
          t2,
          ok ? (sno === 4 ? 40.5 : runRef48.durationS) : 26.4,
          ok ? 'completed' : 'incomplete',
          ok ? 'E200' : 'E206',
          ok ? 92 : 35,
          null,
          ok ? 3 : 1,
          '[]',
          1450 + sno * 30,
          54 + (sno % 6),
        );
      }
    }

    // 2 条活跃举手求助（05 号吴同学、11 号蒋同学，完全对应线框图 W10！）
    const insertHelp = this.db.prepare(
      'INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertHelp.run('hlp_05', 'ses_live_01', 5, JSON.stringify(['20230206']), new Date(Date.now() - 95 * 1000).toISOString(), 'open');
    insertHelp.run('hlp_11', 'ses_live_01', 11, JSON.stringify(['20230213']), new Date(Date.now() - 32 * 1000).toISOString(), 'open');

    // 历史已解决求助记录
    this.db
      .prepare('INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('hlp_07_old', 'ses_past_01', 7, JSON.stringify(['20230207', '20230208']), pastTime, 'resolved', pastTime);

    // 教师评价记录（对应线框图 W11）
    const insertEval = this.db.prepare(
      `INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at)
       VALUES (?, ?, 'cls_3_2', ?, ?, ?, ?, '陈老师', ?)`,
    );
    insertEval.run(
      'ev_01', '20230207', 'BASE-XQ-03',
      JSON.stringify([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' },
      ]),
      'good', '会主动比较三次结果，下次试着先预测再运行。', now,
    );
    insertEval.run(
      'ev_02', '20230207', 'BASE-XQ-02',
      JSON.stringify([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'excellent' },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'excellent' },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' },
      ]),
      'excellent', '绕开快递箱路线非常清晰，能向同桌讲清楚安全距离。', pastTime,
    );
    insertEval.run(
      'ev_03', '20230207', 'BASE-XQ-01',
      JSON.stringify([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' },
      ]),
      'good', '顺利完成门岗到车棚任务。', pastTime,
    );

    // 创建初始加密备份记录
    this.createEncryptedBackup('auto');
    this.logAudit('system', 'admin', 'factory_seed', '预装服务器初始化完成，已加载基础课程库与试点测试班级');
  }

  /**
   * 预生成真实 Ed25519 签名的示例授权/课程包/更新包文件（便于在管理后台一键下载导入验收 E401/E403/E404/E302）
   */
  public ensureSamplePackages(): void {
    if (!this.vendorPrivateKeyPem) return;
    const priv = this.vendorPrivateKeyPem;
    const cfg = this.getConfig();
    const serial = cfg.server_serial;
    const school = cfg.school_name === '未设置学校' ? DEFAULT_DEMO_SCHOOL : cfg.school_name;
    const nowDate = new Date();
    const isoDate = (offsetDays: number) =>
      new Date(nowDate.getTime() + offsetDays * 86400 * 1000).toISOString().slice(0, 10);
    const allPacks = [
      { pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' },
      { pack_id: 'PACK-SCN-PARK-1.0', version: '2.0.0', name: '公园巡检场景课程包' },
      { pack_id: 'PACK-BOT-MICRODUCK-1.0', version: '2.0.0', name: 'YQ MicroDuck 机型课程包' },
      { pack_id: 'PACK-BOT-FENGHUOLUN-1.0', version: '2.0.0', name: 'YQ 风火轮机器人机型课程包' },
      { pack_id: 'PACK-CAMPUS-CUSTOM-1.0', version: '2.0.0', name: '校园专属场景包' },
    ];
    const files: Record<string, unknown> = {
      'license_edu_h1_45seats.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUH1-2027-000123',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室 45 席永久买断版（EDU-H1）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: '2026-12-16T08:00:00.000Z',
          license_type: 'perpetual',
          sku: 'EDU-H1',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_full_expansion_90seats.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUH1-2027-000999',
          school_name: school,
          venue_name: '信息科技教室 1 & 2',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室 90 席全课程包扩容版（EDU-H1）',
          modes: ['guided'],
          student_seats: 90,
          teacher_accounts: 5,
          packs: allPacks,
          service_start_date: '2026-09-01',
          service_end_date: '2028-08-31',
          issued_at: '2026-12-16T09:00:00.000Z',
          license_type: 'perpetual',
          sku: 'EDU-H1',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_edu_s1_subscription_active.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUS1-2027-000201',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '0 押金轻量年租版（EDU-S1 · 剩余 20 天）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: allPacks.slice(0, 2),
          service_start_date: isoDate(-345),
          service_end_date: isoDate(20),
          issued_at: nowDate.toISOString(),
          license_type: 'subscription',
          sku: 'EDU-S1',
          expire_at: isoDate(20),
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_edu_s1_subscription_expired.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUS1-2026-EXPIRED',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '0 押金轻量年租版（已到期只读态）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
          service_start_date: isoDate(-366),
          service_end_date: isoDate(-1),
          issued_at: nowDate.toISOString(),
          license_type: 'subscription',
          sku: 'EDU-S1',
          expire_at: isoDate(-1),
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_edu_y1_metered_45seats.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUY1-2027-000301',
          school_name: school,
          venue_name: '研学与 430 课后实训中心',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '研学与 430 课后计次版（EDU-Y1 · 45 席）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: allPacks.slice(0, 4),
          service_start_date: '2026-09-01',
          service_end_date: '2028-08-31',
          issued_at: nowDate.toISOString(),
          license_type: 'metered',
          sku: 'EDU-Y1',
          expire_at: null,
          watermark_text: null,
          meter_enabled: true,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_demo_kit_90d.yqlic.json': signLicensePayload(
        {
          license_id: 'DEMOKIT-2027-000901',
          school_name: '珠海元企渠道演示中心',
          venue_name: '便携演示盒（DEMO-KIT）',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '代理商便携演示盒（DEMO-KIT · 90 天）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: allPacks,
          service_start_date: isoDate(0),
          service_end_date: isoDate(90),
          issued_at: nowDate.toISOString(),
          license_type: 'demo',
          sku: 'DEMO-KIT',
          expire_at: isoDate(90),
          watermark_text: '演示专用 · 珠海元企科技有限公司授权演示',
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'voucher_500pts.yqvoucher.json': signVoucherPayload(
        {
          voucher_id: 'YQV-2027-500P-DEMO01',
          server_serial: serial,
          points: 500,
          tier_label: '500 点初始离线充值包',
          issued_at: nowDate.toISOString(),
        },
        priv,
      ),
      'voucher_1000pts.yqvoucher.json': signVoucherPayload(
        {
          voucher_id: 'YQV-2027-1000P-DEMO02',
          server_serial: serial,
          points: 1000,
          tier_label: '1,000 点标准离线充值包',
          issued_at: nowDate.toISOString(),
        },
        priv,
      ),
      'license_base_20seats.yqlic.json': signLicensePayload(
        {
          license_id: 'YQEDU-2027-000123',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室（45席标准版）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 1,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: '2026-12-07T08:00:00.000Z',
          license_type: 'perpetual',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_full_expansion_40seats.yqlic.json': signLicensePayload(
        {
          license_id: 'YQEDU-2027-000999',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室（全课程包扩展）',
          modes: ['guided'],
          student_seats: 40,
          teacher_accounts: 3,
          packs: [
            { pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' },
            { pack_id: 'PACK-SCN-PARK-1.0', version: '1.0.0', name: '公园巡检场景课程包' },
            { pack_id: 'PACK-BOT-MICRODUCK-1.0', version: '1.0.0', name: 'YQ MicroDuck 机型课程包' },
            { pack_id: 'PACK-BOT-FENGHUOLUN-1.0', version: '1.0.0', name: 'YQ 风火轮机器人机型课程包' },
            { pack_id: 'PACK-CAMPUS-CUSTOM-1.0', version: '1.0.0', name: '校园专属场景包' },
          ],
          service_start_date: '2026-09-01',
          service_end_date: '2028-08-31',
          issued_at: '2026-12-07T09:00:00.000Z',
          license_type: 'perpetual',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_wrong_serial_E401.yqlic.json': signLicensePayload(
        {
          license_id: 'YQEDU-2027-BAD001',
          school_name: '其他学校',
          venue_name: '实验室 A',
          server_serial: 'YQSRV-OTHER-9999',
          tier: 'maker_classroom',
          tier_label: '科创教室',
          modes: ['guided'],
          student_seats: 20,
          teacher_accounts: 1,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: '2026-12-07T09:00:00.000Z',
        },
        priv,
      ),
      'license_tampered_E401.yqlic.json': (() => {
        const good = signLicensePayload(
          {
            license_id: 'YQEDU-2027-000123',
            school_name: school,
            venue_name: '信息科技教室 1',
            server_serial: serial,
            tier: 'maker_classroom',
            tier_label: '科创教室',
            modes: ['guided'],
            student_seats: 20,
            teacher_accounts: 1,
            packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' }],
            service_start_date: '2026-09-01',
            service_end_date: '2027-08-31',
            issued_at: '2026-12-07T08:00:00.000Z',
          },
          priv,
        );
        // 篡改席位数为 99，但保留原签名
        return { ...good, payload: { ...good.payload, student_seats: 99 } };
      })(),
      'pack_park_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[1], priv),
      'pack_microduck_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[2], priv),
      'pack_fenghuolun_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[3], priv),
      'pack_campus_custom_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[4], priv),
      'pack_incompatible_E302.yqpack.json': signCoursePack(
        {
          ...COURSE_PACK_CATALOG[5],
          min_runtime_version: '3.0.0',
        },
        priv,
      ),
      'update_2027_spring_2.0.1.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2027-01',
          name: '2027 春季学期 V2.0.1 维护与课程库热更新',
          version: '2.0.1',
          curriculum_version_label: '课程库 2027 春季 V2.0 SP1',
          min_server_version: '2.0.0',
          client_version: '2.0.1',
          published_at: '2027-03-15',
          changelog: ['优化 45 席大屏展演帧率', '新增白名单赛事标签', '学生机刷新浏览器自动热更新'],
        },
        priv,
      ),
      'update_2027_spring_1.0.4.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2027-01-COMPAT',
          name: '2027 春季学期课程库与软件维护更新',
          version: '2.0.1',
          curriculum_version_label: '课程库 2027 春季 V2.0 SP1',
          min_server_version: '1.0.0',
          client_version: '2.0.1',
          published_at: '2027-03-15',
          changelog: ['优化机械臂抓取容差提示', '新增 4 组公园巡检预训练参考轨迹', '提升低配集显帧率稳定性'],
        },
        priv,
      ),
      'update_expired_service_E403.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2028-02',
          name: '2028 秋季学期大版本更新（超出初始服务期）',
          version: '1.2.0',
          curriculum_version_label: '课程库 2028 秋季',
          min_server_version: '1.0.0',
          client_version: '1.2.0',
          published_at: '2028-09-10',
          changelog: ['需续订年度服务期后导入'],
        },
        priv,
      ),
      'update_rollback_sim_E404.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2027-FAILTEST',
          name: '升级异常自动回滚体验包',
          version: '1.0.9',
          curriculum_version_label: '测试版本',
          min_server_version: '1.0.0',
          client_version: '1.0.9',
          published_at: '2027-04-01',
          changelog: ['触发预备份 -> 升级异常 -> 自动回滚验收'],
          simulate_failure: true,
        },
        priv,
      ),
    };

    for (const [name, obj] of Object.entries(files)) {
      fs.writeFileSync(path.join(this.sampleDir, name), JSON.stringify(obj, null, 2), 'utf8');
    }
  }

  /**
   * 计算课堂实时看板数据（IF-09 / TE-13）
   */
  public buildDashboard(
    sessionId: string,
    onlineSeats: Map<number, { clientVersion: string | null }>,
    runningSeats: Set<number>,
    focusStates?: Map<number, { focused: boolean; awayCount: number }>,
    guardStates?: Map<number, { osGuardActive: boolean; clientPlatform: 'desktop' | 'web' | null }>,
    agentSeats?: Set<number>,
  ): {
    seats: SeatDashboardItem[];
    help_queue: HelpRecord[];
    session: Record<string, unknown>;
    active_unit_id: string;
  } | null {
    const session = this.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId) as
      | Record<string, unknown>
      | undefined;
    if (!session) return null;

    const cfg = this.getConfig();
    const cls = this.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(session.class_id as string) as Record<string, unknown> | undefined;
    const plan = this.db.prepare('SELECT * FROM lesson_plans WHERE plan_id = ?').get(session.plan_id as string) as Record<string, unknown> | undefined;
    if (!cls || !plan) return null;
    const planUnits = JSON.parse(String(plan.units_json)) as Array<{ unit_id: string }>;
    const activeUnitIdx = Math.min(Number(session.active_unit_index) || 0, Math.max(0, planUnits.length - 1));
    const activeUnitId = planUnits[activeUnitIdx]?.unit_id ?? 'BASE-XQ-03';

    const seatCapacity = this.getSeatCapacity();
    const displayMode = String(cls.display_mode ?? 'name');
    const isBatch = Boolean(cls.is_batch);

    const tempSeating = JSON.parse(String(session.temp_seating_json || '{}')) as Record<string, string[]>;
    const absentSet = new Set(JSON.parse(String(session.absent_nos_json || '[]')) as string[]);
    const lockedSeatSet = new Set(JSON.parse(String(session.locked_seats_json || '[]')) as number[]);
    const blackScreenAll = Boolean(session.black_screen);
    const blackScreenSeatSet = new Set(JSON.parse(String(session.black_screen_seats_json || '[]')) as number[]);
    const inputLockedAll = Boolean(session.input_locked);
    const inputLockedSeatSet = new Set(JSON.parse(String(session.input_locked_seats_json || '[]')) as number[]);
    const nameMap = this.getStudentNameMap();

    const baseSeatRows = this.db
      .prepare('SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ?')
      .all(session.class_id as string) as Array<{ seat_no: number; student_nos_json: string }>;
    const baseSeatMap = new Map<number, string[]>();
    for (const r of baseSeatRows) baseSeatMap.set(r.seat_no, JSON.parse(r.student_nos_json));

    const regRows = this.db
      .prepare('SELECT seat_no, mac_address, ip_address, binding_source, client_version FROM seat_registry')
      .all() as Array<{
      seat_no: number;
      mac_address: string | null;
      ip_address: string | null;
      binding_source: string | null;
      client_version: string | null;
    }>;
    const regMap = new Map(regRows.map((r) => [r.seat_no, r]));

    const workRows = this.db
      .prepare('SELECT * FROM works WHERE session_id = ? AND unit_id = ?')
      .all(sessionId, activeUnitId) as Array<Record<string, unknown>>;
    const workMap = new Map(workRows.map((w) => [Number(w.seat_no), w]));

    const runRows = this.db
      .prepare('SELECT run_id, seat_no, duration_s, outcome, started_at FROM run_records WHERE session_id = ? AND unit_id = ? ORDER BY started_at ASC')
      .all(sessionId, activeUnitId) as Array<{
      run_id: string;
      seat_no: number;
      duration_s: number;
      outcome: string;
      started_at: string;
    }>;
    const runsBySeat = new Map<number, typeof runRows>();
    for (const rr of runRows) {
      const list = runsBySeat.get(rr.seat_no) ?? [];
      list.push(rr);
      runsBySeat.set(rr.seat_no, list);
    }

    const helpRows = this.db
      .prepare("SELECT * FROM help_records WHERE session_id = ? AND status = 'open' ORDER BY created_at ASC")
      .all(sessionId) as Array<Record<string, unknown>>;
    const helpQueue: HelpRecord[] = helpRows.map((h) => ({
      help_id: String(h.help_id),
      session_id: String(h.session_id),
      seat_no: Number(h.seat_no),
      student_nos: JSON.parse(String(h.student_nos_json)),
      created_at: String(h.created_at),
      status: 'open',
      resolved_at: null,
    }));
    const helpBySeat = new Map(helpQueue.map((h) => [h.seat_no, h]));

    const seats: SeatDashboardItem[] = [];
    for (let s = 1; s <= seatCapacity; s++) {
      const nos = tempSeating[String(s)] ?? baseSeatMap.get(s) ?? [];
      const presentNos = nos.filter((n) => !absentSet.has(n));
      const absentNos = nos.filter((n) => absentSet.has(n));
      const displayNames = isBatch
        ? onlineSeats.has(s) || workMap.has(s) || (runsBySeat.get(s)?.length ?? 0) > 0
          ? [`研学 ${String(s).padStart(2, '0')} 号`]
          : []
        : presentNos.map((n) => (displayMode === 'student_no' ? n : (nameMap.get(n) ?? n)));

      const sRuns = runsBySeat.get(s) ?? [];
      const completedRuns = sRuns.filter((r) => r.outcome === 'completed');
      const bestDur = completedRuns.length > 0 ? Math.min(...completedRuns.map((r) => r.duration_s)) : null;
      const lastRun = sRuns.length > 0 ? sRuns[sRuns.length - 1] : null;
      const work = workMap.get(s);
      const help = helpBySeat.get(s);
      const reg = regMap.get(s);
      const onlineInfo = onlineSeats.get(s);
      const cVer = onlineInfo?.clientVersion ?? reg?.client_version ?? null;

      let status: SeatDashboardItem['status'] = 'not_started';
      if (work?.status === 'pending_sync') status = 'pending_sync';
      else if (work?.status === 'submitted') status = 'submitted';
      else if (work?.status === 'returned') status = 'returned';
      else if (runningSeats.has(s)) status = 'running';
      else if (completedRuns.length > 0) status = 'completed';
      else if (work || sRuns.length > 0 || onlineInfo) status = 'editing';

      const focusInfo = focusStates?.get(s);
      const guardInfo = guardStates?.get(s);
      seats.push({
        seat_no: s,
        mac_address: reg?.mac_address ?? null,
        ip_address: reg?.ip_address ?? null,
        binding_source: (reg?.binding_source as SeatDashboardItem['binding_source']) ?? null,
        student_nos: presentNos,
        display_names: displayNames,
        absent_nos: absentNos,
        online: Boolean(onlineInfo),
        status,
        run_count: sRuns.length,
        best_duration_s: bestDur,
        best_outcome: completedRuns.length > 0 ? 'completed' : ((lastRun?.outcome as SeatDashboardItem['best_outcome']) ?? null),
        last_run_id: lastRun?.run_id ?? null,
        help_active: Boolean(help),
        help_since: help?.created_at ?? null,
        pending_sync: work?.status === 'pending_sync',
        client_version: cVer,
        version_mismatch: Boolean(cVer && cVer !== cfg.client_version),
        seat_locked: lockedSeatSet.has(s),
        black_screen: blackScreenAll || blackScreenSeatSet.has(s),
        input_locked: inputLockedAll || inputLockedSeatSet.has(s),
        os_guard_active: Boolean(guardInfo?.osGuardActive),
        agent_online: Boolean(agentSeats?.has(s)),
        client_platform: guardInfo?.clientPlatform ?? null,
        focused: onlineInfo ? (focusInfo ? focusInfo.focused : true) : true,
        away_count: focusInfo?.awayCount ?? 0,
      });
    }

    return { seats, help_queue: helpQueue, session, active_unit_id: activeUnitId };
  }

  /**
   * 汇总单个学生的学习档案（TE-16 / 第 5.3 节）
   */
  public buildStudentPortfolio(studentNo: string) {
    const student = this.db.prepare('SELECT * FROM students WHERE student_no = ?').get(studentNo) as
      | Record<string, unknown>
      | undefined;
    if (!student) return null;
    const cls = this.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(String(student.class_id)) as Record<string, unknown>;
    const cfg = this.getConfig();
    const name = this.decryptStudentName(String(student.name_enc));

    const allRuns = this.db
      .prepare('SELECT * FROM run_records ORDER BY started_at DESC')
      .all() as Array<Record<string, unknown>>;
    const myRuns = allRuns.filter((r) => (JSON.parse(String(r.student_nos_json)) as string[]).includes(studentNo));

    const allHelps = this.db.prepare('SELECT * FROM help_records').all() as Array<Record<string, unknown>>;
    const myHelps = allHelps.filter((h) => (JSON.parse(String(h.student_nos_json)) as string[]).includes(studentNo));

    const evalRows = this.db
      .prepare('SELECT * FROM evaluations WHERE student_no = ?')
      .all(studentNo) as Array<Record<string, unknown>>;
    const evalMap = new Map<string, EvaluationRecord>(
      evalRows.map((e) => [
        String(e.unit_id),
        {
          eval_id: String(e.eval_id),
          student_no: String(e.student_no),
          class_id: String(e.class_id),
          unit_id: String(e.unit_id),
          rubric_scores: JSON.parse(String(e.rubric_scores_json)),
          overall_grade: String(e.overall_grade) as EvaluationRecord['overall_grade'],
          comment: String(e.comment),
          teacher_name: String(e.teacher_name),
          updated_at: String(e.updated_at),
        },
      ]),
    );

    const allQuizRows = this.db
      .prepare('SELECT * FROM lesson_quiz_records ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    const myQuizzes = allQuizRows.filter((q) => (JSON.parse(String(q.student_nos_json)) as string[]).includes(studentNo));
    const quizByUnit = new Map<
      string,
      { passed: boolean; correct_count: number; total_count: number; badge_name: string | null; updated_at: string }
    >();
    for (const q of myQuizzes) {
      const uid = String(q.unit_id);
      const prev = quizByUnit.get(uid);
      const passed = Boolean(q.passed);
      const correct = Number(q.correct_count ?? 0);
      const total = Number(q.total_count ?? 0);
      const badgeName = q.badge_name ? String(q.badge_name) : null;
      const updatedAt = String(q.updated_at);
      if (!prev || (passed && !prev.passed) || (passed === prev.passed && correct > prev.correct_count)) {
        quizByUnit.set(uid, { passed, correct_count: correct, total_count: total, badge_name: badgeName, updated_at: updatedAt });
      }
    }

    const helpCountByUnit = new Map<string, number>();
    for (const h of myHelps) {
      const uid = h.unit_id ? String(h.unit_id) : '';
      if (uid) helpCountByUnit.set(uid, (helpCountByUnit.get(uid) ?? 0) + 1);
    }

    const unitIds = new Set<string>([
      ...myRuns.map((r) => String(r.unit_id)),
      ...evalMap.keys(),
      ...quizByUnit.keys(),
    ]);
    const units = Array.from(unitIds).map((uid) => {
      const bundle = getUnitBundle(uid);
      const uRuns = myRuns.filter((r) => String(r.unit_id) === uid);
      const completed = uRuns.filter((r) => r.outcome === 'completed');
      const bestDur = completed.length > 0 ? Math.min(...completed.map((r) => Number(r.duration_s))) : null;
      const bestScore = completed.length > 0 ? Math.max(...completed.map((r) => Number(r.auto_score))) : uRuns.length > 0 ? Math.max(...uRuns.map((r) => Number(r.auto_score))) : null;
      const ev = evalMap.get(uid);
      const qz = quizByUnit.get(uid);
      return {
        unit_id: uid,
        title: bundle?.task.title ?? uid,
        scene_name: bundle ? getSceneFamilyName(bundle.task.scene.scene_id) : '未知场景',
        run_count: uRuns.length,
        help_count: helpCountByUnit.get(uid) ?? 0,
        best_outcome: completed.length > 0 ? 'completed' : uRuns[0] ? String(uRuns[0].outcome) : null,
        best_duration_s: bestDur,
        auto_score_ref: bestScore,
        quiz_passed: Boolean(qz?.passed),
        quiz_correct: qz?.correct_count ?? 0,
        quiz_total: qz?.total_count ?? (bundle?.task.meta.lesson?.quiz.length ?? 0),
        badge_name: qz?.passed ? (qz.badge_name ?? bundle?.task.meta.lesson?.badge.name ?? null) : null,
        teacher_grade: ev?.overall_grade ?? null,
        comment: ev?.comment ?? '',
        rubric_scores: ev?.rubric_scores ?? [],
        rubric_template: bundle?.task.rubric ?? [],
      };
    });

    const earnedBadges = units
      .filter((u) => u.quiz_passed && u.badge_name)
      .map((u) => ({
        unit_id: u.unit_id,
        unit_title: u.title,
        badge_name: u.badge_name!,
        earned_at: quizByUnit.get(u.unit_id)?.updated_at ?? '',
      }));

    const completedUnits = units.filter((u) => u.best_outcome === 'completed').length;
    return {
      school_name: cfg.school_name,
      venue_name: cfg.venue_name,
      student_no: studentNo,
      name,
      class_id: String(cls.class_id),
      class_name: String(cls.name),
      grade: String(cls.grade),
      semester: String(cls.semester),
      archived: Boolean(cls.archived),
      completed_units: completedUnits,
      earned_badges_count: earnedBadges.length,
      earned_badges: earnedBadges,
      total_runs: myRuns.length,
      total_helps: myHelps.length,
      units,
      timeline: [
        ...myRuns.slice(0, 30).map((r) => ({
          kind: 'run' as const,
          id: String(r.run_id),
          unit_id: String(r.unit_id),
          unit_title: getUnitBundle(String(r.unit_id))?.task.title ?? String(r.unit_id),
          t: String(r.started_at),
          seat_no: Number(r.seat_no),
          outcome: String(r.outcome),
          duration_s: Number(r.duration_s),
          auto_score: Number(r.auto_score),
          params: JSON.parse(String(r.params_json)),
        })),
        ...myHelps.map((h) => ({
          kind: 'help' as const,
          id: String(h.help_id),
          unit_id: '',
          unit_title: '举手求助',
          t: String(h.created_at),
          seat_no: Number(h.seat_no),
          outcome: String(h.status),
          duration_s: 0,
          auto_score: 0,
          params: {},
        })),
      ].sort((a, b) => b.t.localeCompare(a.t)),
      generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
  }

  /**
   * 第十一章 / SV-17：脱敏指标统计（不含任何姓名与学号）
   */
  public computeAnonymizedMetrics() {
    const runs = this.db
      .prepare('SELECT session_id, seat_no, unit_id, outcome, duration_s, started_at, load_time_ms, avg_fps FROM run_records ORDER BY started_at ASC')
      .all() as Array<Record<string, unknown>>;
    const helps = this.db.prepare('SELECT session_id, seat_no FROM help_records').all() as Array<Record<string, unknown>>;
    const plans = this.db.prepare('SELECT prep_duration_s FROM lesson_plans').all() as Array<{ prep_duration_s: number }>;
    const sessions = this.db.prepare('SELECT session_id, started_at FROM sessions').all() as Array<{ session_id: string; started_at: string }>;
    const crashes = (this.db.prepare("SELECT COUNT(*) as c FROM telemetry_events WHERE event_type = 'crash'").get() as { c: number }).c;

    const seatKeys = new Set(runs.map((r) => `${r.session_id}:${r.seat_no}`));
    const completedSeatKeys = new Set(runs.filter((r) => r.outcome === 'completed').map((r) => `${r.session_id}:${r.seat_no}`));
    const seatUnitKeys = new Set(runs.map((r) => `${r.session_id}:${r.seat_no}:${r.unit_id}`));

    const loadTimes = runs.map((r) => Number(r.load_time_ms)).filter((v) => Number.isFinite(v) && v > 0);
    const fpsVals = runs.map((r) => Number(r.avg_fps)).filter((v) => Number.isFinite(v) && v > 0);

    // 首个任务完成时间（建议估算：每座首次完成运行距开课时间均值）
    const sesStartMap = new Map(sessions.map((s) => [s.session_id, new Date(s.started_at).getTime()]));
    const firstFinishMin: number[] = [];
    const seenFirst = new Set<string>();
    for (const r of runs) {
      if (r.outcome !== 'completed') continue;
      const k = `${r.session_id}:${r.seat_no}`;
      if (seenFirst.has(k)) continue;
      seenFirst.add(k);
      const st = sesStartMap.get(String(r.session_id));
      const rt = new Date(String(r.started_at)).getTime();
      if (st && rt >= st) {
        firstFinishMin.push(Math.min(40, (rt - st) / 60000));
      }
    }

    const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : 0);

    return {
      privacy_note: '本运行统计报告已自动隐藏全部学生姓名与学号信息',
      generated_at: new Date().toISOString(),
      total_sessions: sessions.length,
      total_runs: runs.length,
      total_helps: helps.length,
      avg_first_completion_min: avg(firstFinishMin),
      avg_helps_per_seat_session: seatKeys.size ? Math.round((helps.length / seatKeys.size) * 100) / 100 : 0,
      class_completion_rate_pct: seatKeys.size ? Math.round((completedSeatKeys.size / seatKeys.size) * 1000) / 10 : 0,
      avg_runs_per_seat_unit: seatUnitKeys.size ? Math.round((runs.length / seatUnitKeys.size) * 100) / 100 : 0,
      avg_prep_duration_min: Math.round((avg(plans.map((p) => p.prep_duration_s)) / 60) * 10) / 10,
      crash_rate_per_100_sessions: sessions.length ? Math.round((crashes / sessions.length) * 10000) / 100 : 0,
      avg_scene_load_time_ms: Math.round(avg(loadTimes)),
      avg_viewport_fps: avg(fpsVals),
    };
  }

  /**
   * SV-18 / IF-30：按学号彻底删除该生花名册、座次、作品、运行记录、求助与档案
   * （若该座为双人同座，仅从 student_nos_json 移除该学号，不破坏同桌数据；若仅该生一人则整条删除！）
   */
  public deleteStudentCompletely(studentNo: string): {
    deleted: boolean;
    removedRuns: number;
    removedWorks: number;
    removedEvals: number;
    removedHelps: number;
  } {
    const exists = Boolean(this.db.prepare('SELECT student_no FROM students WHERE student_no = ?').get(studentNo));
    let touchedRosterOrSeat = exists;
    this.db.exec('BEGIN');
    try {
      // 1. 座次表
      const seatMaps = this.db.prepare('SELECT class_id, seat_no, student_nos_json FROM seat_maps').all() as Array<{
        class_id: string;
        seat_no: number;
        student_nos_json: string;
      }>;
      for (const sm of seatMaps) {
        const nos = JSON.parse(sm.student_nos_json) as string[];
        if (nos.includes(studentNo)) {
          touchedRosterOrSeat = true;
          this.db
            .prepare('UPDATE seat_maps SET student_nos_json = ? WHERE class_id = ? AND seat_no = ?')
            .run(JSON.stringify(nos.filter((n) => n !== studentNo)), sm.class_id, sm.seat_no);
        }
      }

    // 2. 课堂临时调座与缺勤
    const sessions = this.db.prepare('SELECT session_id, temp_seating_json, absent_nos_json FROM sessions').all() as Array<{
      session_id: string;
      temp_seating_json: string;
      absent_nos_json: string;
    }>;
    for (const ses of sessions) {
      const ts = JSON.parse(ses.temp_seating_json || '{}') as Record<string, string[]>;
      let changed = false;
      for (const k of Object.keys(ts)) {
        if (ts[k].includes(studentNo)) {
          ts[k] = ts[k].filter((n) => n !== studentNo);
          changed = true;
        }
      }
      const abs = (JSON.parse(ses.absent_nos_json || '[]') as string[]).filter((n) => n !== studentNo);
      if (changed || ses.absent_nos_json.includes(studentNo)) {
        this.db
          .prepare('UPDATE sessions SET temp_seating_json = ?, absent_nos_json = ? WHERE session_id = ?')
          .run(JSON.stringify(ts), JSON.stringify(abs), ses.session_id);
      }
    }

    // 3. 运行记录
    let removedRuns = 0;
    const runs = this.db.prepare('SELECT run_id, student_nos_json FROM run_records').all() as Array<{
      run_id: string;
      student_nos_json: string;
    }>;
    for (const r of runs) {
      const nos = JSON.parse(r.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        this.db.prepare('DELETE FROM run_records WHERE run_id = ?').run(r.run_id);
      } else {
        this.db.prepare('UPDATE run_records SET student_nos_json = ? WHERE run_id = ?').run(JSON.stringify(remain), r.run_id);
      }
      removedRuns++;
    }

    // 4. 作品与快照
    let removedWorks = 0;
    const works = this.db.prepare('SELECT work_id, student_nos_json FROM works').all() as Array<{
      work_id: string;
      student_nos_json: string;
    }>;
    for (const w of works) {
      const nos = JSON.parse(w.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        this.db.prepare('DELETE FROM works WHERE work_id = ?').run(w.work_id);
      } else {
        this.db.prepare('UPDATE works SET student_nos_json = ? WHERE work_id = ?').run(JSON.stringify(remain), w.work_id);
      }
      removedWorks++;
    }

    const snaps = this.db.prepare('SELECT snapshot_id, student_nos_json FROM work_snapshots').all() as Array<{
      snapshot_id: string;
      student_nos_json: string;
    }>;
    for (const s of snaps) {
      const nos = JSON.parse(s.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        this.db.prepare('DELETE FROM work_snapshots WHERE snapshot_id = ?').run(s.snapshot_id);
      } else {
        this.db.prepare('UPDATE work_snapshots SET student_nos_json = ? WHERE snapshot_id = ?').run(JSON.stringify(remain), s.snapshot_id);
      }
    }

    // 5. 求助记录
    let removedHelps = 0;
    const helps = this.db.prepare('SELECT help_id, student_nos_json FROM help_records').all() as Array<{
      help_id: string;
      student_nos_json: string;
    }>;
    for (const h of helps) {
      const nos = JSON.parse(h.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        this.db.prepare('DELETE FROM help_records WHERE help_id = ?').run(h.help_id);
      } else {
        this.db.prepare('UPDATE help_records SET student_nos_json = ? WHERE help_id = ?').run(JSON.stringify(remain), h.help_id);
      }
      removedHelps++;
    }

    // 5b. 原理测验与徽章记录
    const quizRows = this.db.prepare('SELECT quiz_id, student_nos_json FROM lesson_quiz_records').all() as Array<{
      quiz_id: string;
      student_nos_json: string;
    }>;
    let removedQuizzes = 0;
    for (const q of quizRows) {
      const nos = JSON.parse(q.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        this.db.prepare('DELETE FROM lesson_quiz_records WHERE quiz_id = ?').run(q.quiz_id);
      } else {
        this.db.prepare('UPDATE lesson_quiz_records SET student_nos_json = ? WHERE quiz_id = ?').run(JSON.stringify(remain), q.quiz_id);
      }
      removedQuizzes++;
    }

    // 6. 评价、档案快照与花名册
    const evInfo = this.db.prepare('DELETE FROM evaluations WHERE student_no = ?').run(studentNo);
    const removedEvals = Number(evInfo.changes ?? 0);
    const snapInfo = this.db.prepare('DELETE FROM portfolio_snapshots WHERE student_no = ?').run(studentNo);
    const removedSnaps = Number(snapInfo.changes ?? 0);
    this.db.prepare('DELETE FROM students WHERE student_no = ?').run(studentNo);

    const anyRemoved = touchedRosterOrSeat || removedRuns > 0 || removedWorks > 0 || removedEvals > 0 || removedHelps > 0 || removedQuizzes > 0 || removedSnaps > 0;
    if (anyRemoved) {
      this.logAudit('admin', 'admin', 'delete_student', `已按学号彻底删除 1 名学生的全部数据（本机备份副本随 30 天保留期滚动删除）`);
    }
    this.db.exec('COMMIT');
    return { deleted: anyRemoved, removedRuns, removedWorks, removedEvals, removedHelps };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getSeatRuns(sessionId: string, seatNo: number, unitId: string): RunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM run_records WHERE session_id = ? AND seat_no = ? AND unit_id = ? ORDER BY started_at ASC')
      .all(sessionId, seatNo, unitId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      run_id: String(r.run_id),
      session_id: String(r.session_id),
      seat_no: Number(r.seat_no),
      student_nos: JSON.parse(String(r.student_nos_json)),
      unit_id: String(r.unit_id),
      program: JSON.parse(String(r.program_json)),
      params: JSON.parse(String(r.params_json)),
      weights: r.weights_json ? JSON.parse(String(r.weights_json)) : undefined,
      seed: Number(r.seed),
      started_at: String(r.started_at),
      duration_s: Number(r.duration_s),
      outcome: String(r.outcome) as RunRecord['outcome'],
      error_code: String(r.error_code),
      auto_score: Number(r.auto_score),
      collision_pos: r.collision_pos_json ? JSON.parse(String(r.collision_pos_json)) : null,
      photos_count: Number(r.photos_count),
      events: JSON.parse(String(r.events_json)),
      speed_multiplier: Number(r.speed_multiplier ?? 1),
      load_time_ms: r.load_time_ms ? Number(r.load_time_ms) : undefined,
      avg_fps: r.avg_fps ? Number(r.avg_fps) : undefined,
    }));
  }

  public getSeatQuiz(
    sessionId: string,
    seatNo: number,
    unitId: string,
  ): {
    answers: Record<number, number>;
    correct_count: number;
    total_count: number;
    passed: boolean;
    badge_name: string | null;
    updated_at: string;
  } | null {
    const r = this.db
      .prepare('SELECT * FROM lesson_quiz_records WHERE session_id = ? AND seat_no = ? AND unit_id = ?')
      .get(sessionId, seatNo, unitId) as Record<string, unknown> | undefined;
    if (!r) return null;
    const rawAns = JSON.parse(String(r.answers_json || '{}')) as Record<string, number>;
    const answers: Record<number, number> = {};
    for (const [k, v] of Object.entries(rawAns)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && typeof v === 'number') answers[idx] = v;
    }
    return {
      answers,
      correct_count: Number(r.correct_count ?? 0),
      total_count: Number(r.total_count ?? 0),
      passed: Boolean(r.passed),
      badge_name: r.badge_name ? String(r.badge_name) : null,
      updated_at: String(r.updated_at),
    };
  }

  public upsertSeatQuiz(params: {
    sessionId: string;
    seatNo: number;
    studentNos: string[];
    unitId: string;
    answers: Record<number, number>;
    correctCount: number;
    totalCount: number;
    passed: boolean;
    badgeName: string | null;
  }) {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT quiz_id FROM lesson_quiz_records WHERE session_id = ? AND seat_no = ? AND unit_id = ?')
      .get(params.sessionId, params.seatNo, params.unitId) as { quiz_id: string } | undefined;
    const quizId = existing?.quiz_id ?? `qz_${Date.now()}_${params.seatNo}_${crypto.randomBytes(2).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO lesson_quiz_records (
          quiz_id, session_id, seat_no, student_nos_json, unit_id, answers_json,
          correct_count, total_count, passed, badge_name, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, seat_no, unit_id) DO UPDATE SET
          student_nos_json = excluded.student_nos_json,
          answers_json = excluded.answers_json,
          correct_count = excluded.correct_count,
          total_count = excluded.total_count,
          passed = excluded.passed,
          badge_name = excluded.badge_name,
          updated_at = excluded.updated_at`,
      )
      .run(
        quizId,
        params.sessionId,
        params.seatNo,
        JSON.stringify(params.studentNos),
        params.unitId,
        JSON.stringify(params.answers),
        params.correctCount,
        params.totalCount,
        params.passed ? 1 : 0,
        params.badgeName,
        now,
      );
    return {
      quiz_id: quizId,
      answers: params.answers,
      correct_count: params.correctCount,
      total_count: params.totalCount,
      passed: params.passed,
      badge_name: params.badgeName,
      updated_at: now,
    };
  }

  public getSeatWork(sessionId: string, seatNo: number, unitId: string): WorkRecord | null {
    const w = this.db
      .prepare('SELECT * FROM works WHERE session_id = ? AND seat_no = ? AND unit_id = ?')
      .get(sessionId, seatNo, unitId) as Record<string, unknown> | undefined;
    if (!w) return null;
    return {
      work_id: String(w.work_id),
      session_id: String(w.session_id),
      seat_no: Number(w.seat_no),
      student_nos: JSON.parse(String(w.student_nos_json)),
      unit_id: String(w.unit_id),
      program: JSON.parse(String(w.program_json)),
      params: JSON.parse(String(w.params_json)),
      weights: w.weights_json ? JSON.parse(String(w.weights_json)) : undefined,
      saved_at: String(w.saved_at),
      status: String(w.status) as WorkRecord['status'],
      auto_submitted: Boolean(w.auto_submitted),
    };
  }

  // ============================================================================
  // PRD V2.0 3.2：研学与公办 430 课后双口径离线计次与防重放/防回滚引擎
  // ============================================================================

  private writeMeterGuardFile(): void {
    const cfg = this.getConfig();
    const vCount = (this.db.prepare('SELECT COUNT(*) as c FROM meter_vouchers').get() as { c: number }).c;
    const maxLedgerRow = this.db
      .prepare('SELECT COALESCE(MAX(id), 0) as m, COALESCE((SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1), ?) as h FROM meter_ledger')
      .get('GENESIS') as { m: number; h: string };
    const state = {
      server_serial: cfg.server_serial,
      voucher_count: vCount,
      max_ledger_id: Number(maxLedgerRow.m ?? 0),
      last_entry_hash: String(maxLedgerRow.h ?? 'GENESIS'),
      last_ts: cfg.last_monotonic_ts ?? new Date().toISOString(),
    };
    const sig = signMeterGuardState(state, cfg.master_key_hex);
    try {
      fs.writeFileSync(this.meterGuardPath, JSON.stringify({ state, sig }, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // ignore fs permission edge cases
    }
  }

  public checkAndTouchMonotonicClock(now: Date = new Date()): { ok: true } | { ok: false; code: 'E408'; reason: string } {
    const cfg = this.getConfig();
    if (cfg.meter_security_locked) {
      return { ok: false, code: 'E408', reason: cfg.meter_security_reason || '计次账本或时钟校验异常已锁定' };
    }

    const nowMs = now.getTime();
    if (cfg.last_monotonic_ts) {
      const prevMs = Date.parse(cfg.last_monotonic_ts);
      if (Number.isFinite(prevMs) && nowMs + 10 * 60 * 1000 < prevMs) {
        const reason = `检测到系统时钟回拨（当前 ${now.toISOString()} 早于高水位 ${cfg.last_monotonic_ts}）`;
        this.db
          .prepare('UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ? WHERE id = 1')
          .run(reason);
        this.logAudit('system', 'admin', 'meter_security_alert_E408', reason);
        return { ok: false, code: 'E408', reason };
      }
    }

    const ledgerRows = this.db.prepare('SELECT * FROM meter_ledger ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    let prevHash = 'GENESIS';
    let runningBalance = 0;
    for (const row of ledgerRows) {
      const delta = Number(row.delta_points);
      runningBalance += delta;
      const expected = computeMeterLedgerHash(
        prevHash,
        {
          entry_type: String(row.entry_type),
          delta_points: delta,
          balance_after: Number(row.balance_after),
          billing_mode: row.billing_mode ? String(row.billing_mode) : null,
          class_id: row.class_id ? String(row.class_id) : null,
          session_id: row.session_id ? String(row.session_id) : null,
          seat_no: row.seat_no !== null && row.seat_no !== undefined ? Number(row.seat_no) : null,
          student_key: row.student_key ? String(row.student_key) : null,
          voucher_id: row.voucher_id ? String(row.voucher_id) : null,
          detail: String(row.detail),
          created_at: String(row.created_at),
        },
        cfg.master_key_hex,
      );
      if (String(row.prev_hash) !== prevHash || String(row.entry_hash) !== expected || Number(row.balance_after) !== runningBalance) {
        const reason = `计次账本第 #${row.id} 条校验哈希异常，疑似数据库篡改`;
        this.db
          .prepare('UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ? WHERE id = 1')
          .run(reason);
        this.logAudit('system', 'admin', 'meter_security_alert_E408', reason);
        return { ok: false, code: 'E408', reason };
      }
      prevHash = expected;
    }

    const vCount = (this.db.prepare('SELECT COUNT(*) as c FROM meter_vouchers').get() as { c: number }).c;
    const maxLedgerId = ledgerRows.length > 0 ? Number(ledgerRows[ledgerRows.length - 1].id) : 0;
    if (fs.existsSync(this.meterGuardPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.meterGuardPath, 'utf8')) as {
          state: { server_serial: string; voucher_count: number; max_ledger_id: number; last_entry_hash: string; last_ts: string };
          sig: string;
        };
        const expectedSig = signMeterGuardState(parsed.state, cfg.master_key_hex);
        if (parsed.sig === expectedSig && parsed.state.server_serial === cfg.server_serial) {
          if (vCount < parsed.state.voucher_count || maxLedgerId < parsed.state.max_ledger_id) {
            const reason = `检测到计次账本或已核销点卡发生回滚（当前 ${vCount}/${maxLedgerId} < 历史水位 ${parsed.state.voucher_count}/${parsed.state.max_ledger_id}）`;
            this.db
              .prepare('UPDATE server_config SET meter_security_locked = 1, meter_security_reason = ? WHERE id = 1')
              .run(reason);
            this.logAudit('system', 'admin', 'meter_security_alert_E408', reason);
            return { ok: false, code: 'E408', reason };
          }
        }
      } catch {
        // ignore unreadable external guard
      }
    }

    const nextMono =
      !cfg.last_monotonic_ts || nowMs > Date.parse(cfg.last_monotonic_ts) ? now.toISOString() : cfg.last_monotonic_ts;
    this.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(nextMono);
    if (vCount > 0 || maxLedgerId > 0) {
      this.writeMeterGuardFile();
    }
    return { ok: true };
  }

  private appendMeterLedger(params: {
    entry_type: 'recharge' | 'study_tour_deduct' | 'study_tour_grace_refund' | 'afterschool_430_deduct';
    delta_points: number;
    billing_mode?: MeterBillingMode | null;
    class_id?: string | null;
    session_id?: string | null;
    seat_no?: number | null;
    student_key?: string | null;
    voucher_id?: string | null;
    detail: string;
    created_at?: string;
  }): number {
    const cfg = this.getConfig();
    const last = this.db
      .prepare('SELECT balance_after, entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1')
      .get() as { balance_after: number; entry_hash: string } | undefined;
    const prevHash = last?.entry_hash ?? 'GENESIS';
    const prevBalance = Number(last?.balance_after ?? 0);
    const balanceAfter = prevBalance + params.delta_points;
    const createdAt = params.created_at ?? new Date().toISOString();
    const entryHash = computeMeterLedgerHash(
      prevHash,
      {
        entry_type: params.entry_type,
        delta_points: params.delta_points,
        balance_after: balanceAfter,
        billing_mode: params.billing_mode ?? null,
        class_id: params.class_id ?? null,
        session_id: params.session_id ?? null,
        seat_no: params.seat_no ?? null,
        student_key: params.student_key ?? null,
        voucher_id: params.voucher_id ?? null,
        detail: params.detail,
        created_at: createdAt,
      },
      cfg.master_key_hex,
    );
    this.db
      .prepare(
        `INSERT INTO meter_ledger (
          entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no,
          student_key, voucher_id, detail, prev_hash, entry_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.entry_type,
        params.delta_points,
        balanceAfter,
        params.billing_mode ?? null,
        params.class_id ?? null,
        params.session_id ?? null,
        params.seat_no ?? null,
        params.student_key ?? null,
        params.voucher_id ?? null,
        params.detail,
        prevHash,
        entryHash,
        createdAt,
      );
    this.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(createdAt);
    this.writeMeterGuardFile();
    return balanceAfter;
  }

  public getMeterState() {
    const cfg = this.getConfig();
    const evalLic = this.evaluateCurrentLicense();
    const last = this.db
      .prepare('SELECT balance_after FROM meter_ledger ORDER BY id DESC LIMIT 1')
      .get() as { balance_after: number } | undefined;
    const totals = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN delta_points > 0 AND entry_type = 'recharge' THEN delta_points ELSE 0 END), 0) as recharged,
          COALESCE(SUM(CASE WHEN delta_points < 0 THEN -delta_points ELSE 0 END), 0) as deducted,
          COALESCE(SUM(CASE WHEN entry_type = 'study_tour_grace_refund' THEN delta_points ELSE 0 END), 0) as refunded
         FROM meter_ledger`,
      )
      .get() as { recharged: number; deducted: number; refunded: number };
    const vouchers = this.db
      .prepare('SELECT voucher_id, points, tier_label, imported_at, actor FROM meter_vouchers ORDER BY imported_at DESC')
      .all() as Array<{ voucher_id: string; points: number; tier_label: string | null; imported_at: string; actor: string }>;
    const ledger = this.db
      .prepare('SELECT id, entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, created_at FROM meter_ledger ORDER BY id DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    return {
      meter_enabled: evalLic.meter_enabled,
      balance: Number(last?.balance_after ?? 0),
      total_recharged: Number(totals.recharged ?? 0),
      total_consumed: Math.max(0, Number(totals.deducted ?? 0) - Number(totals.refunded ?? 0)),
      security_locked: cfg.meter_security_locked,
      security_reason: cfg.meter_security_reason,
      vouchers,
      ledger,
    };
  }

  public importVerifiedVoucher(
    voucher: SignedVoucherFile,
    actor: string,
  ): { ok: true; balance: number; points: number; voucher_id: string } | { ok: false; code: 'E407' | 'E408'; reason: string } {
    const integrity = this.checkAndTouchMonotonicClock();
    if (!integrity.ok) return integrity;

    const vHash = hashVoucherId(voucher.payload.voucher_id);
    const exists = this.db.prepare('SELECT voucher_id FROM meter_vouchers WHERE voucher_hash = ?').get(vHash);
    if (exists) {
      this.logAudit(actor, 'admin', 'voucher_replay_blocked', `拦截重复导入点卡：${voucher.payload.voucher_id}`);
      return { ok: false, code: 'E407', reason: `点卡 ${voucher.payload.voucher_id} 已核销使用过，禁止重复充值` };
    }

    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, imported_at, actor) VALUES (?, ?, ?, ?, ?, ?)')
        .run(vHash, voucher.payload.voucher_id, voucher.payload.points, voucher.payload.tier_label, now, actor);
      const balance = this.appendMeterLedger({
        entry_type: 'recharge',
        delta_points: voucher.payload.points,
        voucher_id: voucher.payload.voucher_id,
        detail: `导入离线点卡充值包 ${voucher.payload.voucher_id}（+${voucher.payload.points} 点 · ${voucher.payload.tier_label}）`,
        created_at: now,
      });
      this.db.exec('COMMIT');
      this.logAudit(actor, 'admin', 'import_voucher', `成功导入点卡 ${voucher.payload.voucher_id}，充值 ${voucher.payload.points} 点，当前余额 ${balance} 点`);
      return { ok: true, balance, points: voucher.payload.points, voucher_id: voucher.payload.voucher_id };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public deductStudyTourSeat(
    sessionId: string,
    classId: string,
    seatNo: number,
    studentKey: string,
  ): { ok: true; charged: boolean; balance: number } | { ok: false; code: 'E406' | 'E408'; reason: string } {
    const integrity = this.checkAndTouchMonotonicClock();
    if (!integrity.ok) return integrity;

    const netCharged = this.db
      .prepare(
        `SELECT COALESCE(SUM(delta_points), 0) as s FROM meter_ledger
         WHERE session_id = ? AND seat_no = ? AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')`,
      )
      .get(sessionId, seatNo) as { s: number };
    if (Number(netCharged.s) < 0) {
      return { ok: true, charged: false, balance: this.getMeterState().balance };
    }

    const state = this.getMeterState();
    if (state.balance < 1) {
      return { ok: false, code: 'E406', reason: '离线点数余额不足（0 点），请导入新点卡充值包' };
    }
    const balance = this.appendMeterLedger({
      entry_type: 'study_tour_deduct',
      delta_points: -1,
      billing_mode: 'study_tour',
      class_id: classId,
      session_id: sessionId,
      seat_no: seatNo,
      student_key: studentKey,
      detail: `研学体验模式核销：${String(seatNo).padStart(2, '0')} 号座入座体验（-1 点）`,
    });
    return { ok: true, charged: true, balance };
  }

  public refundStudyTourGraceSeat(sessionId: string, classId: string, seatNo: number): boolean {
    const ses = this.db.prepare('SELECT started_at FROM sessions WHERE session_id = ?').get(sessionId) as
      | { started_at: string }
      | undefined;
    if (!ses) return false;
    const elapsedMs = Date.now() - Date.parse(ses.started_at);
    if (elapsedMs > 10 * 60 * 1000) return false;

    const netCharged = this.db
      .prepare(
        `SELECT COALESCE(SUM(delta_points), 0) as s FROM meter_ledger
         WHERE session_id = ? AND seat_no = ? AND entry_type IN ('study_tour_deduct', 'study_tour_grace_refund')`,
      )
      .get(sessionId, seatNo) as { s: number };
    if (Number(netCharged.s) >= 0) return false;

    this.appendMeterLedger({
      entry_type: 'study_tour_grace_refund',
      delta_points: 1,
      billing_mode: 'study_tour',
      class_id: classId,
      session_id: sessionId,
      seat_no: seatNo,
      detail: `研学 10 分钟内误入退座自动退回：${String(seatNo).padStart(2, '0')} 号座（+1 点）`,
    });
    return true;
  }

  public recordAfterSchoolLesson(
    classId: string,
    sessionId: string,
    studentKey: string,
    seatNo?: number | null,
  ): { ok: true; uncredited_lessons: number; deducted_points: number; balance: number } | { ok: false; code: 'E406' | 'E408'; reason: string } {
    const integrity = this.checkAndTouchMonotonicClock();
    if (!integrity.ok) return integrity;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO afterschool_attendance (class_id, student_no, session_id, credited, created_at)
         VALUES (?, ?, ?, 0, ?)`,
      )
      .run(classId, studentKey, sessionId, now);

    const pendingRows = this.db
      .prepare('SELECT id FROM afterschool_attendance WHERE class_id = ? AND student_no = ? AND credited = 0 ORDER BY id ASC')
      .all(classId, studentKey) as Array<{ id: number }>;

    let deductedPoints = 0;
    let balance = this.getMeterState().balance;
    if (pendingRows.length >= 4) {
      const blocks = Math.floor(pendingRows.length / 4);
      if (balance < blocks) {
        return { ok: false, code: 'E406', reason: `430 课后社团扣点余额不足（需 ${blocks} 点，当前 ${balance} 点）` };
      }
      const consumeIds = pendingRows.slice(0, blocks * 4).map((r) => r.id);
      this.db.exec('BEGIN');
      try {
        for (const id of consumeIds) {
          this.db.prepare('UPDATE afterschool_attendance SET credited = 1 WHERE id = ?').run(id);
        }
        balance = this.appendMeterLedger({
          entry_type: 'afterschool_430_deduct',
          delta_points: -blocks,
          billing_mode: 'afterschool_430',
          class_id: classId,
          session_id: sessionId,
          seat_no: seatNo ?? null,
          student_key: studentKey,
          detail: `公办 430 课后社团核销：学员 ${studentKey} 累计满 ${blocks * 4} 节有效课时（-${blocks} 点）`,
          created_at: now,
        });
        deductedPoints = blocks;
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }

    const remain = (
      this.db
        .prepare('SELECT COUNT(*) as c FROM afterschool_attendance WHERE class_id = ? AND student_no = ? AND credited = 0')
        .get(classId, studentKey) as { c: number }
    ).c;
    return { ok: true, uncredited_lessons: remain, deducted_points: deductedPoints, balance };
  }
}
