import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  APP_VERSION,
  formatErrorMessage,
  MAX_STUDENT_SEATS,
  maxOpenParamsForLevel,
  TrainingJobRequestSchema,
  type ClassroomPushEvent,
  type DifficultyLevel,
  type LessonPlanUnitConfig,
  type MeterBillingMode,
} from '@yq-edu/shared';
import {
  ALL_UNITS,
  canSwitchUnitToScene,
  COURSE_PACK_CATALOG,
  CURRICULUM_FRAMEWORK,
  getSceneDefinition,
  getSceneFamilyName,
  getSemesterPlanTemplate,
  getTrainedReplay,
  getUnitBundle,
  SCENE_DEFINITIONS,
  SECONDARY_SIM_TRACKS,
  SEMESTER_PLAN_TEMPLATES,
  VIRTUAL_ROBOT_SPECS,
} from '@yq-edu/curriculum';
import {
  createAuthToken,
  hashPassword,
  verifyAuthToken,
  verifyPassword,
  verifySignedCoursePackFile,
  verifySignedLicenseFile,
  verifySignedUpdatePackFile,
  verifySignedVoucherFile,
} from '../crypto.js';
import { DEMO_SCHOOL_OPTIONS } from '../db.js';
import { getLanIpAddresses } from '../discovery.js';
import {
  buildCertificatesPrintableHtml,
  buildContentDisposition,
  buildDiagnosticZip,
  buildGradesCsv,
  buildGradesXlsx,
  buildLabPolicyKitZip,
  buildMeterStatementCsv,
  buildMeterStatementPrintableHtml,
  buildPortfolioPrintableHtml,
  buildRosterTemplateXlsx,
  buildSemesterSyllabusHtml,
  escapeCsvCell,
  parseRosterXlsx,
  validateLabPolicyServerUrl,
  type GradeExportRow,
} from '../exports.js';
import { BackupRestoreInProgressError, isSafeBackupFilename } from '../db/backup.js';
import { apiError, getRequestClientIp, normalizeClientIp, type ServerContext, type WsClient } from '../context.js';
import { DEFAULT_OFFICIAL_HQ_API_URL, validateHqApiUrl } from '../cloud-control.js';

const TelemetryPayloadSchema = z
  .object({
    seat_no: z.number().int().min(1).max(MAX_STUDENT_SEATS).nullable().optional(),
    event_type: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._:-]+$/),
    value_num: z.number().finite().nullable().optional(),
    detail: z.string().max(512).nullable().optional(),
  })
  .strict();

export function registerAdminRoutes(app: FastifyInstance, ctx: ServerContext) {
  const {
    db,
    wsClients,
    activeSeatClaims,
    runningSeatsBySession,
    focusStateBySession,
    guardStateBySession,
    classCodeFailures,
    getOnlineAgentSeats,
    getOnlineSeatsMap,
    safeWsSend,
    broadcastToStudents,
    broadcastToAgents,
    broadcastDashboard,
    broadcastToShowcaseAndTeachers,
    requireRole,
    getEffectiveSeatStudents,
    buildUnitContextForSession,
    buildDiscoveryPayload,
  } = ctx;

  // P3：遥测上报每 IP 滑动窗口限流（60 秒 60 次）与表行上限保护（默认 50,000 行）
  const telemetryRateLimits = new Map<string, { count: number; windowStart: number }>();
  const TELEMETRY_WINDOW_MS = 60_000;
  const TELEMETRY_MAX_PER_WINDOW = 60;
  const TELEMETRY_MAX_TRACKED_IPS = 2048;

  const checkTelemetryRateLimit = (
    ip: string,
    nowMs = Date.now(),
  ): { allowed: true } | { allowed: false; retryAfterS: number } => {
    for (const [k, v] of telemetryRateLimits.entries()) {
      if (nowMs - v.windowStart >= TELEMETRY_WINDOW_MS) {
        telemetryRateLimits.delete(k);
      }
    }
    const existing = telemetryRateLimits.get(ip);
    if (!existing || nowMs - existing.windowStart >= TELEMETRY_WINDOW_MS) {
      while (telemetryRateLimits.size >= TELEMETRY_MAX_TRACKED_IPS) {
        const oldest = telemetryRateLimits.keys().next().value;
        if (oldest === undefined) break;
        telemetryRateLimits.delete(oldest);
      }
      telemetryRateLimits.set(ip, { count: 1, windowStart: nowMs });
      return { allowed: true };
    }
    if (existing.count >= TELEMETRY_MAX_PER_WINDOW) {
      return {
        allowed: false,
        retryAfterS: Math.max(1, Math.ceil((TELEMETRY_WINDOW_MS - (nowMs - existing.windowStart)) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true };
  };

  // ============================================================================
  // IF-16 授权文件、课程包与更新包离线导入（含 SV-15 升级前备份与自动回滚）
  // ============================================================================
  app.post('/api/v1/admin/license/import', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    let rawJson: unknown = req.body;
    if (req.isMultipart()) {
      const f = await req.file();
      if (!f) return reply.code(400).send({ ok: false, message: '缺少文件' });
      try {
        rawJson = JSON.parse((await f.toBuffer()).toString('utf8'));
      } catch {
        return apiError(reply, 400, 'E401', 'staff');
      }
    } else if (typeof rawJson === 'object' && rawJson !== null && 'sample_filename' in rawJson) {
      if (db.productionMode) {
        return reply.code(403).send({ ok: false, message: '正式商业版请上传元企科技签发的正式离线授权文件' });
      }
      const safe = path.basename(String((rawJson as { sample_filename: string }).sample_filename));
      const full = path.join(db.sampleDir, safe);
      if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例授权文件不存在' });
      rawJson = JSON.parse(fs.readFileSync(full, 'utf8'));
    }

    const cfg = db.getConfig();
    const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();
    const res = verifySignedLicenseFile(rawJson, cfg.server_serial, db.getTrustedPublicKeys(), expectedRegion);
    if (!res.ok) {
      db.logAudit(req.authUser!.username, 'admin', 'import_license_failed', `${res.code}: ${res.reason}`);
      return apiError(reply, 400, res.code, 'staff', undefined, { detail: res.reason });
    }

    db.applyVerifiedLicense(res.license, res.raw);

    db.logAudit(
      req.authUser!.username,
      'admin',
      'import_license',
      `成功导入授权 ${res.license.payload.license_id}（${res.license.payload.student_seats} 席位，${res.license.payload.packs.length} 个课程包）`,
    );
    return { ok: true, license: res.license.payload };
  });

  app.post('/api/v1/admin/license/apply-online', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const res = await ctx.cloudControl.submitLicenseApplication(
      (req.body ?? {}) as Record<string, unknown>,
      req.authUser!.username,
    );
    return reply.code(res.status).send(res.data);
  });

  app.get('/api/v1/admin/license/apply-status', { preHandler: requireRole(['admin', 'teacher']) }, async () => {
    return ctx.cloudControl.getLicenseApplicationStatus();
  });

  app.get('/api/v1/admin/cloud-config', { preHandler: requireRole(['admin', 'teacher']) }, async () => {
    const cfg = db.getConfig();
    return {
      ok: true,
      default_hq_api_url: DEFAULT_OFFICIAL_HQ_API_URL,
      server_serial: cfg.server_serial,
      ...ctx.cloudControl.getConfigSummary(),
      cloud_policy: ctx.cloudControl.getState(),
    };
  });

  app.put('/api/v1/admin/cloud-config', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      hq_api_url?: string | null;
      hq_sync_enabled?: boolean;
      hq_device_secret?: string | null;
      clear_secret?: boolean;
      sync_now?: boolean;
    };
    const currentSummary = ctx.cloudControl.getConfigSummary();
    let normalizedUrl: string | null | undefined = undefined;
    if (body.hq_api_url !== undefined) {
      if (body.hq_api_url === null || String(body.hq_api_url).trim() === '') {
        normalizedUrl = '';
      } else {
        const checked = validateHqApiUrl(String(body.hq_api_url), db.productionMode);
        if (!checked.ok) {
          return reply.code(400).send({ ok: false, message: checked.message });
        }
        normalizedUrl = checked.url;
      }
    }
    // P0-3：总部远程锁机（cloud_locked=1）期间，严禁篡改 hq_api_url 或关闭云同步以绕过 E410
    if (ctx.cloudControl.getState().locked) {
      const changingUrl = normalizedUrl !== undefined && normalizedUrl !== currentSummary.hq_api_url;
      const disablingSync = body.hq_sync_enabled === false;
      if (changingUrl || disablingSync) {
        return apiError(reply, 403, 'E410', 'staff', undefined, {
          detail: '当前处于总部远程锁定状态，锁定期间禁止修改总部地址或关闭联网同步',
        });
      }
    }
    db.updateCloudConfig({
      hq_api_url: normalizedUrl,
      hq_sync_enabled: body.hq_sync_enabled,
      hq_device_secret: body.hq_device_secret,
      clear_secret: Boolean(body.clear_secret),
    });
    const summary = ctx.cloudControl.getConfigSummary();
    db.logAudit(
      req.authUser!.username,
      'admin',
      'update_cloud_config',
      `更新官网云控配置（启用：${summary.hq_sync_enabled ? '是' : '否'}，地址：${summary.hq_api_url || '未配置'}，密钥：${body.clear_secret ? '已清除' : body.hq_device_secret?.trim() ? '已更新' : summary.has_device_secret ? '保持' : '未配置'}）`,
    );
    const syncResult = body.sync_now
      ? await ctx.cloudControl.syncWithHq({ silent: false, actor: req.authUser!.username, role: 'admin' })
      : null;
    return {
      ok: true,
      default_hq_api_url: DEFAULT_OFFICIAL_HQ_API_URL,
      ...ctx.cloudControl.getConfigSummary(),
      cloud_policy: ctx.cloudControl.getState(),
      sync_result: syncResult,
    };
  });

  app.post('/api/v1/admin/packs/import', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    let rawJson: unknown = req.body;
    if (req.isMultipart()) {
      const f = await req.file();
      if (!f) return reply.code(400).send({ ok: false, message: '缺少文件' });
      try {
        rawJson = JSON.parse((await f.toBuffer()).toString('utf8'));
      } catch {
        return apiError(reply, 400, 'E401', 'staff');
      }
    } else if (typeof rawJson === 'object' && rawJson !== null && 'sample_filename' in rawJson) {
      if (db.productionMode) {
        return reply.code(403).send({ ok: false, message: '正式商业版请上传正版离线课程包或更新包文件' });
      }
      const safe = path.basename(String((rawJson as { sample_filename: string }).sample_filename));
      const full = path.join(db.sampleDir, safe);
      if (!fs.existsSync(full)) return reply.code(404).send({ ok: false, message: '示例授权文件不存在' });
      rawJson = JSON.parse(fs.readFileSync(full, 'utf8'));
    }

    const cfg = db.getConfig();
    const fmt = (rawJson as Record<string, unknown>)?.format;

    if (fmt === 'yq-update-pack-v1') {
      const lic = db.getCurrentLicense()?.payload ?? null;
      const check = verifySignedUpdatePackFile(rawJson, cfg.server_version, lic, db.publicKeyPem);
      if (!check.ok) {
        db.logAudit(req.authUser!.username, 'admin', 'import_update_failed', `${check.code}: ${check.reason}`);
        return apiError(reply, 400, check.code, 'staff', undefined, { detail: check.reason });
      }
      // SV-15：先自动加密备份再升级，失败自动回滚并提示 E404
      let preBak: ReturnType<typeof db.createEncryptedBackup>;
      try {
        preBak = db.createEncryptedBackup('pre_upgrade');
      } catch (err) {
        if (err instanceof BackupRestoreInProgressError) {
          return reply.code(409).send({ ok: false, code: 'RESTORE_IN_PROGRESS', message: err.message });
        }
        throw err;
      }
      const prevVer = cfg.server_version;
      const prevClientVer = cfg.client_version;
      const prevCur = cfg.curriculum_version_label;
      try {
        if (check.update.payload.simulate_failure) {
          throw new Error('模拟升级校验异常：触发自动回滚');
        }
        db.db
          .prepare('UPDATE server_config SET server_version = ?, client_version = ?, curriculum_version_label = ? WHERE id = 1')
          .run(
            check.update.payload.version,
            check.update.payload.client_version,
            check.update.payload.curriculum_version_label,
          );
        const activeSessionRunning = Boolean(db.db.prepare("SELECT 1 FROM sessions WHERE status = 'active' LIMIT 1").get());
        db.logAudit(req.authUser!.username, 'admin', 'import_update', `成功升级至 ${check.update.payload.version}（已先备份 ${preBak.filename}）`);
        return {
          ok: true,
          kind: 'update',
          update: check.update.payload,
          backup_filename: preBak.filename,
          deferred_until_class_end: activeSessionRunning,
        };
      } catch {
        db.db
          .prepare('UPDATE server_config SET server_version = ?, client_version = ?, curriculum_version_label = ? WHERE id = 1')
          .run(prevVer, prevClientVer, prevCur);
        db.logAudit(req.authUser!.username, 'admin', 'upgrade_rollback', `升级失败已自动回滚至 ${prevVer}（E404）`);
        return apiError(reply, 500, 'E404', 'staff', undefined, {
          rolled_back_to: prevVer,
          backup_filename: preBak.filename,
        });
      }
    }

    // 默认按课程包校验导入
    const check = verifySignedCoursePackFile(rawJson, cfg.runtime_version, db.publicKeyPem);
    if (!check.ok) {
      db.logAudit(req.authUser!.username, 'admin', 'import_pack_failed', `${check.code}: ${check.reason}`);
      return apiError(reply, 400, check.code, 'staff', undefined, { detail: check.reason });
    }
    const m = check.pack.manifest;
    db.db
      .prepare(
        `INSERT INTO installed_packs (pack_id, version, manifest_json, imported_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(pack_id) DO UPDATE SET version = excluded.version, manifest_json = excluded.manifest_json, imported_at = excluded.imported_at`,
      )
      .run(m.pack_id, m.version, JSON.stringify(m), new Date().toISOString());
    const isAuthorized = db.getAuthorizedPackIds().has(m.pack_id);
    db.logAudit(req.authUser!.username, 'admin', 'import_pack', `导入课程包 ${m.name} (${m.version})，授权状态：${isAuthorized ? '已开通' : '待导入授权'}`);
    return {
      ok: true,
      kind: 'course_pack',
      manifest: m,
      authorized: isAuthorized,
      note: isAuthorized ? '课程包已开通，教师端立即可选用。' : '课程包文件已导入，但当前学校授权尚未开通此包，导入对应授权后即可解锁使用。',
    };
  });

  // ============================================================================
  // IF-22 教师账号管理（受授权教师账号数控制 E108）
  // ============================================================================
  app.get('/api/v1/admin/teachers', { preHandler: requireRole(['admin']) }, async () => {
    const rows = db.db
      .prepare("SELECT uid, username, display_name, active, failed_attempts, locked_until, created_at, updated_at FROM users WHERE role = 'teacher' ORDER BY created_at ASC")
      .all();
    const lic = db.getCurrentLicense();
    return { ok: true, teachers: rows, max_accounts: lic?.payload.teacher_accounts ?? 1 };
  });

  app.post('/api/v1/admin/teachers', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { username?: string; display_name?: string; password?: string };
    const username = body.username?.trim() ?? '';
    const displayName = body.display_name?.trim() ?? '';
    if (!username || !displayName || !body.password || body.password.length < 6) {
      return reply.code(400).send({ ok: false, message: '请填写账号、姓名与至少 6 位密码' });
    }
    const lic = db.getCurrentLicense();
    const maxAcc = lic?.payload.teacher_accounts ?? 1;
    const pwdHash = hashPassword(body.password);
    const outcome = db.writeTransaction((): { ok: true; uid: string } | { ok: false; status: number; code?: 'E108'; message?: string } => {
      const activeCount = (db.db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher' AND active = 1").get() as { c: number }).c;
      if (activeCount >= maxAcc) {
        return { ok: false, status: 403, code: 'E108' };
      }
      const dup = db.db.prepare('SELECT uid FROM users WHERE username = ?').get(username);
      if (dup) return { ok: false, status: 409, message: '该登录账号已存在' };
      const now = new Date().toISOString();
      const uid = `usr_t_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      db.db
        .prepare("INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?, ?, ?, 'teacher', ?, 1, ?, ?)")
        .run(uid, username, displayName, pwdHash, now, now);
      return { ok: true, uid };
    });
    if (!outcome.ok) {
      if (outcome.code === 'E108') return apiError(reply, 403, 'E108', 'staff');
      return reply.code(outcome.status).send({ ok: false, message: outcome.message });
    }
    db.logAudit(req.authUser!.username, 'admin', 'create_teacher', `创建教师账号：${username}`);
    return { ok: true, uid: outcome.uid };
  });

  app.patch('/api/v1/admin/teachers/:uid', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const { uid } = req.params as { uid: string };
    const body = (req.body ?? {}) as { active?: boolean; reset_password?: string };
    if (body.reset_password !== undefined && body.reset_password !== '' && body.reset_password.length < 6) {
      return reply.code(400).send({ ok: false, message: '密码至少 6 位' });
    }
    const lic = db.getCurrentLicense();
    const maxAcc = lic?.payload.teacher_accounts ?? 1;
    const pwdHash = body.reset_password ? hashPassword(body.reset_password) : null;
    const now = new Date().toISOString();
    const outcome = db.writeTransaction((): { ok: true; disconnectReason?: string } | { ok: false; status: number; code?: 'E108'; message?: string } => {
      const targetTeacher = db.db.prepare("SELECT uid FROM users WHERE uid = ? AND role = 'teacher'").get(uid);
      if (!targetTeacher) return { ok: false, status: 404, message: '教师账号不存在' };
      if (body.active === true) {
        const activeCount = (db.db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher' AND active = 1 AND uid != ?").get(uid) as { c: number }).c;
        if (activeCount >= maxAcc) return { ok: false, status: 403, code: 'E108' };
      }
      let disconnectReason: string | undefined;
      if (typeof body.active === 'boolean') {
        db.db
          .prepare("UPDATE users SET active = ?, token_version = token_version + ?, updated_at = ? WHERE uid = ? AND role = 'teacher'")
          .run(body.active ? 1 : 0, body.active ? 0 : 1, now, uid);
        if (!body.active) disconnectReason = 'Account disabled';
      }
      if (pwdHash) {
        db.db
          .prepare(
            "UPDATE users SET password_hash = ?, token_version = token_version + 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE uid = ? AND role = 'teacher'",
          )
          .run(pwdHash, now, uid);
        disconnectReason = 'Password reset by admin';
      }
      return { ok: true, disconnectReason };
    });
    if (!outcome.ok) {
      if (outcome.code === 'E108') return apiError(reply, 403, 'E108', 'staff');
      return reply.code(outcome.status).send({ ok: false, message: outcome.message });
    }
    if (outcome.disconnectReason) {
      ctx.closeSocketsForUser(uid, outcome.disconnectReason);
    }
    db.logAudit(req.authUser!.username, 'admin', 'update_teacher', `更新教师账号 ${uid}`);
    return { ok: true };
  });

  // ============================================================================
  // IF-21 纯浏览器机位与固定 IP 映射登记 + 机房认座模式开关（PRD V2.0 2.1）
  // ============================================================================
  app.get('/api/v1/admin/seats', { preHandler: requireRole(['admin', 'teacher']) }, async () => {
    const cfg = db.getConfig();
    const rows = db.db.prepare('SELECT * FROM seat_registry ORDER BY seat_no ASC').all() as Array<Record<string, unknown>>;
    const onlineAgents = Array.from(getOnlineAgentSeats()).sort((a, b) => a - b);
    return {
      ok: true,
      server_client_version: cfg.client_version,
      seat_capacity: db.getSeatCapacity(),
      lab_seat_claim_mode: cfg.lab_seat_claim_mode,
      online_agents_count: onlineAgents.length,
      online_agent_seats: onlineAgents,
      seats: rows.map((r) => ({
        ...r,
        ip_address: r.ip_address ?? null,
        device_token: r.device_token ? '已绑定浏览器' : null,
        binding_source: r.binding_source ?? (r.ip_address ? 'ip' : r.mac_address ? 'mac' : 'browser'),
        cache_synced: Boolean(r.cache_synced),
        agent_online: onlineAgents.includes(Number(r.seat_no)),
        version_mismatch: false,
      })),
    };
  });

  /**
   * 方案 2：一键下载 Windows 原生 Kiosk / 组策略 / 还原卡母盘策略包（ZIP，动态注入校内服务器地址）
   */
  app.get('/api/v1/admin/lab-policy-kit', { preHandler: requireRole(['admin', 'teacher'], { allowQueryToken: true }) }, async (req, reply) => {
    const cfg = db.getConfig();
    const q = req.query as { server_url?: string };
    const lanIps = getLanIpAddresses();
    const rawUrl =
      (q.server_url || '').trim() ||
      (cfg.network_address && !cfg.network_address.includes('127.0.0.1') ? cfg.network_address : '') ||
      (lanIps[0] ? `http://${lanIps[0]}:8780` : cfg.network_address || 'http://127.0.0.1:8780');
    const urlCheck = validateLabPolicyServerUrl(rawUrl);
    if (!urlCheck.ok) {
      return reply.code(400).send({ ok: false, message: urlCheck.message });
    }
    const defaultUrl = urlCheck.url;

    const candidateDirs = [
      path.resolve(process.cwd(), 'deploy/windows'),
      path.resolve(process.cwd(), '../../deploy/windows'),
    ];
    const policyDir = candidateDirs.find((d) => fs.existsSync(d));
    const kitFiles: Record<string, string> = {};
    const expectedFiles = [
      'apply-lab-policy.ps1',
      'revert-lab-policy.ps1',
      'verify-lab-policy.ps1',
      'kiosk-shell-launcher.xml',
      'README.md',
    ];
    if (policyDir) {
      for (const fname of expectedFiles) {
        const full = path.join(policyDir, fname);
        if (fs.existsSync(full)) {
          kitFiles[fname] = fs.readFileSync(full, 'utf8');
        }
      }
    }
    if (Object.keys(kitFiles).length === 0) {
      kitFiles['README.md'] =
        `# YQ Arena Windows 机房系统级策略包\n\n校内服务器地址：${defaultUrl}\n\n请将仓库 deploy/windows/ 目录下的策略脚本随客户端安装包一同下发至学生机房母盘。\n`;
    }

    const zipBuf = await buildLabPolicyKitZip({
      serverUrl: defaultUrl,
      schoolName: cfg.school_name,
      venueName: cfg.venue_name,
      files: kitFiles,
    });
    db.logAudit(req.authUser!.username, req.authUser!.role, 'download_lab_policy_kit', `下载 Windows 机房系统级策略部署包（服务器地址 ${defaultUrl}）`);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', 'attachment; filename="YQ-Arena-OS-Windows-Lab-Policy-Kit.zip"')
      .send(zipBuf);
  });

  app.post('/api/v1/admin/lab-claim-mode', { preHandler: requireRole(['admin', 'teacher']) }, async (req) => {
    const body = (req.body ?? {}) as { enabled?: boolean };
    const enabled = Boolean(body.enabled);
    db.db.prepare('UPDATE server_config SET lab_seat_claim_mode = ? WHERE id = 1').run(enabled ? 1 : 0);
    db.logAudit(req.authUser!.username, req.authUser!.role, 'toggle_lab_claim_mode', `${enabled ? '开启' : '关闭'}机房浏览器认座模式`);
    return { ok: true, lab_seat_claim_mode: enabled };
  });

  app.post('/api/v1/admin/seats/batch-ip', { preHandler: requireRole(['admin', 'teacher']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { ip_prefix?: string; start_host?: number; count?: number };
    const prefix = (body.ip_prefix ?? '192.168.10.').trim();
    const startHost = Number(body.start_host ?? 101);
    const count = Number(body.count ?? db.getSeatCapacity());
    const prefixMatch = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.$/.exec(prefix);
    if (
      !prefixMatch ||
      Number(prefixMatch[1]) > 255 ||
      Number(prefixMatch[2]) > 255 ||
      Number(prefixMatch[3]) > 255
    ) {
      return reply.code(400).send({ ok: false, message: '网段前缀格式应如 192.168.10.（每段需为 0–255）' });
    }
    if (!Number.isInteger(startHost) || startHost < 1 || startHost > 250 || !Number.isInteger(count) || count < 1 || count > MAX_STUDENT_SEATS || startHost + count - 1 > 254) {
      return reply.code(400).send({ ok: false, message: `起始主机号与座位数量超出 IPv4 网段范围（最多 ${MAX_STUDENT_SEATS} 席）` });
    }
    const now = new Date().toISOString();
    const clientVer = db.getConfig().client_version;
    const upsert = db.db.prepare(
      `INSERT INTO seat_registry (seat_no, ip_address, binding_source, label, last_seen_at, client_version, cache_synced)
       VALUES (?, ?, 'ip', ?, ?, ?, 1)
       ON CONFLICT(seat_no) DO UPDATE SET
         ip_address = excluded.ip_address,
         binding_source = 'ip',
         last_seen_at = excluded.last_seen_at`,
    );
    db.writeTransaction(() => {
      for (let i = 1; i <= count; i++) {
        upsert.run(i, `${prefix}${startHost + i - 1}`, `${String(i).padStart(2, '0')} 号机位`, now, clientVer);
      }
    });
    db.logAudit(req.authUser!.username, req.authUser!.role, 'batch_ip_seats', `一键按固定 IP 段生成 1–${count} 号机位（${prefix}${startHost}~${startHost + count - 1}）`);
    return { ok: true, count, range: `${prefix}${startHost} ~ ${prefix}${startHost + count - 1}` };
  });

  app.put('/api/v1/admin/seats', { preHandler: requireRole(['admin', 'teacher']) }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      seat_no?: number;
      ip_address?: string | null;
      mac_address?: string | null;
      label?: string;
      clear_browser_token?: boolean;
      batch?: Array<{ seat_no: number; ip_address?: string | null; mac_address?: string | null; label?: string }>;
    };
    const now = new Date().toISOString();
    const upsert = db.db.prepare(
      `INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(seat_no) DO UPDATE SET
         mac_address = COALESCE(excluded.mac_address, seat_registry.mac_address),
         ip_address = excluded.ip_address,
         binding_source = excluded.binding_source,
         label = COALESCE(?, seat_registry.label)`,
    );
    const items =
      body.batch ??
      (body.seat_no !== undefined
        ? [{ seat_no: body.seat_no, ip_address: body.ip_address ?? null, mac_address: body.mac_address ?? null, label: body.label }]
        : []);
    if (items.length === 0) {
      return reply.code(400).send({ ok: false, message: '请提供有效的机位登记信息' });
    }
    for (const it of items) {
      const sno = Number(it.seat_no);
      if (!Number.isInteger(sno) || sno < 1 || sno > MAX_STUDENT_SEATS) {
        return reply.code(400).send({ ok: false, message: `无效座位号：${String(it.seat_no)}（应为 1–${MAX_STUDENT_SEATS} 整数）` });
      }
    }
    const clientVer = db.getConfig().client_version;
    try {
      db.writeTransaction(() => {
        for (const it of items) {
          const sno = Number(it.seat_no);
          const mac = it.mac_address !== undefined ? String(it.mac_address ?? '').trim().toUpperCase() : null;
          const ip = it.ip_address !== undefined ? String(it.ip_address ?? '').trim() : null;
          const source = ip ? 'ip' : mac ? 'mac' : 'browser';
          const explicitLabel = it.label !== undefined ? String(it.label).trim() : null;
          upsert.run(sno, mac || null, ip || null, source, explicitLabel ?? `${String(sno).padStart(2, '0')} 号机位`, now, clientVer, explicitLabel);
          if (body.clear_browser_token) {
            db.db.prepare('UPDATE seat_registry SET device_token = NULL WHERE seat_no = ?').run(sno);
          }
        }
      });
    } catch {
      return reply.code(409).send({ ok: false, message: '网卡地址或 IP 已被其他机位登记' });
    }
    db.logAudit(req.authUser!.username, req.authUser!.role, 'update_seat_registry', `更新 ${items.length} 条机位 IP/MAC 登记`);
    return { ok: true };
  });

  app.get('/api/v1/admin/seats/export', { preHandler: requireRole(['admin', 'teacher'], { allowQueryToken: true }) }, async (_req, reply) => {
    const rows = db.db.prepare('SELECT seat_no, ip_address, mac_address, binding_source, label, client_version FROM seat_registry ORDER BY seat_no ASC').all() as Array<Record<string, unknown>>;
    const csv =
      '\uFEFF' +
      [
        '座位号,固定内网IP,认座方式,网卡MAC地址(可选),备注,版本',
        ...rows.map((r) => [r.seat_no, r.ip_address ?? '', r.binding_source ?? 'ip', r.mac_address ?? '', r.label ?? '', r.client_version ?? ''].map(escapeCsvCell).join(',')),
      ].join('\r\n');
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="seat_registry.csv"');
    return reply.send(Buffer.from(csv, 'utf8'));
  });

  // ============================================================================
  // IF-17 备份、密钥导出与恢复（AES-256-GCM，30 天滚动保留 SV-10）
  // ============================================================================
  app.get('/api/v1/admin/backups', { preHandler: requireRole(['admin', 'teacher']) }, async () => {
    const rows = db.db.prepare('SELECT * FROM backups ORDER BY created_at DESC').all();
    return { ok: true, backups: rows, retention_days: 30 };
  });

  app.post('/api/v1/admin/backups', { preHandler: requireRole(['admin', 'teacher']) }, async (req, reply) => {
    try {
      const b = db.createEncryptedBackup('manual');
      db.logAudit(req.authUser!.username, req.authUser!.role, 'create_backup', `手动创建加密备份 ${b.filename}`);
      return { ok: true, backup: b };
    } catch (err) {
      if (err instanceof BackupRestoreInProgressError) {
        return reply.code(409).send({ ok: false, code: 'RESTORE_IN_PROGRESS', message: err.message });
      }
      throw err;
    }
  });

  app.get('/api/v1/admin/backups/:filename/download', { preHandler: requireRole(['admin'], { allowQueryToken: true }) }, async (req, reply) => {
    const { filename } = req.params as { filename: string };
    if (!isSafeBackupFilename(filename)) {
      return reply.code(400).send({ ok: false, message: '仅允许下载合法的 .yqbak 加密备份文件' });
    }
    const full = path.join(db.backupDir, filename);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      return reply.code(404).send({ ok: false, message: '备份文件不存在' });
    }
    db.logAudit(req.authUser!.username, req.authUser!.role, 'export_backup', `导出加密备份至 U 盘：${filename}`);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', buildContentDisposition(filename));
    return reply.send(fs.readFileSync(full));
  });

  app.get('/api/v1/admin/master-key/export', { preHandler: requireRole(['admin'], { allowQueryToken: true }) }, async (req, reply) => {
    const cfg = db.getConfig();
    db.logAudit(req.authUser!.username, req.authUser!.role, 'export_master_key', '导出数据库加密主密钥备份');
    const payload = JSON.stringify(
      {
        format: 'yq-master-key-v1',
        server_serial: cfg.server_serial,
        exported_at: new Date().toISOString(),
        master_key_hex: cfg.master_key_hex,
        warning: '请妥善保存在离线 U 盘或保险柜中，换机恢复加密备份时必须使用此密钥。',
      },
      null,
      2,
    );
    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header('Content-Disposition', buildContentDisposition(`yq_master_key_${cfg.server_serial}.json`));
    return reply.send(Buffer.from(payload, 'utf8'));
  });

  app.post('/api/v1/admin/backups/restore', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    // P0-3：总部远程锁机（E410）期间禁止通过恢复旧备份清除 cloud_locked=1
    if (ctx.cloudControl.getState().locked) {
      return apiError(reply, 403, 'E410', 'staff', undefined, {
        detail: '当前处于总部远程锁定状态，锁定期间禁止执行加密备份恢复',
      });
    }
    try {
      let blob: Buffer | null = null;
      let keyHex: string | undefined;
      if (req.isMultipart()) {
        const parts = req.parts();
        for await (const part of parts) {
          if (part.type === 'file') blob = await part.toBuffer();
          else if (part.fieldname === 'master_key_hex') keyHex = String(part.value || '').trim() || undefined;
        }
      } else {
        const b = (req.body ?? {}) as { filename?: string; base64?: string; master_key_hex?: string };
        keyHex = b.master_key_hex;
        if (b.filename) {
          if (!isSafeBackupFilename(b.filename)) {
            return reply.code(400).send({ ok: false, message: '备份文件名不合法' });
          }
          const full = path.join(db.backupDir, b.filename);
          if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
            return reply.code(404).send({ ok: false, message: '备份文件不存在' });
          }
          blob = fs.readFileSync(full);
        } else if (b.base64) {
          blob = Buffer.from(b.base64, 'base64');
        }
      }
      if (!blob) return reply.code(400).send({ ok: false, message: '请提供 .yqbak 加密备份文件' });
      db.restoreFromEncryptedBackup(blob, keyHex);
      ctx.clearAllRuntimeState();
      ctx.closeAllSockets('Database restored');
      ctx.cloudControl.reloadFromDb();
      db.logAudit(req.authUser!.username, req.authUser!.role, 'restore_backup', '从加密备份成功恢复数据库');
      return { ok: true, message: '数据库已成功恢复' };
    } catch (err) {
      if (err instanceof BackupRestoreInProgressError) {
        return reply.code(409).send({ ok: false, code: err.code, message: err.message });
      }
      const msg = err instanceof Error ? err.message : '密钥或文件无效';
      if (msg.includes('E410')) {
        return apiError(reply, 403, 'E410', 'staff', undefined, { detail: msg });
      }
      if (msg.includes('E408')) {
        return apiError(reply, 403, 'E408', 'staff', undefined, { detail: msg });
      }
      return reply.code(400).send({ ok: false, message: `恢复失败：${msg}` });
    }
  });

  // ============================================================================
  // IF-18 诊断包（严格脱敏，不含学生姓名、学号与作品 SV-12）
  // ============================================================================
  app.get('/api/v1/admin/diagnostics', { preHandler: requireRole(['admin', 'teacher'], { allowQueryToken: true }) }, async (req, reply) => {
    const cfg = db.getConfig();
    const lic = db.getCurrentLicense()?.payload ?? null;
    const logs = db.db.prepare('SELECT id, actor, role, action, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 500').all() as Array<Record<string, unknown>>;
    const seats = db.db.prepare('SELECT seat_no, mac_address, client_version FROM seat_registry ORDER BY seat_no ASC').all() as Array<{
      seat_no: number;
      mac_address: string | null;
      client_version: string | null;
    }>;
    const forbidden = db.getAllStudentSensitiveStrings();
    const zipBuf = await buildDiagnosticZip({
      serverInfo: {
        server_serial: cfg.server_serial,
        server_version: cfg.server_version,
        runtime_version: cfg.runtime_version,
        client_version: cfg.client_version,
        curriculum_version_label: cfg.curriculum_version_label,
        venue_name: cfg.venue_name,
        node_version: process.version,
        platform: process.platform,
        uptime_s: Math.round(process.uptime()),
        memory_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      },
      licenseSummary: lic
        ? {
            license_id: lic.license_id,
            tier: lic.tier,
            student_seats: lic.student_seats,
            teacher_accounts: lic.teacher_accounts,
            packs: lic.packs.map((p) => p.pack_id),
            service_end_date: lic.service_end_date,
          }
        : null,
      metricsSummary: db.computeAnonymizedMetrics(),
      auditLogs: logs,
      seatStatuses: seats,
      forbiddenStrings: forbidden,
    });
    db.logAudit(req.authUser!.username, req.authUser!.role, 'export_diagnostics', '导出脱敏诊断包 (.zip)');
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', buildContentDisposition(`yq_diagnostics_${cfg.server_serial}.zip`));
    return reply.send(zipBuf);
  });

  // ============================================================================
  // IF-24 远程支持开关（临时开启，留记录 SV-13，严格仅管理员可操作）
  // ============================================================================
  app.post('/api/v1/admin/remote-support', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { enabled: boolean; duration_hours?: number; purpose?: string };
    const now = new Date().toISOString();
    if (body.enabled) {
      const lic = db.getCurrentLicense()?.payload ?? null;
      const today = now.slice(0, 10);
      if (lic && lic.service_end_date < today) {
        return apiError(reply, 403, 'E403', 'staff');
      }
    }
    const rawHours = Number(body.duration_hours ?? 2);
    const hours = Number.isFinite(rawHours) ? Math.max(1, Math.min(24, rawHours)) : 2;
    const expiresAt = body.enabled ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null;
    const purpose = body.enabled ? (body.purpose?.trim() || '经学校书面/口头同意的故障排查') : null;
    db.db
      .prepare('UPDATE server_config SET remote_support_enabled = ?, remote_support_expires_at = ?, remote_support_purpose = ? WHERE id = 1')
      .run(body.enabled ? 1 : 0, expiresAt, purpose);
    db.db
      .prepare('INSERT INTO remote_support_logs (action, actor, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(body.enabled ? 'enable' : 'disable', req.authUser!.username, purpose, expiresAt, now);
    db.logAudit(req.authUser!.username, req.authUser!.role, 'remote_support', body.enabled ? `临时开启远程支持 ${hours} 小时（${purpose}）` : '关闭远程支持通道');
    return { ok: true, enabled: body.enabled, expires_at: expiresAt, purpose };
  });

  app.get('/api/v1/admin/logs', { preHandler: requireRole(['admin', 'teacher']) }, async () => {
    const auditLogs = db.db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all();
    const remoteLogs = db.db.prepare('SELECT * FROM remote_support_logs ORDER BY id DESC LIMIT 50').all();
    return { ok: true, retention_months: 6, audit_logs: auditLogs, remote_support_logs: remoteLogs };
  });

  // ============================================================================
  // IF-29 脱敏指标统计与导出（SV-17）
  // ============================================================================
  app.get('/api/v1/admin/metrics', { preHandler: requireRole(['admin', 'teacher'], { allowQueryToken: true }) }, async (req, reply) => {
    const download = (req.query as { download?: string }).download === '1';
    const data = db.computeAnonymizedMetrics();
    if (download) {
      db.logAudit(req.authUser!.username, req.authUser!.role, 'export_metrics', '导出脱敏运行与教学指标 JSON');
      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="yq_metrics_anonymized.json"');
      return reply.send(Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
    }
    return { ok: true, metrics: data };
  });

  // ============================================================================
  // IF-30 按学生彻底删除数据（SV-18：转出或毕业删除，严格仅管理员可操作）
  // ============================================================================
  app.delete('/api/v1/admin/students/:studentNo', { preHandler: requireRole(['admin']) }, async (req, reply) => {
    const { studentNo } = req.params as { studentNo: string };
    const result = db.deleteStudentCompletely(studentNo.trim(), req.authUser!.username, req.authUser!.role);
    if (!result.deleted) {
      return reply.code(404).send({ ok: false, message: '未找到该学号对应的学生记录' });
    }
    return {
      ok: true,
      ...result,
      backup_note: '数据库中已无该学号及关联作品、记录与档案；本机加密备份中的副本将随 30 天保留期滚动删除。',
    };
  });

  // 检索学号与班级以执行删除
  app.get('/api/v1/admin/students/search', { preHandler: requireRole(['admin', 'teacher']) }, async (req) => {
    const kw = ((req.query as { q?: string }).q ?? '').trim();
    const rows = db.db
      .prepare('SELECT s.student_no, s.name_enc, s.class_id, c.name as class_name, c.semester FROM students s JOIN classes c ON s.class_id = c.class_id ORDER BY s.student_no ASC')
      .all() as Array<Record<string, unknown>>;
    const list = rows
      .map((r) => ({
        student_no: String(r.student_no),
        name: db.decryptStudentName(String(r.name_enc)),
        class_id: String(r.class_id),
        class_name: String(r.class_name),
        semester: String(r.semester),
      }))
      .filter((x) => !kw || x.student_no.includes(kw) || x.name.includes(kw) || x.class_name.includes(kw));
    return { ok: true, students: list };
  });

  // 遥测上报（崩溃/加载/帧率，严格限制负载大小、字段白名单、每 IP 速率限制与表行数上限）
  app.post('/api/v1/telemetry', { bodyLimit: 4096 }, async (req, reply) => {
    const clientIp = getRequestClientIp(req) || 'unknown';
    const rl = checkTelemetryRateLimit(clientIp);
    if (!rl.allowed) {
      return reply.code(429).send({
        ok: false,
        code: 'E106',
        message: '遥测上报频率过高，请稍后再试',
        retry_after_s: rl.retryAfterS,
      });
    }
    const parsed = TelemetryPayloadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, message: '遥测数据格式无效或超出长度限制' });
    }
    const { seat_no, event_type, value_num, detail } = parsed.data;
    const rawCap = Number(process.env.YQ_MAX_TELEMETRY_ROWS ?? 50_000);
    const maxRows = Number.isInteger(rawCap) && rawCap >= 10 ? rawCap : 50_000;
    db.writeTransaction(() => {
      db.db
        .prepare('INSERT INTO telemetry_events (seat_no, event_type, value_num, detail, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(seat_no ?? null, event_type, value_num ?? null, detail ?? null, new Date().toISOString());
      const cutoffRow = db.db
        .prepare('SELECT id FROM telemetry_events ORDER BY id DESC LIMIT 1 OFFSET ?')
        .get(maxRows - 1) as { id: number } | undefined;
      if (cutoffRow) {
        db.db.prepare('DELETE FROM telemetry_events WHERE id < ?').run(cutoffRow.id);
      }
    });
    return { ok: true };
  });

  // ============================================================================
  // IF-31 训练任务队列（二期预留接口：一期仅定义契约与 Schema，不实现）
  // ============================================================================
  app.post('/api/v1/training/jobs', async (req, reply) => {
    const parsed = TrainingJobRequestSchema.safeParse(req.body);
    return reply.code(501).send({
      ok: false,
      code: 'PHASE2_RESERVED',
      interface: 'IF-31',
      message: '训练任务队列为二期（职教实训室/高校实验室训练服务器）预留接口，一期暂未实现。',
      schema_valid: parsed.success,
    });
  });
}
