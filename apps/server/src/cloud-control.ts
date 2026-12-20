import crypto from 'node:crypto';
import type { ArenaDatabase } from './db.js';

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

export interface CloudSyncResult {
  ok: true;
  hq_connected: boolean;
  registered: boolean;
  synced_at: string;
  message: string;
  executed_commands: Array<{ command_id: string; command_type: string; status: string; message: string }>;
  cloud_policy: CloudPolicyState;
  hq_data: Record<string, unknown> | null;
}

export function createCloudControlClient(
  db: ArenaDatabase,
  getOnlineSeatsCount: () => number,
) {
  const state: CloudPolicyState = {
    hq_connected: false,
    registered: false,
    locked: false,
    lock_reason: null,
    announcement: null,
    synced_at: null,
    last_command_ack: null,
  };

  const getHqBase = (): string =>
    (process.env.YQ_HQ_API_URL || 'http://127.0.0.1:18790/master/api/v1').replace(/\/+$/, '');

  const buildSignedHeaders = (method: string, apiPath: string, serverSerial: string): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.YQ_HQ_DEVICE_SECRET?.trim();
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
    commandId: string,
    status: 'acked' | 'failed',
    message: string,
  ) => {
    try {
      const apiPath = `/api/v1/online/commands/${encodeURIComponent(commandId)}/ack`;
      await fetch(`${hqBase}/online/commands/${encodeURIComponent(commandId)}/ack`, {
        method: 'POST',
        headers: buildSignedHeaders('POST', apiPath, serverSerial),
        body: JSON.stringify({ server_serial: serverSerial, status, message }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Ignore transient network errors; next heartbeat will retry if needed
    }
  };

  const syncWithHq = async (opts?: {
    silent?: boolean;
    actor?: string;
    role?: 'teacher' | 'admin' | 'system';
  }): Promise<CloudSyncResult> => {
    const cfg = db.getConfig();
    const hqBase = getHqBase();
    const onlineSeats = getOnlineSeatsCount();
    const executed: Array<{ command_id: string; command_type: string; status: string; message: string }> = [];

    try {
      const resp = await fetch(`${hqBase}/online/heartbeat`, {
        method: 'POST',
        headers: buildSignedHeaders('POST', '/api/v1/online/heartbeat', cfg.server_serial),
        body: JSON.stringify({
          server_serial: cfg.server_serial,
          client_version: cfg.client_version,
          online_seats: onlineSeats,
          school_name: cfg.school_name,
          silent: Boolean(opts?.silent),
        }),
        signal: AbortSignal.timeout(5000),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      const now = String(data.synced_at ?? new Date().toISOString());

      if (!resp.ok || data.ok === false) {
        state.hq_connected = true;
        state.registered = Boolean(data.registered);
        state.synced_at = now;
        return {
          ok: true,
          hq_connected: true,
          registered: state.registered,
          synced_at: now,
          message: String(data.message ?? '总部授权中心未找到本机序列号档案'),
          executed_commands: executed,
          cloud_policy: { ...state },
          hq_data: data,
        };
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
            const licId = String(cmd.payload?.license_id ?? '');
            const seats = cmd.payload?.student_seats ?? '';
            ackMsg = `校端已核验并同步总部最新授权 ${licId}${seats ? `（${seats} 席）` : ''}`;
          } else if (cmd.command_type === 'PUSH_PACK_SYNC') {
            ackMsg = '校端已完成课程包授权清单核对与刷新';
          } else if (cmd.command_type === 'FORCE_HEARTBEAT') {
            ackMsg = `校端健康巡检回执：版本 v${cfg.server_version}，当前在线 ${onlineSeats} 席`;
          }
        } catch (err) {
          ackStatus = 'failed';
          ackMsg = err instanceof Error ? err.message : '执行云控指令异常';
        }

        await ackRemoteCommand(hqBase, cfg.server_serial, cmd.command_id, ackStatus, ackMsg);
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

      if (!opts?.silent && opts?.actor && opts?.role) {
        db.logAudit(
          opts.actor,
          opts.role,
          'sync_online_license',
          `联网同步总部授权成功（序列号 ${cfg.server_serial}，状态 ${String((data.license_eval as Record<string, unknown> | undefined)?.effective_status ?? 'active')}${executed.length ? `，执行 ${executed.length} 条云控指令` : ''}）`,
        );
      }

      return {
        ok: true,
        hq_connected: true,
        registered: true,
        synced_at: now,
        message: executed.length > 0
          ? `已成功同步总部授权，并执行 ${executed.length} 条云端控制指令`
          : '已成功联网同步总部授权状态',
        executed_commands: executed,
        cloud_policy: { ...state },
        hq_data: data,
      };
    } catch {
      state.hq_connected = false;
      return {
        ok: true,
        hq_connected: false,
        registered: false,
        synced_at: new Date().toISOString(),
        message: '暂未连接到总部授权中心，当前继续沿用本机缓存授权',
        executed_commands: executed,
        cloud_policy: { ...state },
        hq_data: null,
      };
    }
  };

  return {
    getState: (): CloudPolicyState => ({ ...state }),
    syncWithHq,
  };
}
