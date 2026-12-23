import React from 'react';
import { Copy, Download, Globe, Wifi } from 'lucide-react';
import { APP_VERSION, MAX_STUDENT_SEATS } from '@yq-edu/shared';
import { StatusPill } from '../../components/AppChrome';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ConfirmDialogProps } from '../../components/ConfirmModal';
import { ApiError, apiRequest, downloadApiFile } from '../../api/client';
import type { AdminTab, LicenseStatusResp, SeatRegistryRow, TeacherAccountRow } from './admin-types';

export interface AdminTeachersSeatsTabProps {
  tab: AdminTab;
  status: LicenseStatusResp | null;
  teachers: TeacherAccountRow[];
  maxTeachers: number;
  newTUser: string;
  setNewTUser: (v: string) => void;
  newTName: string;
  setNewTName: (v: string) => void;
  newTPass: string;
  setNewTPass: (v: string) => void;
  seats: SeatRegistryRow[];
  onlineAgentsCount: number;
  labClaimMode: boolean;
  setLabClaimMode: (v: boolean) => void;
  batchIpPrefix: string;
  setBatchIpPrefix: (v: string) => void;
  batchIpStart: string;
  setBatchIpStart: (v: string) => void;
  batchIpCount: string;
  setBatchIpCount: (v: string) => void;
  editSeatNo: string;
  setEditSeatNo: (v: string) => void;
  editSeatIp: string;
  setEditSeatIp: (v: string) => void;
  editSeatMac: string;
  setEditSeatMac: (v: string) => void;
  setConfirmState: (v: Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null) => void;
  refreshAll: () => Promise<void>;
  handleAuthExpired: (err: unknown) => boolean;
  triggerDownload: (url: string, filename?: string) => void;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
}

export const AdminTeachersSeatsTab: React.FC<AdminTeachersSeatsTabProps> = ({
  tab,
  status,
  teachers,
  maxTeachers,
  newTUser,
  setNewTUser,
  newTName,
  setNewTName,
  newTPass,
  setNewTPass,
  seats,
  onlineAgentsCount,
  labClaimMode,
  setLabClaimMode,
  batchIpPrefix,
  setBatchIpPrefix,
  batchIpStart,
  setBatchIpStart,
  batchIpCount,
  setBatchIpCount,
  editSeatNo,
  setEditSeatNo,
  editSeatIp,
  setEditSeatIp,
  editSeatMac,
  setEditSeatMac,
  setConfirmState,
  refreshAll,
  handleAuthExpired,
  flash,
}) => {
  const handleDownload = (path: string, fallbackFilename?: string) => {
    void downloadApiFile(path, 'admin', fallbackFilename).catch((err) => {
      if (!handleAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '下载失败', 'err');
      }
    });
  };
  return (
  <>
          {/* ================= 教师账号管理（TE-01 / SV-06 / E108） ================= */}
          {tab === 'teachers' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-2xl font-black">教师账号管理</h1>
                <StatusPill tone={teachers.filter((t) => t.active).length >= maxTeachers ? 'orange' : 'green'}>
                  已启用 {teachers.filter((t) => t.active).length} / 授权上限 {maxTeachers}
                </StatusPill>
              </div>
              <div className="grid gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-4">
                <input aria-label="教师登录账号" name="new_teacher_username" value={newTUser} onChange={(e) => setNewTUser(e.target.value)} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder="登录账号" className="yq-panel px-3 py-2 text-sm" />
                <input aria-label="教师姓名" name="new_teacher_name" value={newTName} onChange={(e) => setNewTName(e.target.value)} autoComplete="off" placeholder="教师姓名" className="yq-panel px-3 py-2 text-sm" />
                <input aria-label="教师初始密码" name="new_teacher_password" type="password" value={newTPass} onChange={(e) => setNewTPass(e.target.value)} autoComplete="new-password" placeholder="初始密码(≥6位)" className="yq-panel px-3 py-2 text-sm" />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiRequest('/api/v1/admin/teachers', {
                        method: 'POST',
                        role: 'admin',
                        body: { username: newTUser, display_name: newTName, password: newTPass },
                      });
                      setNewTUser(''); setNewTName(''); setNewTPass('');
                      await refreshAll();
                      flash('已创建教师账号');
                    } catch (err) {
                      const e = err as ApiError;
                      flash(`${e.code ?? ''}：${e.message}`, 'err');
                    }
                  }}
                  className="rounded-xl bg-[#EA5B18] px-4 py-2 text-sm font-bold text-white cursor-pointer"
                >
                  创建教师账号
                </button>
              </div>
              <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFF3F8]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">账号</th>
                      <th scope="col" className="px-4 py-2.5">姓名</th>
                      <th scope="col" className="px-4 py-2.5">状态</th>
                      <th scope="col" className="px-4 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF3F8]">
                    {teachers.map((t) => (
                      <tr key={t.uid}>
                        <td className="px-4 py-3 font-mono">{t.username}</td>
                        <td className="px-4 py-3 font-bold">{t.display_name}</td>
                        <td className="px-4 py-3">
                          <StatusPill tone={t.active ? 'green' : 'neutral'}>{t.active ? '启用' : '已停用'}</StatusPill>
                        </td>
                        <td className="px-4 py-3 text-right space-x-3">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/v1/admin/teachers/${t.uid}`, {
                                  method: 'PATCH',
                                  role: 'admin',
                                  body: { active: !t.active },
                                });
                                await refreshAll();
                                flash(t.active ? '已停用该教师账号' : '已重新启用该教师账号');
                              } catch (err) {
                                const e = err as ApiError;
                                flash(`${e.code ?? ''}：${e.message}`, 'err');
                              }
                            }}
                            className="yq-btn-tertiary yq-btn-sm text-xs font-bold text-[#0E3386] hover:underline cursor-pointer"
                          >
                            {t.active ? '停用' : '启用'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: `重置「${t.display_name}」登录密码`,
                                description: '重置后将同时解除因连续输错 5 次触发的锁定状态。',
                                confirmLabel: '确认重置',
                                tone: 'primary',
                                inputConfig: {
                                  label: '设置新密码（至少 6 位）',
                                  type: 'password',
                                  defaultValue: 'teacher123',
                                  minLength: 6,
                                  placeholder: '请输入新密码',
                                },
                                onConfirm: async (np) => {
                                  if (!np) return;
                                  await apiRequest(`/api/v1/admin/teachers/${t.uid}`, {
                                    method: 'PATCH',
                                    role: 'admin',
                                    body: { reset_password: np },
                                  });
                                  setConfirmState(null);
                                  flash(`已重置 ${t.display_name} 的密码并解除锁定`);
                                },
                              })
                            }
                            className="yq-btn-tertiary yq-btn-sm text-xs font-semibold text-[#475569] hover:underline cursor-pointer"
                          >
                            重置密码
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= 纯浏览器零安装 45 席机位与认座管理（PRD V2.0 2.1） ================= */}
          {tab === 'seats' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">机位与认座管理</h1>
                  <p className="text-sm text-[#475569]">
                    支持固定内网 IP 映射和浏览器认座，机房电脑重启后可自动对应原座位号。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload('/api/v1/admin/seats/export', 'seats.csv')}
                  className="yq-btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  导出机位 CSV
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <Globe className="h-5 w-5 shrink-0 text-[#0E3386]" />
                  <div>
                    <div className="font-black text-[#0F172A]">学生机访问地址</div>
                    <div className="mt-0.5 text-[#334155]">
                      学生机使用 Chrome / Edge 浏览器访问：
                      <code className="ml-1 rounded bg-white px-2 py-0.5 font-mono font-bold text-[#0E3386]">
                        {status?.network_address || window.location.origin}
                      </code>
                      <span className="ml-2 text-[#475569]">当前版本 v{status?.client_version ?? APP_VERSION}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const url = status?.network_address || window.location.origin;
                    try {
                      await navigator.clipboard?.writeText(url);
                      flash(`已复制教室访问地址：${url}`, 'ok');
                    } catch {
                      flash(`请手动复制地址：${url}`, 'warn');
                    }
                  }}
                  className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制网址
                </button>
              </div>

              {/* 机房认座模式开关 + 一键按固定 IP 段批量生成 */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="yq-panel flex flex-col justify-between gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-black text-[#0F172A]">
                        <Wifi className="h-4 w-4 text-[#EA5B18]" />
                        机房浏览器认座模式
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                        开启后，在各学生机浏览器中点选 1–{status?.seat_capacity ?? 45} 号座即可完成绑定，关闭后锁定。
                      </p>
                    </div>
                    <StatusPill tone={labClaimMode ? 'orange' : 'neutral'}>
                      {labClaimMode ? '已开启' : '已关闭'}
                    </StatusPill>
                  </div>
                  <button
                    type="button"
                    data-testid="admin-toggle-lab-claim"
                    onClick={async () => {
                      try {
                        const next = !labClaimMode;
                        await apiRequest('/api/v1/admin/lab-claim-mode', {
                          method: 'POST',
                          role: 'admin',
                          body: { enabled: next },
                        });
                        setLabClaimMode(next);
                        await refreshAll();
                        flash(next ? '已开启机房认座模式' : '已关闭机房认座模式');
                      } catch (err) {
                        if (!handleAuthExpired(err)) {
                          flash(err instanceof Error ? err.message : '切换失败', 'err');
                        }
                      }
                    }}
                    className={labClaimMode ? 'yq-btn-primary w-full py-2 text-xs font-bold cursor-pointer' : 'yq-btn-secondary w-full py-2 text-xs font-bold cursor-pointer'}
                  >
                    {labClaimMode ? '关闭机房认座模式' : '开启机房认座模式'}
                  </button>
                </div>

                <div className="yq-panel flex flex-col justify-between gap-3 p-4">
                  <div>
                    <div className="text-sm font-black text-[#0F172A]">按固定 IP 段批量生成机位</div>
                    <p className="mt-1 text-xs text-[#475569]">
                      按机房静态 IP 顺序批量映射 1–{status?.seat_capacity ?? 45} 号机位：
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={batchIpPrefix}
                      onChange={(e) => setBatchIpPrefix(e.target.value)}
                      placeholder="网段如 192.168.10."
                      className="w-36 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs"
                    />
                    <input
                      value={batchIpStart}
                      onChange={(e) => setBatchIpStart(e.target.value)}
                      placeholder="起始主机号 101"
                      className="w-20 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs"
                    />
                    <input
                      value={batchIpCount}
                      onChange={(e) => setBatchIpCount(e.target.value)}
                      placeholder="数量 45"
                      className="w-20 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs"
                    />
                    <button
                      type="button"
                      data-testid="admin-batch-ip-btn"
                      onClick={async () => {
                        try {
                          const r = await apiRequest<{ count: number; range: string }>('/api/v1/admin/seats/batch-ip', {
                            method: 'POST',
                            role: 'admin',
                            body: {
                              ip_prefix: batchIpPrefix.trim(),
                              start_host: Number(batchIpStart),
                              count: Number(batchIpCount),
                            },
                          });
                          await refreshAll();
                          flash(`已一键生成 1–${r.count} 号固定 IP 机位（${r.range}）！`);
                        } catch (err) {
                          if (!handleAuthExpired(err)) {
                            flash(err instanceof Error ? err.message : '批量生成失败', 'err');
                          }
                        }
                      }}
                      className="yq-btn-primary yq-btn-sm cursor-pointer"
                    >
                      一键批量生成
                    </button>
                  </div>
                </div>
              </div>

              {/* Windows 机房系统级管控与原生策略部署包（方案 1 + 方案 2） */}
              <div className="yq-panel flex flex-wrap items-center justify-between gap-4 border-[#C5D6F5] bg-gradient-to-r from-[#F8FAFF] to-white p-5">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-black text-[#0F172A]">Windows 系统级管控与机房母盘策略包</span>
                    <StatusPill tone={onlineAgentsCount > 0 ? 'green' : 'blue'}>
                      后台守护在线 {onlineAgentsCount} 台
                    </StatusPill>
                  </div>
                  <p className="text-xs leading-relaxed text-[#475569]">
                    <strong>双层防脱离方案：</strong>
                    （1）Windows 桌面端内置底层键鼠钩子（拦截 Win / Alt+Tab / Ctrl+Shift+Esc）、多屏肃静黑屏、防强杀 2 秒自拉起守护与远程重启/关机；
                    （2）搭配一键策略包在机房母盘配置原生任务管理器管控、Win 键禁用、开机常驻守护任务及单应用 Kiosk（完全兼容还原卡，支持一键还原）。
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownload('/api/v1/admin/lab-policy-kit', 'lab-policy-kit.zip')}
                    className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    下载 Windows 系统策略部署包 (.zip)
                  </button>
                </div>
              </div>

              {/* 单机位精确编辑 */}
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <input
                  value={editSeatNo}
                  onChange={(e) => setEditSeatNo(e.target.value)}
                  placeholder={`座位号 (1-${MAX_STUDENT_SEATS})`}
                  className="w-28 yq-panel px-3 py-1.5 text-sm"
                />
                <input
                  value={editSeatIp}
                  onChange={(e) => setEditSeatIp(e.target.value)}
                  placeholder="固定内网 IP (如 192.168.10.101)"
                  className="w-52 yq-panel px-3 py-1.5 font-mono text-sm"
                />
                <input
                  value={editSeatMac}
                  onChange={(e) => setEditSeatMac(e.target.value)}
                  placeholder="可选 MAC (仅桌面端兼容)"
                  className="w-52 yq-panel px-3 py-1.5 font-mono text-sm"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const parsedSeat = Number(editSeatNo.trim());
                    if (!editSeatNo.trim() || !Number.isInteger(parsedSeat) || parsedSeat < 1 || parsedSeat > MAX_STUDENT_SEATS) {
                      flash(`请输入有效的座位号（1–${MAX_STUDENT_SEATS} 的整数）`, 'err');
                      return;
                    }
                    const ipClean = editSeatIp.trim();
                    if (ipClean && !/^(\d{1,3}\.){3}\d{1,3}$/.test(ipClean)) {
                      flash('内网 IPv4 地址格式应如 192.168.10.101', 'err');
                      return;
                    }
                    const macClean = editSeatMac.trim().toUpperCase();
                    if (macClean && !/^([0-9A-F]{2}[:-]){5}[0-9A-F]{2}$/.test(macClean)) {
                      flash('MAC 地址格式应如 00:1A:2B:07:01:15', 'err');
                      return;
                    }
                    try {
                      await apiRequest('/api/v1/admin/seats', {
                        method: 'PUT',
                        role: 'admin',
                        body: {
                          seat_no: parsedSeat,
                          ip_address: ipClean || null,
                          mac_address: macClean || null,
                        },
                      });
                      await refreshAll();
                      flash(`已更新 ${parsedSeat} 号机位登记`);
                    } catch (err) {
                      if (!handleAuthExpired(err)) {
                        flash(err instanceof Error ? err.message : '登记失败', 'err');
                      }
                    }
                  }}
                  className="yq-btn-primary cursor-pointer"
                >
                  登记 / 更新单机位
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFF3F8]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">座位号</th>
                      <th scope="col" className="px-4 py-2.5">固定内网 IP</th>
                      <th scope="col" className="px-4 py-2.5">认座方式</th>
                      <th scope="col" className="px-4 py-2.5">浏览器 / MAC 绑定</th>
                      <th scope="col" className="px-4 py-2.5">系统守护</th>
                      <th scope="col" className="px-4 py-2.5">版本</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF3F8]">
                    {seats.map((s) => (
                      <tr key={s.seat_no}>
                        <td className="px-4 py-2.5 font-mono font-bold">{String(s.seat_no).padStart(2, '0')} 号</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-[#0F172A]">{s.ip_address ?? '未分配'}</td>
                        <td className="px-4 py-2.5">
                          <StatusPill tone={s.binding_source === 'ip' ? 'blue' : s.binding_source === 'browser' ? 'green' : 'neutral'}>
                            {s.binding_source === 'ip' ? '固定 IP' : s.binding_source === 'browser' ? '浏览器认座' : '可选 MAC'}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-[#475569]">
                          {s.device_token ? '已绑定浏览器' : s.mac_address ? s.mac_address : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          {s.agent_online ? (
                            <StatusPill tone="green">守护在线</StatusPill>
                          ) : (
                            <span className="text-xs text-[#94A3B8]">未连</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {s.client_version ? (
                            <span className="font-mono text-xs text-[#1D5C3B]">v{s.client_version}</span>
                          ) : (
                            <span className="text-xs text-[#616E7C]">未上报</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
  </>
  );
};
