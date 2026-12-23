import crypto from 'node:crypto';
import { verifyCanonical, verifySignedLicenseFile, verifySignedTeacherRoster } from './crypto.js';
import type { ArenaDatabase } from './db.js';

export const DEFAULT_OFFICIAL_HQ_API_URL = 'https://edu.arena.yuanqee.cn/master/api/v1';

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function isPrivateOrLoopbackHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 dotted-quad check (WHATWG URL normalizes decimal/octal/hex IPv4 into dotted-quad)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    return isPrivateIpv4Octets(a, b);
  }

  // IPv6 loopback / unspecified / link-local / ULA / IPv4-mapped IPv6
  if (host.includes(':')) {
    const compact = host.split('%')[0];
    if (
      compact === '::1' ||
      compact === '::' ||
      compact === '0:0:0:0:0:0:0:1' ||
      compact === '0:0:0:0:0:0:0:0'
    ) {
      return true;
    }
    if (/^fe[89ab][0-9a-f]:/i.test(compact) || /^f[cd][0-9a-f]{2}:/i.test(compact)) {
      return true;
    }
    // IPv4-mapped IPv6 in dotted form: ::ffff:127.0.0.1
    const v4MappedDotted = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(compact);
    if (v4MappedDotted) {
      return isPrivateIpv4Octets(Number(v4MappedDotted[1]), Number(v4MappedDotted[2]));
    }
    // IPv4-mapped IPv6 in normalized hex form from WHATWG URL: ::ffff:7f00:1
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(compact);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
  }

  return false;
}

export function validateHqApiUrl(
  rawUrl: string,
  productionMode: boolean,
): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return { ok: false, message: '官网总部总控地址包含空白或控制字符' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: '官网总部总控地址格式不正确，请填写有效的 http:// 或 https:// 地址' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '官网总部总控地址仅允许使用 http:// 或 https:// 协议' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: '官网总部总控地址不允许包含内嵌账号密码凭据' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, message: '官网总部总控地址不允许包含查询参数或片段' };
  }

  const allowInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL === '1';
  if (productionMode && !allowInsecure) {
    if (parsed.protocol !== 'https:') {
      return { ok: false, message: '正式生产模式要求总部总控地址必须使用 HTTPS（https://）' };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, message: '正式生产模式禁止将总部总控地址指向本机回环、私网或内网域名' };
    }
  }

  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

export function verifyHqPublicKeySignature(
  pem: string,
  sigB64: unknown,
  rootPublicKeyPem: string,
): boolean {
  if (typeof sigB64 !== 'string' || !sigB64.trim()) return false;
  const cleanPem = pem.trim();
  const cleanSig = sigB64.trim();
  try {
    const rawOk = crypto.verify(
      null,
      Buffer.from(cleanPem, 'utf8'),
      rootPublicKeyPem,
      Buffer.from(cleanSig, 'base64'),
    );
    if (rawOk) return true;
  } catch {
    // fall through to canonical JSON check
  }
  return verifyCanonical({ hq_public_key_pem: cleanPem }, cleanSig, rootPublicKeyPem);
}

export interface CloudPolicyState {
  hq_connected: boolean;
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
}

export interface CloudConfigSummary {
  hq_api_url: string;
  hq_sync_enabled: boolean;
  has_device_secret: boolean;
  device_secret_hint: string | null;
  has_hq_public_key: boolean;
  source: 'db' | 'env' | 'none';
}

export interface CloudSyncResult {
  ok: true;
  hq_connected: boolean;
  registered: boolean;
  synced_at: string;
  message: string;
  executed_commands: Array<{ command_id: string; command_type: string; status: string; message: string }>;
  license_updated: boolean;
  teachers_changed: number;
  cloud_policy: CloudPolicyState;
  hq_data: Record<string, unknown> | null;
}

export interface CloudControlHooks {
  onLockdownActivated?: (reason: string) => void;
  onPolicyChanged?: () => void;
}

export function createCloudControlClient(
  db: ArenaDatabase,
  getOnlineSeatsCount: () => number,
  hooks?: CloudControlHooks,
) {
  const persisted = db.getPersistedCloudPolicy();
  const state: CloudPolicyState = {
    hq_connected: false,
    registered: persisted.registered,
    locked: persisted.locked,
    lock_reason: persisted.lock_reason,
    announcement: persisted.announcement,
    synced_at: persisted.synced_at,
    last_command_ack: persisted.last_command_ack,
  };
  let loginSyncCooldownUntil = 0;
  let inflightLoginSync: Promise<boolean> | null = null;

  const persistState = () => {
    try {
      db.savePersistedCloudPolicy({
        registered: state.registered,
        locked: state.locked,
        lock_reason: state.lock_reason,
        announcement: state.announcement,
        synced_at: state.synced_at,
        last_command_ack: state.last_command_ack,
      });
    } catch {
      // ignore if db momentarily closed during backup restore
    }
  };

  const getEffectiveConnection = () => {
    const cfg = db.getCloudConfig();
    return {
      ...cfg,
      configured: Boolean(cfg.hq_sync_enabled && cfg.hq_api_url),
    };
  };

  const getConfigSummary = (): CloudConfigSummary => {
    const cfg = db.getCloudConfig();
    return {
      hq_api_url: cfg.hq_api_url,
      hq_sync_enabled: cfg.hq_sync_enabled,
      has_device_secret: cfg.has_device_secret,
      device_secret_hint: cfg.device_secret_hint,
      has_hq_public_key: cfg.has_hq_public_key,
      source: cfg.source,
    };
  };

  const buildSignedHeaders = (
    method: string,
    apiPath: string,
    serverSerial: string,
    secret: string | null,
  ): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (secret) {
      const ts = String(Math.floor(Date.now() / 1000));
      const nonce = crypto.randomBytes(12).toString('hex');
      const canonical = `${method.toUpperCase()}\n${apiPath}\n${ts}\n${nonce}\n${serverSerial.toUpperCase()}`;
      const sig = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
      headers['X-YQ-Timestamp'] = ts;
      headers['X-YQ-Nonce'] = nonce;
      headers['X-YQ-Signature'] = sig;
    }
    return headers;
  };

  const ackRemoteCommand = async (
    hqBase: string,
    serverSerial: string,
    secret: string | null,
    commandId: string,
    status: 'acked' | 'failed',
    message: string,
    timeoutMs = 4000,
  ) => {
    try {
      const apiPath = `/api/v1/online/commands/${encodeURIComponent(commandId)}/ack`;
      await fetch(`${hqBase}/online/commands/${encodeURIComponent(commandId)}/ack`, {
        method: 'POST',
        headers: buildSignedHeaders('POST', apiPath, serverSerial, secret),
        body: JSON.stringify({ server_serial: serverSerial, status, message }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      // Ignore transient network errors; next heartbeat will retry if needed
    }
  };

  const syncWithHq = async (opts?: {
    silent?: boolean;
    actor?: string;
    role?: 'teacher' | 'admin' | 'system';
    timeoutMs?: number;
  }): Promise<CloudSyncResult> => {
    const conn = getEffectiveConnection();
    const executed: Array<{ command_id: string; command_type: string; status: string; message: string }> = [];
    const timeoutMs = opts?.timeoutMs ?? 5000;
    if (!conn.hq_sync_enabled) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: '当前处于纯离线模式，已关闭联网同步总部（继续使用本机缓存授权）',
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
    if (!conn.hq_api_url) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: '尚未配置官网总部总控端地址，当前使用本机离线授权',
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }

    const cfg = db.getConfig();
    const urlCheck = validateHqApiUrl(conn.hq_api_url, db.productionMode);
    if (!urlCheck.ok) {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: urlCheck.message,
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
    const hqBase = urlCheck.url;
    const installedSignature = db.getCurrentLicense()?.signature ?? '';
    const onlineSeats = getOnlineSeatsCount();
    const wasLocked = state.locked;
    let licenseUpdated = false;
    let teachersSyncedByCmd = false;
    let teachersChanged = 0;

    try {
      const resp = await fetch(`${hqBase}/online/heartbeat`, {
        method: 'POST',
        headers: buildSignedHeaders('POST', '/api/v1/online/heartbeat', cfg.server_serial, conn.device_secret_plain),
        body: JSON.stringify({
          server_serial: cfg.server_serial,
          client_version: cfg.client_version,
          online_seats: onlineSeats,
          school_name: cfg.school_name,
          silent: Boolean(opts?.silent),
          installed_license_signature: installedSignature,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      const now = String(data.synced_at ?? new Date().toISOString());

      if (!resp.ok || data.ok === false) {
        state.hq_connected = true;
        state.registered = Boolean(data.registered);
        state.synced_at = now;
        persistState();
        return {
          ok: true,
          hq_connected: true,
          registered: state.registered,
          synced_at: now,
          message: String(data.message ?? '总部授权中心未找到本机序列号档案'),
          executed_commands: executed,
          license_updated: false,
          teachers_changed: 0,
          cloud_policy: { ...state },
          hq_data: data,
        };
      }

      // 固定经总部认证返回的验签公钥（生产模式严防未签名私网/HTTP 注入与静默替换已固定公钥）
      if (typeof data.hq_public_key_pem === 'string' && data.hq_public_key_pem.includes('BEGIN PUBLIC KEY')) {
        const incomingPem = data.hq_public_key_pem.trim();
        const existingPem = db.getPinnedHqPublicKeyPem();
        const allowInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL === '1';
        const hasValidRootSig = verifyHqPublicKeySignature(incomingPem, data.hq_public_key_sig, db.publicKeyPem);
        let isSecurePublicHq = false;
        try {
          const parsedBase = new URL(hqBase);
          isSecurePublicHq = parsedBase.protocol === 'https:' && !isPrivateOrLoopbackHost(parsedBase.hostname);
        } catch {
          isSecurePublicHq = false;
        }

        if (db.productionMode) {
          if (!allowInsecure && !isSecurePublicHq && !hasValidRootSig) {
            db.logAudit('hq_cloud', 'system', 'hq_public_key_rejected', '生产模式拒绝来自非 HTTPS 或私网地址的未签名总部公钥');
          } else if (existingPem && existingPem !== incomingPem && !hasValidRootSig) {
            db.logAudit('hq_cloud', 'system', 'hq_public_key_rotation_rejected', '拒绝未经厂商根私钥签名的总部公钥替换');
          } else if (existingPem !== incomingPem) {
            db.updateCloudConfig({ hq_public_key_pem: incomingPem });
          }
        } else if (existingPem !== incomingPem) {
          db.updateCloudConfig({ hq_public_key_pem: incomingPem });
        }
      }

      const policy = (data.cloud_policy ?? {}) as {
        locked?: boolean;
        lock_reason?: string | null;
        announcement?: string | null;
      };
      state.hq_connected = true;
      state.registered = true;
      state.locked = Boolean(policy.locked ?? data.org_suspended);
      state.lock_reason = policy.lock_reason ?? null;
      state.announcement = policy.announcement ?? null;
      state.synced_at = now;

      const pendingCommands = Array.isArray(data.pending_commands)
        ? (data.pending_commands as Array<{
            command_id: string;
            command_type: string;
            payload?: Record<string, unknown>;
          }>)
        : [];

      const expectedRegion = (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase();

      for (const cmd of pendingCommands) {
        let ackStatus: 'acked' | 'failed' = 'acked';
        let ackMsg = '校端节点已执行总部控制指令';
        try {
          if (cmd.command_type === 'SET_LOCKDOWN') {
            state.locked = true;
            state.lock_reason = String(cmd.payload?.reason ?? '总部已远程暂停本校服务');
            ackMsg = `校端已立即生效远程锁定：${state.lock_reason}`;
          } else if (cmd.command_type === 'RELEASE_LOCKDOWN') {
            state.locked = false;
            state.lock_reason = null;
            ackMsg = '校端已解除远程锁定，恢复正常开课';
          } else if (cmd.command_type === 'PUSH_ANNOUNCEMENT') {
            state.announcement = String(cmd.payload?.message ?? '');
            ackMsg = `校端已发布总部公告：${state.announcement.slice(0, 48)}`;
          } else if (cmd.command_type === 'CLEAR_ANNOUNCEMENT') {
            state.announcement = null;
            ackMsg = '校端已清除总部公告横幅';
          } else if (cmd.command_type === 'PUSH_LICENSE') {
            const rawSigned = cmd.payload?.signed_license_json;
            let parsedLicense: unknown = rawSigned;
            if (typeof rawSigned === 'string') {
              parsedLicense = JSON.parse(rawSigned);
            }
            if (!parsedLicense || typeof parsedLicense !== 'object') {
              ackStatus = 'failed';
              ackMsg = '总部推发的授权数据缺少有效的 signed_license_json 内容';
            } else {
              const verified = verifySignedLicenseFile(
                parsedLicense,
                cfg.server_serial,
                db.getTrustedPublicKeys(),
                expectedRegion,
              );
              if (!verified.ok) {
                ackStatus = 'failed';
                ackMsg = `授权验签拒绝（${verified.code}）：${verified.reason}`;
              } else {
                db.applyVerifiedLicense(verified.license);
                licenseUpdated = true;
                const p = verified.license.payload;
                ackMsg = `校端已验签并激活授权 ${p.license_id}（${p.student_seats} 席位，${p.packs.length} 个课程包）`;
              }
            }
          } else if (cmd.command_type === 'PUSH_PACK_SYNC') {
            ackMsg = '校端已完成课程包授权清单核对与刷新';
          } else if (cmd.command_type === 'SYNC_TEACHERS') {
            const rawRoster = cmd.payload?.signed_teacher_roster;
            if (!rawRoster) {
              ackStatus = 'failed';
              ackMsg = '总部教师同步指令缺少 signed_teacher_roster';
            } else {
              const verified = verifySignedTeacherRoster(rawRoster, cfg.server_serial, db.getTrustedPublicKeys());
              if (!verified.ok) {
                ackStatus = 'failed';
                ackMsg = `教师名单验签拒绝（${verified.code}）：${verified.reason}`;
              } else {
                const { changed, total } = db.syncHqTeachers(verified.teachers);
                teachersChanged += changed;
                teachersSyncedByCmd = true;
                ackMsg = `校端已同步总部教师账号（共 ${total} 位，变更 ${changed} 位）`;
              }
            }
          } else if (cmd.command_type === 'FORCE_HEARTBEAT') {
            ackMsg = `校端健康巡检回执：版本 v${cfg.server_version}，当前在线 ${onlineSeats} 席`;
          }
        } catch (err) {
          ackStatus = 'failed';
          ackMsg = err instanceof Error ? err.message : '执行云控指令异常';
        }

        await ackRemoteCommand(hqBase, cfg.server_serial, conn.device_secret_plain, cmd.command_id, ackStatus, ackMsg, Math.min(4000, timeoutMs));
        const ackedAt = new Date().toISOString();
        state.last_command_ack = {
          command_id: cmd.command_id,
          command_type: cmd.command_type,
          acked_at: ackedAt,
          message: ackMsg,
        };
        executed.push({
          command_id: cmd.command_id,
          command_type: cmd.command_type,
          status: ackStatus,
          message: ackMsg,
        });
        db.logAudit('hq_cloud', 'system', `cloud_cmd_${cmd.command_type.toLowerCase()}`, `${cmd.command_id}: ${ackMsg}`);
      }

      // 同一授权编号的续期和扩容会产生新的签名。
      if (!licenseUpdated && data.current_signed_license_json) {
        try {
          const rawCurrent = data.current_signed_license_json;
          const parsedCurrent =
            typeof rawCurrent === 'string' ? (JSON.parse(rawCurrent) as Record<string, unknown>) : (rawCurrent as Record<string, unknown>);
          const incomingSignature = parsedCurrent?.signature;
          const currentSignature = db.getCurrentLicense()?.signature ?? '';
          if (typeof incomingSignature === 'string' && incomingSignature !== installedSignature && currentSignature === installedSignature) {
            const verified = verifySignedLicenseFile(
              parsedCurrent,
              cfg.server_serial,
              db.getTrustedPublicKeys(),
              expectedRegion,
            );
            if (verified.ok) {
              db.applyVerifiedLicense(verified.license);
              licenseUpdated = true;
              const p = verified.license.payload;
              db.logAudit(
                'hq_cloud',
                'system',
                'cloud_sync_auto_license',
                `联网同步自动验签并激活授权 ${p.license_id}（${p.student_seats} 席位，${p.packs.length} 个课程包）`,
              );
            }
          }
        } catch {
          // ignore malformed fallback payload
        }
      }

      if (!teachersSyncedByCmd && data.signed_teacher_roster) {
        const verified = verifySignedTeacherRoster(data.signed_teacher_roster, cfg.server_serial, db.getTrustedPublicKeys());
        if (verified.ok) {
          const { changed, total } = db.syncHqTeachers(verified.teachers);
          teachersChanged += changed;
          if (changed > 0) {
            db.logAudit('hq_cloud', 'system', 'cloud_sync_teachers', `自动同步总部教师账号（共 ${total} 位，变更 ${changed} 位）`);
          }
        }
      }

      persistState();

      if (state.locked && !wasLocked) {
        hooks?.onLockdownActivated?.(state.lock_reason || '总部已远程暂停本校服务');
      }
      hooks?.onPolicyChanged?.();

      if (!opts?.silent && opts?.actor && opts?.role) {
        db.logAudit(
          opts.actor,
          opts.role,
          'sync_online_license',
          `联网同步总部授权成功（序列号 ${cfg.server_serial}，状态 ${String((data.license_eval as Record<string, unknown> | undefined)?.effective_status ?? 'active')}${licenseUpdated ? '，已自动激活新授权' : ''}${executed.length ? `，执行 ${executed.length} 条云控指令` : ''}）`,
        );
      }

      return {
        ok: true,
        hq_connected: true,
        registered: true,
        synced_at: now,
        message: licenseUpdated
          ? `已成功同步总部并自动激活最新授权（共执行 ${executed.length} 条指令）`
          : executed.length > 0
            ? `已成功同步总部授权，并执行 ${executed.length} 条云端控制指令`
            : '已成功联网同步总部授权状态',
        executed_commands: executed,
        license_updated: licenseUpdated,
        teachers_changed: teachersChanged,
        cloud_policy: { ...state },
        hq_data: data,
      };
    } catch {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: state.registered,
        synced_at: new Date().toISOString(),
        message: '暂未连接到总部授权中心，当前继续沿用本机缓存授权',
        executed_commands: executed,
        license_updated: false,
        teachers_changed: 0,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
  };

  const syncForTeacherLogin = async (): Promise<boolean> => {
    if (!getEffectiveConnection().configured) {
      return false;
    }
    if (inflightLoginSync) {
      return inflightLoginSync;
    }
    if (Date.now() < loginSyncCooldownUntil) {
      return false;
    }
    inflightLoginSync = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutSymbol = Symbol('timeout');
        const timeoutPromise = new Promise<typeof timeoutSymbol>((resolve) => {
          timer = setTimeout(() => resolve(timeoutSymbol), 3000);
        });
        const res = await Promise.race([
          syncWithHq({ silent: true, timeoutMs: 3000 }),
          timeoutPromise,
        ]);
        if (res === timeoutSymbol || !res.hq_connected) {
          loginSyncCooldownUntil = Date.now() + 10_000;
          return true;
        }
        if (res.teachers_changed === 0) {
          loginSyncCooldownUntil = Date.now() + 3_000;
          return true;
        }
        loginSyncCooldownUntil = 0;
        return true;
      } finally {
        if (timer) clearTimeout(timer);
        inflightLoginSync = null;
      }
    })();
    return inflightLoginSync;
  };

  const effectiveHqBaseUrl = () => {
    const cfg = db.getCloudConfig();
    return (cfg.hq_api_url || DEFAULT_OFFICIAL_HQ_API_URL).replace(/\/+$/, '');
  };

  const submitLicenseApplication = async (body: Record<string, unknown>, actor: string) => {
    const cfg = db.getConfig();
    const urlCheck = validateHqApiUrl(effectiveHqBaseUrl(), db.productionMode);
    if (!urlCheck.ok) {
      return { status: 400, data: { ok: false, message: urlCheck.message } };
    }
    const hqBase = urlCheck.url;
    const pickStr = (k: string, fallback: string) => {
      const v = typeof body[k] === 'string' ? String(body[k]).trim() : '';
      return v || fallback;
    };
    const schoolName = pickStr('school_name', cfg.school_name);
    if (!schoolName || schoolName === '未设置学校') {
      return { status: 400, data: { ok: false, message: '请填写有效的学校或单位名称' } };
    }
    const venueRaw = pickStr('venue_name', cfg.venue_name);
    const reqPacks = Array.isArray(body.requested_packs) && body.requested_packs.length > 0
      ? body.requested_packs
      : ['base_v2'];
    const payload = {
      server_serial: cfg.server_serial,
      school_name: schoolName,
      venue_name: venueRaw === '未设置场地' ? '信息科技教室 1' : venueRaw,
      org_type: pickStr('org_type', 'primary_school'),
      region: pickStr('region', '中国大陆'),
      country_code: (process.env.YQ_REGION_CODE || 'CN').trim().toUpperCase(),
      contact_name: pickStr('contact_name', ''),
      contact_phone: pickStr('contact_phone', ''),
      requested_license_type: pickStr('requested_license_type', 'perpetual'),
      requested_seats: Math.max(10, Math.min(500, Number(body.requested_seats ?? 45) || 45)),
      requested_teachers: Math.max(1, Math.min(100, Number(body.requested_teachers ?? 5) || 5)),
      requested_packs: reqPacks,
      client_version: cfg.client_version,
      note: pickStr('note', ''),
    };
    try {
      const resp = await fetch(`${hqBase}/online/license-apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      if (!resp.ok || data.ok === false) {
        return {
          status: resp.status || 502,
          data: { ok: false, message: String(data.message ?? '提交许可申请失败'), hq_data: data },
        };
      }
      db.logAudit(actor, 'admin', 'apply_license_online', `凭序列号 ${cfg.server_serial} 向总管理后台提交许可申请 ${String(data.application_id ?? '')}`);
      return { status: 200, data };
    } catch (err) {
      return {
        status: 502,
        data: { ok: false, message: `无法连接总管理后台（${hqBase}）：${err instanceof Error ? err.message : String(err)}` },
      };
    }
  };

  const getLicenseApplicationStatus = async () => {
    const cfg = db.getConfig();
    const urlCheck = validateHqApiUrl(effectiveHqBaseUrl(), db.productionMode);
    if (!urlCheck.ok) {
      return {
        ok: true,
        hq_reachable: false,
        server_serial: cfg.server_serial,
        status: 'unknown',
        message: urlCheck.message,
      };
    }
    const hqBase = urlCheck.url;
    try {
      const resp = await fetch(`${hqBase}/online/license-apply/status?server_serial=${encodeURIComponent(cfg.server_serial)}`, {
        signal: AbortSignal.timeout(6000),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      if (!resp.ok) {
        return {
          ok: true,
          hq_reachable: false,
          server_serial: cfg.server_serial,
          status: 'unknown',
          message: String(data.message ?? '查询总管理后台申请状态失败'),
        };
      }
      return { ...data, hq_reachable: true };
    } catch {
      return {
        ok: true,
        hq_reachable: false,
        server_serial: cfg.server_serial,
        status: 'unknown',
        message: '暂未连接到总管理后台，请确认网络或地址配置',
      };
    }
  };

  return {
    getState: (): CloudPolicyState => ({ ...state }),
    getConfigSummary,
    isConfigured: (): boolean => getEffectiveConnection().configured,
    syncWithHq,
    syncForTeacherLogin,
    submitLicenseApplication,
    getLicenseApplicationStatus,
  };
}
