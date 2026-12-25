import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  APP_VERSION,
  formatErrorMessage,
  MAX_STUDENT_SEATS,
  maxOpenParamsForLevel,
  normalizeLocale,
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
  type GradeExportRow,
} from '../exports.js';
import { apiError, normalizeClientIp, type ServerContext, type WsClient } from '../context.js';

export function registerAuthRoutes(app: FastifyInstance, ctx: ServerContext) {
  const {
    db,
    cloudControl,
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

  // ============================================================================
  // IF-03 教师登录 & IF-20 管理员登录与首次设置向导
  // ============================================================================
  const getRemainLockSec = (u: Record<string, unknown>, nowMs: number): number | null => {
    if (!u.locked_until) return null;
    const dtMs = new Date(String(u.locked_until)).getTime();
    if (Number.isFinite(dtMs) && dtMs > nowMs) {
      return Math.max(1, Math.ceil((dtMs - nowMs) / 1000));
    }
    return null;
  };

  // P2-11 / P3：在 SQLite BEGIN IMMEDIATE 事务内原子重读并累计错密次数，杜绝并发错密登录覆盖计数
  const recordPasswordFailureAtomic = (uid: string, nowMs = Date.now()) =>
    db.writeTransaction(() => {
      const fresh = db.db
        .prepare('SELECT failed_attempts, locked_until FROM users WHERE uid = ?')
        .get(uid) as { failed_attempts: number; locked_until: string | null } | undefined;
      if (!fresh) {
        return { alreadyLocked: false, locked: false, fails: 1, remainingAttempts: 4, retryAfterS: 0 };
      }
      if (fresh.locked_until) {
        const dtMs = new Date(String(fresh.locked_until)).getTime();
        if (Number.isFinite(dtMs) && dtMs > nowMs) {
          return {
            alreadyLocked: true,
            locked: true,
            fails: 5,
            remainingAttempts: 0,
            retryAfterS: Math.max(1, Math.ceil((dtMs - nowMs) / 1000)),
          };
        }
      }
      const fails = Number(fresh.failed_attempts ?? 0) + 1;
      const isNowLocked = fails >= 5;
      const lockDurationS = 300;
      const lockedUntil = isNowLocked ? new Date(nowMs + lockDurationS * 1000).toISOString() : null;
      db.db
        .prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE uid = ?')
        .run(isNowLocked ? 0 : fails, lockedUntil, uid);
      return {
        alreadyLocked: false,
        locked: isNowLocked,
        fails,
        remainingAttempts: Math.max(0, 5 - fails),
        retryAfterS: isNowLocked ? lockDurationS : 0,
      };
    });

  app.post('/api/v1/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as { username?: unknown; password?: unknown; role?: 'teacher' | 'admin' };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const fetchUser = (uname: string) =>
      db.db
        .prepare('SELECT * FROM users WHERE username = ?')
        .get(uname) as Record<string, unknown> | undefined;

    const canAuthLocally = (u: Record<string, unknown>, nowMs: number): boolean => {
      if (!u.active || (body.role && u.role !== body.role)) return false;
      if (getRemainLockSec(u, nowMs) !== null) return false;
      return verifyPassword(password, String(u.password_hash));
    };

    const issueLoginSuccess = (u: Record<string, unknown>) => {
      db.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?').run(String(u.uid));
      const cfg = db.getConfig();
      const token = createAuthToken(
        {
          uid: String(u.uid),
          username: String(u.username),
          role: String(u.role) as 'teacher' | 'admin',
          displayName: String(u.display_name),
          tv: Number(u.token_version ?? 1),
        },
        cfg.token_secret_hex,
      );
      db.logAudit(String(u.username), String(u.role), 'login_success', `${u.display_name} 登录成功`);
      return {
        ok: true,
        token,
        user: {
          uid: u.uid,
          username: u.username,
          role: u.role,
          display_name: u.display_name,
        },
        setup_completed: cfg.setup_completed,
        has_valid_license: Boolean(db.getCurrentLicense()),
      };
    };

    const nowMs = Date.now();
    let user = fetchUser(username);
    if (user && canAuthLocally(user, nowMs)) {
      return issueLoginSuccess(user);
    }

    const lockedUntilMs = user?.locked_until ? Date.parse(String(user.locked_until)) : Number.NaN;
    const isLocallyLocked = Boolean(user && Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs);

    const canSyncHqTeacher =
      Boolean(username) &&
      Boolean(password) &&
      !isLocallyLocked &&
      body.role !== 'admin' &&
      (!user || user.role === 'teacher') &&
      cloudControl.isConfigured();
    if (canSyncHqTeacher && (await cloudControl.syncForTeacherLogin())) {
      user = fetchUser(username);
      if (user && canAuthLocally(user, Date.now())) {
        return issueLoginSuccess(user);
      }
    }

    if (!user || !user.active || (body.role && user.role !== body.role)) {
      return apiError(reply, 401, 'E107', 'staff');
    }

    const failRes = recordPasswordFailureAtomic(String(user.uid), Date.now());
    if (failRes.alreadyLocked) {
      return apiError(reply, 423, 'E107', 'staff', undefined, {
        locked: true,
        remaining_attempts: 0,
        retry_after_s: failRes.retryAfterS,
      });
    }
    db.logAudit(
      username,
      String(user.role),
      'login_failed',
      failRes.locked ? '连续输错 5 次锁定 5 分钟' : `密码错误（第 ${failRes.fails} 次）`,
    );
    if (failRes.locked) {
      return apiError(reply, 423, 'E107', 'staff', undefined, {
        locked: true,
        remaining_attempts: 0,
        retry_after_s: failRes.retryAfterS,
      });
    }
    return apiError(reply, 401, 'E107', 'staff', undefined, {
      locked: false,
      remaining_attempts: failRes.remainingAttempts,
    });
  });

  app.post('/api/v1/auth/change-password', { preHandler: requireRole(['teacher', 'admin']) }, async (req, reply) => {
    const body = (req.body ?? {}) as { old_password?: unknown; new_password?: unknown };
    if (
      typeof body.old_password !== 'string' ||
      typeof body.new_password !== 'string' ||
      !body.old_password ||
      body.new_password.length < 6
    ) {
      return reply.code(400).send({ ok: false, message: '新密码至少 6 位' });
    }
    const u = db.db.prepare('SELECT * FROM users WHERE uid = ?').get(req.authUser!.uid) as Record<string, unknown>;
    const remainSec = getRemainLockSec(u, Date.now());
    if (remainSec !== null) {
      return apiError(reply, 423, 'E107', 'staff', undefined, {
        locked: true,
        remaining_attempts: 0,
        retry_after_s: remainSec,
      });
    }
    if (!verifyPassword(body.old_password, String(u.password_hash))) {
      const failRes = recordPasswordFailureAtomic(String(u.uid), Date.now());
      db.logAudit(
        req.authUser!.username,
        req.authUser!.role,
        'change_password_failed',
        failRes.locked ? '改密连续输错旧密码 5 次锁定 5 分钟' : `改密旧密码错误（第 ${failRes.fails} 次）`,
      );
      if (failRes.locked) {
        return apiError(reply, 423, 'E107', 'staff', undefined, {
          locked: true,
          remaining_attempts: 0,
          retry_after_s: failRes.retryAfterS,
        });
      }
      return reply.code(400).send({
        ok: false,
        code: 'INVALID_CURRENT_PASSWORD',
        message: '当前密码不正确',
        locked: false,
        remaining_attempts: failRes.remainingAttempts,
      });
    }
    const nextTv = Number(u.token_version ?? 1) + 1;
    db.db
      .prepare('UPDATE users SET password_hash = ?, token_version = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE uid = ?')
      .run(hashPassword(body.new_password), nextTv, new Date().toISOString(), req.authUser!.uid);
    // P1-13：立即断开该账号存量旧 WebSocket 连接
    ctx.closeSocketsForUser(req.authUser!.uid, 'Password changed');
    const cfg = db.getConfig();
    // P1-3：对齐 Rust 返回最新 token_version 签发的令牌，避免改密后当前会话立刻 401
    const token = createAuthToken(
      {
        uid: String(u.uid),
        username: String(u.username),
        role: String(u.role) as 'teacher' | 'admin',
        displayName: String(u.display_name),
        tv: nextTv,
      },
      cfg.token_secret_hex,
    );
    db.logAudit(req.authUser!.username, req.authUser!.role, 'change_password', '修改本人登录密码');
    return { ok: true, token };
  });

  // IF-20 首次设置向导（SV-02）
  app.post('/api/v1/admin/setup-wizard', async (req, reply) => {
    const body = (req.body ?? {}) as {
      initial_password?: unknown;
      new_admin_password?: unknown;
      school_name?: unknown;
      venue_name?: unknown;
      network_address?: unknown;
      license_json?: unknown;
    };
    const cfg = db.getConfig();

    // P2-11：已完成初始化后，先验 admin Bearer 鉴权（未认证返 401、非管理员返 403），再查管理员锁定状态，防止未认证探测锁定态
    if (cfg.setup_completed) {
      const authResult = await requireRole(['admin'])(req, reply);
      if (reply.sent) return authResult;
    }

    const adminRow = db.db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as Record<string, unknown> | undefined;
    if (!adminRow || !adminRow.active) {
      return apiError(reply, 403, 'E107', 'staff');
    }

    // 初始化前后均强制校验锁定状态，彻底封堵首次初始化 OTP 与管理员密码爆破
    const remainSec = getRemainLockSec(adminRow, Date.now());
    if (remainSec !== null) {
      return reply.code(423).send({
        ok: false,
        code: 'E107',
        message: `账号已临时锁定，请 ${remainSec} 秒后重试`,
        locked: true,
        remaining_attempts: 0,
        retry_after_s: remainSec,
      });
    }

    // 校验一次性初始密码（或当前管理员密码），失败原子计入锁定次数
    const initialPassword = typeof body.initial_password === 'string' ? body.initial_password : '';
    if (!initialPassword || !verifyPassword(initialPassword, String(adminRow.password_hash))) {
      const failRes = recordPasswordFailureAtomic(String(adminRow.uid), Date.now());
      db.logAudit(
        String(adminRow.username),
        'admin',
        'setup_wizard_failed',
        failRes.locked ? '设置向导连续输错 5 次锁定 5 分钟' : `设置向导密码错误（第 ${failRes.fails} 次）`,
      );
      if (failRes.locked) {
        return apiError(reply, 423, 'E107', 'staff', undefined, {
          locked: true,
          remaining_attempts: 0,
          retry_after_s: failRes.retryAfterS,
        });
      }
      if (cfg.setup_completed) {
        return reply.code(400).send({
          ok: false,
          code: 'INVALID_CURRENT_PASSWORD',
          message: '当前管理员密码不正确',
          locked: false,
          remaining_attempts: failRes.remainingAttempts,
        });
      }
      return apiError(reply, 401, 'E107', 'staff', undefined, {
        locked: false,
        remaining_attempts: failRes.remainingAttempts,
      });
    }
    db.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE uid = ?').run(String(adminRow.uid));
    const schoolName = typeof body.school_name === 'string' ? body.school_name.trim() : '';
    const venueName = typeof body.venue_name === 'string' ? body.venue_name.trim() : '';
    if (!schoolName || !venueName) {
      return reply.code(400).send({ ok: false, message: '请填写学校名称与教学场地' });
    }
    const newPass = typeof body.new_admin_password === 'string' ? body.new_admin_password.trim() : '';
    if (db.productionMode && !cfg.setup_completed) {
      if (!newPass || newPass.length < 8) {
        return reply.code(400).send({ ok: false, message: '正式版首次初始化请设置至少 8 位管理员新密码' });
      }
      if (newPass === initialPassword) {
        return reply.code(400).send({ ok: false, message: '管理员新密码不能与出厂一次性初始密码相同' });
      }
    } else if (newPass && newPass.length < 6) {
      return reply.code(400).send({ ok: false, message: '管理员新密码至少 6 位' });
    }

    let licenseLocale: string | null = null;
    if (body.license_json) {
      const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();
      // 首次初始化向导严格仅认编译内嵌厂商根公钥（db.publicKeyPem）
      const v = verifySignedLicenseFile(body.license_json, cfg.server_serial, db.publicKeyPem, expectedRegion);
      if (!v.ok) {
        return apiError(reply, 400, v.code, 'staff', undefined, { detail: v.reason });
      }
      licenseLocale = normalizeLocale(v.license.payload.locale);
      db.db.prepare('UPDATE licenses SET is_current = 0').run();
      db.db
        .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
        .run(v.license.payload.license_id, JSON.stringify(v.raw), new Date().toISOString());
    }

    const now = new Date().toISOString();
    let tokenVersion = Number(adminRow.token_version ?? 1);
    if (newPass) {
      tokenVersion += 1;
      db.db
        .prepare('UPDATE users SET password_hash = ?, token_version = ?, updated_at = ? WHERE uid = ?')
        .run(hashPassword(newPass), tokenVersion, now, String(adminRow.uid));
      ctx.closeSocketsForUser(String(adminRow.uid), 'Password changed');
    }
    const networkAddress =
      typeof body.network_address === 'string' && body.network_address.trim()
        ? body.network_address.trim()
        : cfg.network_address.trim();
    db.db
      .prepare(
        `UPDATE server_config
         SET school_name = ?, venue_name = ?, network_address = ?, setup_completed = 1, initial_admin_otp = NULL,
             default_locale = COALESCE(?, default_locale)
         WHERE id = 1`,
      )
      .run(schoolName, venueName, networkAddress, licenseLocale);
    db.clearFirstRunPasswordFile();

    db.logAudit('admin', 'admin', 'setup_wizard', `完成首次设置向导：${schoolName} · ${venueName}`);
    const token = createAuthToken(
      {
        uid: String(adminRow.uid),
        username: String(adminRow.username),
        role: 'admin',
        displayName: String(adminRow.display_name),
        tv: tokenVersion,
      },
      cfg.token_secret_hex,
    );
    return {
      ok: true,
      token,
      setup_completed: true,
      has_valid_license: Boolean(db.getCurrentLicense()),
      master_key_fingerprint: cfg.master_key_hex.slice(0, 12) + '…',
    };
  });

}
