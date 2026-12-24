import React, { useState } from 'react';
import {
  Activity,
  Bell,
  Database,
  Download,
  FileKey2,
  KeyRound,
  Lock,
  Megaphone,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlock,
  Wifi,
  WifiOff,
  XCircle,
  Zap,
} from 'lucide-react';
import { StatusPill } from '../components/AppChrome';
import { downloadHqFile, hqRequest } from './hq-api';
import type { HqControlNode, HqControlOverviewResp, HqTab, HqVaultStatusResp } from './hq-types';

const CMD_LABELS: Record<string, string> = {
  PUSH_LICENSE: '远程推送授权',
  PUSH_PACK_SYNC: '同步课程包权限',
  SET_LOCKDOWN: '远程锁定服务',
  RELEASE_LOCKDOWN: '解除远程锁定',
  PUSH_ANNOUNCEMENT: '下发全校公告',
  CLEAR_ANNOUNCEMENT: '清除全校公告',
  FORCE_HEARTBEAT: '强制巡检心跳',
};

const CMD_STATUS_META: Record<string, { label: string; tone: 'neutral' | 'blue' | 'green' | 'orange' | 'red' }> = {
  pending: { label: '待校端拉取', tone: 'orange' },
  delivered: { label: '已送达执行中', tone: 'blue' },
  acked: { label: '校端已执行回执', tone: 'green' },
  failed: { label: '执行失败', tone: 'red' },
  cancelled: { label: '已撤销', tone: 'neutral' },
};

const FILE_CAT_META: Record<string, { label: string; tone: 'blue' | 'green' | 'orange' | 'dark' }> = {
  signing_key: { label: '签名密钥（禁下载）', tone: 'dark' },
  license_bundle: { label: '数字签名授权凭证', tone: 'blue' },
  voucher_bundle: { label: '计次点卡签名凭证', tone: 'orange' },
  policy_snapshot: { label: '策略快照', tone: 'green' },
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export const HqCloudControlVaultTab: React.FC<{
  tab: HqTab;
  controlData: HqControlOverviewResp | null;
  vaultData: HqVaultStatusResp | null;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
  onRotateDeviceSecret?: (node: HqControlNode) => void;
}> = ({ tab, controlData, vaultData, onRefresh, onNotify, onAuthErr, onRotateDeviceSecret }) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [announceTarget, setAnnounceTarget] = useState<string>('ALL');
  const [announceText, setAnnounceText] = useState('');
  const [lockReasonMap, setLockReasonMap] = useState<Record<string, string>>({});

  const dispatch = async (
    key: string,
    payload: {
      org_id?: string;
      all_orgs?: boolean;
      command_type: string;
      payload?: Record<string, unknown>;
    },
  ) => {
    setBusyKey(key);
    try {
      const res = await hqRequest<{ message?: string }>('/control/commands', {
        method: 'POST',
        body: payload,
      });
      await onRefresh();
      onNotify(res.message || '云端控制指令已下发');
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '指令下发失败', 'warn');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const cancelCmd = async (commandId: string) => {
    setBusyKey(commandId);
    try {
      await hqRequest(`/control/commands/${commandId}/cancel`, { method: 'POST' });
      await onRefresh();
      onNotify('已撤销待执行指令');
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '撤销失败', 'warn');
      }
    } finally {
      setBusyKey(null);
    }
  };

  if (tab === 'control') {
    const stats = controlData?.stats;
    const nodes = controlData?.nodes ?? [];
    const commands = controlData?.commands ?? [];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">远程控制</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyKey === 'batch-heartbeat'}
              onClick={() =>
                void dispatch('batch-heartbeat', {
                  all_orgs: true,
                  command_type: 'FORCE_HEARTBEAT',
                })
              }
              className="yq-btn-secondary"
            >
              <Activity className="h-4 w-4 text-[#0E3386]" />
              全网心跳巡检
            </button>
            <button
              type="button"
              onClick={() => void onRefresh()}
              className="yq-btn-secondary"
            >
              <RefreshCw className="h-4 w-4 text-[#0E3386]" />
              刷新控制态
            </button>
          </div>
        </div>

        {/* 顶部控制态 KPI */}
        {stats && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <div className="yq-panel p-4">
              <div className="text-xs font-bold text-[#64748B]">纳管校端节点</div>
              <div className="mt-1.5 text-2xl font-black text-[#0F172A] tabular-nums">{stats.total_nodes}</div>
            </div>
            <div className="yq-panel p-4">
              <div className="text-xs font-bold text-[#64748B]">当前在线连通</div>
              <div className="mt-1.5 text-2xl font-black text-[#1D5C3B] tabular-nums">{stats.online_nodes}</div>
            </div>
            <div className="yq-panel p-4">
              <div className="text-xs font-bold text-[#64748B]">远程锁定中</div>
              <div className={`mt-1.5 text-2xl font-black tabular-nums ${stats.locked_nodes > 0 ? 'text-[#B91C1C]' : 'text-[#0F172A]'}`}>
                {stats.locked_nodes}
              </div>
            </div>
            <div className="yq-panel p-4">
              <div className="text-xs font-bold text-[#64748B]">待送达 / 待回执</div>
              <div className="mt-1.5 text-2xl font-black text-[#EA5B18] tabular-nums">{stats.pending_commands}</div>
            </div>
            <div className="yq-panel p-4">
              <div className="text-xs font-bold text-[#64748B]">累计已回执指令</div>
              <div className="mt-1.5 text-2xl font-black text-[#0E3386] tabular-nums">{stats.acked_commands}</div>
            </div>
          </div>
        )}

        {/* 快速下发全校 / 全网云端公告栏 */}
        <div className="yq-panel p-5">
          <div className="flex items-center gap-2 text-sm font-black text-[#0F172A]">
            <Megaphone className="h-4 w-4 text-[#EA5B18]" />
            远程公告 / 维护通知下发
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <select
              value={announceTarget}
              onChange={(e) => setAnnounceTarget(e.target.value)}
              className="rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-bold text-[#0F172A]"
            >
              <option value="ALL">全部纳管学校（群发）</option>
              {nodes.map((n) => (
                <option key={n.org_id} value={n.org_id}>
                  {n.school_name}（{n.server_serial}）
                </option>
              ))}
            </select>
            <input
              value={announceText}
              onChange={(e) => setAnnounceText(e.target.value)}
              placeholder="输入通知内容，例如：本周末 20:00-21:00 进行总部课程库例行同步，校内离线教学不受影响"
              className="min-w-[260px] flex-1 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#0F172A] outline-none focus:border-[#0E3386] focus:bg-white"
            />
            <button
              type="button"
              disabled={!announceText.trim() || busyKey === 'announce-send'}
              onClick={async () => {
                await dispatch('announce-send', {
                  ...(announceTarget === 'ALL' ? { all_orgs: true } : { org_id: announceTarget }),
                  command_type: 'PUSH_ANNOUNCEMENT',
                  payload: { message: announceText.trim() },
                });
                setAnnounceText('');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1742A4] disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              下发公告
            </button>
            <button
              type="button"
              disabled={busyKey === 'announce-clear'}
              onClick={() =>
                void dispatch('announce-clear', {
                  ...(announceTarget === 'ALL' ? { all_orgs: true } : { org_id: announceTarget }),
                  command_type: 'CLEAR_ANNOUNCEMENT',
                })
              }
              className="rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-bold text-[#475569] hover:bg-[#F8FAFC] cursor-pointer"
            >
              清除公告
            </button>
          </div>
        </div>

        {/* 各联网学校节点实时远程控制矩阵 */}
        <div className="grid gap-4 lg:grid-cols-2">
          {nodes.map((node) => {
            const lockKey = `lock-${node.org_id}`;
            const pushKey = `push-${node.org_id}`;
            return (
              <div key={node.org_id} className="yq-panel flex flex-col justify-between p-5">
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-black text-[#0F172A]">{node.school_name}</span>
                        <StatusPill tone={node.network_status === 'online' ? 'green' : 'neutral'}>
                          {node.network_status === 'online' ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                          {node.network_status === 'online' ? '在线' : '离线'}
                        </StatusPill>
                        {node.cloud_locked && (
                          <StatusPill tone="red">
                            <Lock className="h-3 w-3" />
                            云端已锁定
                          </StatusPill>
                        )}
                      </div>
                      <div className="mt-1 font-mono text-xs text-[#64748B]">
                        {node.org_code} · 序列号 {node.server_serial} · {node.sku} · {node.online_seats}/{node.student_seats} 席
                      </div>
                    </div>
                    <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#475569]">
                      v{node.client_version}
                    </span>
                  </div>

                  {node.cloud_announcement && (
                    <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#C5D6F5] bg-[#EAEFFA]/60 px-3 py-2 text-xs text-[#0E3386]">
                      <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>当前校端公告：{node.cloud_announcement}</span>
                    </div>
                  )}
                  {node.cloud_locked && node.cloud_lock_reason && (
                    <div className="mt-2 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-2 text-xs font-semibold text-[#B91C1C]">
                      锁定原因：{node.cloud_lock_reason}
                    </div>
                  )}

                  <div className="mt-3 text-[11px] text-[#64748B]">
                    最近云控同步：{node.last_control_sync_at ? node.last_control_sync_at.replace('T', ' ').slice(0, 19) : '尚无心跳'}
                  </div>
                </div>

                <div className="mt-4 space-y-2.5 border-t border-[#E2E8F0] pt-3.5">
                  {!node.cloud_locked && (
                    <input
                      value={lockReasonMap[node.org_id] ?? ''}
                      onChange={(e) => setLockReasonMap((prev) => ({ ...prev, [node.org_id]: e.target.value }))}
                      placeholder="可选：填写远程锁定原因（如年度服务暂停/合规核查）"
                      className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#334155]"
                    />
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyKey === pushKey}
                      onClick={() =>
                        void dispatch(pushKey, {
                          org_id: node.org_id,
                          command_type: 'PUSH_LICENSE',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-xl bg-[#EA5B18] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#D54F11] disabled:opacity-50 cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      远程推送授权
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `pack-${node.org_id}`}
                      onClick={() =>
                        void dispatch(`pack-${node.org_id}`, {
                          org_id: node.org_id,
                          command_type: 'PUSH_PACK_SYNC',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-[#C5D6F5] bg-[#EAEFFA] px-3 py-1.5 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      刷新课包
                    </button>
                    {onRotateDeviceSecret && (
                      <button
                        type="button"
                        onClick={() => onRotateDeviceSecret(node)}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-bold text-[#334155] hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        轮换设备密钥
                      </button>
                    )}
                    {node.cloud_locked ? (
                      <button
                        type="button"
                        disabled={busyKey === lockKey}
                        onClick={() =>
                          void dispatch(lockKey, {
                            org_id: node.org_id,
                            command_type: 'RELEASE_LOCKDOWN',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-[#BBF7D0] bg-[#E9F5EE] px-3 py-1.5 text-xs font-bold text-[#1D5C3B] hover:bg-[#d8efe1] cursor-pointer"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        解除锁定
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey === lockKey}
                        onClick={() =>
                          void dispatch(lockKey, {
                            org_id: node.org_id,
                            command_type: 'SET_LOCKDOWN',
                            payload: {
                              reason: lockReasonMap[node.org_id]?.trim() || '总部云控中心远程暂停本校服务，请联系客服核实',
                            },
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-1.5 text-xs font-bold text-[#B91C1C] hover:bg-[#fcdada] cursor-pointer"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        远程锁定
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 指令派发与回执队列 */}
        <div className="yq-panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
            <span className="text-base font-black text-[#0F172A]">控制指令记录</span>
            <span className="text-xs text-[#64748B]">共 {commands.length} 条</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-bold">指令编号 / 类型</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">目标学校 / 序列号</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">状态</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">下发 / 回执时间</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">校端执行回执</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-bold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {commands.map((c) => {
                  const st = CMD_STATUS_META[c.status] ?? { label: c.status, tone: 'neutral' as const };
                  return (
                    <tr key={c.command_id} className="hover:bg-[#F8FAFC]/80">
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-[#0F172A]">{c.command_id}</div>
                        <div className="mt-0.5 text-[11px] font-semibold text-[#0E3386]">
                          {CMD_LABELS[c.command_type] ?? c.command_type}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#0F172A]">{c.school_name}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">{c.server_serial}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill tone={st.tone}>{st.label}</StatusPill>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#475569]">
                        <div>发：{c.issued_at.replace('T', ' ').slice(0, 19)}</div>
                        {c.acked_at && <div className="text-[#1D5C3B]">回：{c.acked_at.replace('T', ' ').slice(0, 19)}</div>}
                      </td>
                      <td className="max-w-xs px-4 py-3 text-[#334155]">
                        {c.ack_message || (c.status === 'pending' ? '等待校端下次心跳拉取…' : '已送达校端，等待确认…')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {(c.status === 'pending' || c.status === 'delivered') && (
                          <button
                            type="button"
                            disabled={busyKey === c.command_id}
                            onClick={() => void cancelCmd(c.command_id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-[11px] font-bold text-[#475569] hover:bg-[#FEECEB] hover:text-[#B91C1C] cursor-pointer"
                          >
                            <XCircle className="h-3 w-3" />
                            撤销
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {commands.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      暂无控制指令记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (tab === 'vault') {
    const files = vaultData?.files ?? [];
    const redis = vaultData?.redis;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">存储与缓存</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            {vaultData?.openapi_public === true ? (
              <a
                href="/master/swagger-ui/index.html"
                target="_blank"
                rel="noreferrer"
                className="yq-btn-secondary"
              >
                <FileKey2 className="h-4 w-4 text-[#0E3386]" />
                OpenAPI 文档
              </a>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-bold text-[#64748B]">
                <Lock className="h-3.5 w-3.5" />
                生产模式已锁定 OpenAPI
              </span>
            )}
            <button
              type="button"
              disabled={busyKey === 'rotate-enc'}
              onClick={async () => {
                setBusyKey('rotate-enc');
                try {
                  const res = await hqRequest<{ message?: string }>('/vault/rotate-encryption', { method: 'POST' });
                  await onRefresh();
                  onNotify(res.message || '在线全库重加密已完成');
                } catch (err) {
                  if (!onAuthErr?.(err)) {
                    onNotify(err instanceof Error ? err.message : '重加密失败（仅超级管理员可执行）', 'warn');
                  }
                } finally {
                  setBusyKey(null);
                }
              }}
              className="yq-btn-secondary"
            >
              <ShieldCheck className="h-4 w-4 text-[#1D5C3B]" />
              在线全库重加密
            </button>
            <button
              type="button"
              disabled={busyKey === 'flush-redis'}
              onClick={async () => {
                setBusyKey('flush-redis');
                try {
                  await hqRequest('/vault/redis/flush-cache', { method: 'POST' });
                  await onRefresh();
                  onNotify('已清空 Redis 大盘业务缓存');
                } catch (err) {
                  if (!onAuthErr?.(err)) {
                    onNotify(err instanceof Error ? err.message : '清缓存失败', 'warn');
                  }
                } finally {
                  setBusyKey(null);
                }
              }}
              className="yq-btn-secondary"
            >
              <Zap className="h-4 w-4 text-[#EA5B18]" />
              清空业务缓存
            </button>
            <button type="button" onClick={() => void onRefresh()} className="yq-btn-secondary">
              <RefreshCw className="h-4 w-4 text-[#0E3386]" />
              刷新状态
            </button>
          </div>
        </div>

        {vaultData && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="yq-panel p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#64748B]">
                <Database className="h-3.5 w-3.5 text-[#0E3386]" />
                数据库
              </div>
              <div className="mt-1.5 text-sm font-black text-[#0F172A]">
                {vaultData.database_engine.split(' on ')[0]}
              </div>
              <div className="mt-1 text-[11px] font-semibold text-[#1D5C3B]">
                迁移版本 {vaultData.flyway_schema_version ?? 'V2'}
              </div>
            </div>

            <div className="yq-panel p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#64748B]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1D5C3B]" />
                数据加密
              </div>
              <div className="mt-1.5 text-sm font-black text-[#0F172A]">AES-256-GCM ({vaultData.key_version ?? 'v1'})</div>
              <div className="mt-1 font-mono text-[11px] font-bold text-[#0E3386]">{vaultData.key_fingerprint}</div>
            </div>

            <div className="yq-panel p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#64748B]">
                <FileKey2 className="h-3.5 w-3.5 text-[#EA5B18]" />
                密文归档
              </div>
              <div className="mt-1.5 text-2xl font-black text-[#0F172A] tabular-nums">
                {vaultData.total_vault_files}
                <span className="ml-1.5 text-xs font-semibold text-[#64748B]">
                  （{formatBytes(vaultData.total_encrypted_bytes)}）
                </span>
              </div>
              <div className="mt-1 text-[11px] text-[#475569]">
                密钥 {vaultData.signing_key_files} · 授权 {vaultData.license_files} · 点卡 {vaultData.voucher_files}
              </div>
            </div>

            <div className="yq-panel p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#64748B]">
                <Lock className="h-3.5 w-3.5 text-[#1D5C3B]" />
                密文数据表
              </div>
              <div className="mt-1.5 text-2xl font-black text-[#1D5C3B] tabular-nums">
                {vaultData.encrypted_tables} 张
              </div>
              <div className="mt-1 text-[11px] text-[#475569]">
                明文落盘 {vaultData.disk_plaintext_files} 个
              </div>
            </div>
          </div>
        )}

        {/* Redis 7 中间件实时状态卡片 */}
        {redis && (
          <div className="yq-panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFF3EC] text-[#EA5B18] ring-1 ring-[#F4C4AC]">
                  <Zap className="h-4 w-4" />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-black text-[#0F172A]">缓存与会话服务</span>
                    <StatusPill tone={redis.connected ? 'green' : 'orange'}>
                      {redis.connected ? `${redis.redis_version} · 已连接` : '未连接'}
                    </StatusPill>
                  </div>
                  <div className="mt-0.5 text-xs text-[#64748B]">
                    延迟 {redis.ping_ms >= 0 ? `${redis.ping_ms} ms` : '—'} · 内存 {redis.used_memory_human}
                  </div>
                </div>
              </div>
              <div className="text-right font-mono text-xs text-[#475569]">
                当前键数：<span className="font-black text-[#0F172A]">{redis.cached_keys}</span>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold text-[#64748B]">在线会话</div>
                <div className="mt-1 text-xl font-black text-[#0F172A] tabular-nums">{redis.active_sessions}</div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold text-[#64748B]">90s 活跃节点</div>
                <div className="mt-1 text-xl font-black text-[#1D5C3B] tabular-nums">{redis.live_online_nodes}</div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold text-[#64748B]">缓存命中 / 未命中</div>
                <div className="mt-1 text-xl font-black text-[#0E3386] tabular-nums">
                  {redis.cache_hits} <span className="text-xs font-semibold text-[#64748B]">/ {redis.cache_misses}</span>
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-bold text-[#64748B]">消息队列收发</div>
                <div className="mt-1 text-xl font-black text-[#EA5B18] tabular-nums">
                  {redis.pubsub_published} <span className="text-xs font-semibold text-[#64748B]">发 / {redis.pubsub_received} 收</span>
                </div>
              </div>
            </div>

            {redis.recent_events.length > 0 && (
              <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="text-xs font-bold text-[#334155]">近期 Pub/Sub 云控广播事件</div>
                <div className="mt-2 space-y-1.5">
                  {redis.recent_events.slice(0, 5).map((ev, i) => (
                    <div key={`${ev.command_id}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <StatusPill tone={ev.event_type === 'COMMAND_ACKED' ? 'green' : 'blue'}>{ev.event_type}</StatusPill>
                        <span className="font-mono text-[11px] font-bold text-[#0F172A]">{ev.command_id}</span>
                        <span className="text-[#475569]">{ev.summary}</span>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B]">{ev.ts.replace('T', ' ').slice(0, 19)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="yq-panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
            <span className="text-base font-black text-[#0F172A]">加密文件归档</span>
            <span className="text-xs text-[#64748B]">共 {files.length} 份</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-bold">文件编号 / 名称</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">分类</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">加密算法 / 密文大小</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">完整性校验 (SHA-256)</th>
                  <th scope="col" className="px-4 py-2.5 font-bold">更新时间</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-bold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {files.map((f) => {
                  const meta = FILE_CAT_META[f.file_category] ?? { label: f.file_category, tone: 'blue' as const };
                  return (
                    <tr key={f.file_id} className="hover:bg-[#F8FAFC]/80">
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-[#0F172A]">{f.file_id}</div>
                        <div className="mt-0.5 text-[11px] text-[#475569]">{f.file_name}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#334155]">
                        <div>{f.cipher_algo}</div>
                        <div className="text-[#64748B]">
                          密文 {formatBytes(f.encrypted_bytes)}（原文 {formatBytes(f.plaintext_bytes)}）
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#64748B]">
                        {f.sha256_hex.slice(0, 20)}…
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#64748B]">
                        {f.updated_at.replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {f.downloadable ? (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadHqFile(`/vault/files/${f.file_id}/download`, f.file_name).catch((err) => {
                                if (!onAuthErr?.(err)) {
                                  onNotify(err instanceof Error ? err.message : '解密下载失败', 'warn');
                                }
                              })
                            }
                            className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1"
                          >
                            <Download className="h-3.5 w-3.5 text-[#0E3386]" />
                            解密下载
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-[#F1F5F9] px-2.5 py-1 text-[11px] font-semibold text-[#64748B]">
                            <Lock className="h-3 w-3" />
                            仅内存验签
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
