import React from 'react';
import {
  Download,
  FileArchive,
  Headphones,
  Key,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import { StatusPill } from '../../components/AppChrome';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ConfirmDialogProps } from '../../components/ConfirmModal';
import { apiRequest, downloadApiFile } from '../../api/client';
import type {
  AdminTab,
  AuditLogRow,
  BackupRow,
  CatalogPackRow,
  LicenseStatusResp,
  RemoteSupportLogRow,
  StudentSearchRow,
} from './admin-types';

export interface AdminOpsTabsProps {
  tab: AdminTab;
  runtimeMode?: 'production' | 'demo';
  status: LicenseStatusResp | null;
  catalogPacks: CatalogPackRow[];
  packFileRef: React.RefObject<HTMLInputElement | null>;
  backups: BackupRow[];
  restoreKeyHex: string;
  setRestoreKeyHex: (v: string) => void;
  restoreFileRef: React.RefObject<HTMLInputElement | null>;
  studentQuery: string;
  setStudentQuery: (v: string) => void;
  studentList: StudentSearchRow[];
  setStudentList: (v: StudentSearchRow[]) => void;
  metrics: Record<string, unknown> | null;
  auditLogs: AuditLogRow[];
  remoteLogs: RemoteSupportLogRow[];
  remotePurpose: string;
  setRemotePurpose: (v: string) => void;
  remoteHours: number;
  setRemoteHours: (v: number) => void;
  logSearch: string;
  setLogSearch: (v: string) => void;
  setConfirmState: (v: Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null) => void;
  refreshAll: () => Promise<void>;
  handleAuthExpired: (err: unknown) => boolean;
  handleImportPackOrUpdate: (input: File | string) => Promise<void>;
  handleToggleRemoteSupport: () => Promise<void>;
  setAuthed: (v: boolean) => void;
  setStatus: (v: LicenseStatusResp | null) => void;
  setLoginErr: (v: string | null) => void;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
}

export const AdminOpsTabs: React.FC<AdminOpsTabsProps> = ({
  tab,
  runtimeMode,
  status,
  catalogPacks,
  packFileRef,
  backups,
  restoreKeyHex,
  setRestoreKeyHex,
  restoreFileRef,
  studentQuery,
  setStudentQuery,
  studentList,
  setStudentList,
  metrics,
  auditLogs,
  remoteLogs,
  remotePurpose,
  setRemotePurpose,
  remoteHours,
  setRemoteHours,
  logSearch,
  setLogSearch,
  setConfirmState,
  refreshAll,
  handleAuthExpired,
  handleImportPackOrUpdate,
  handleToggleRemoteSupport,
  setAuthed,
  setStatus,
  setLoginErr,
  flash,
}) => {
  const effectiveRuntimeMode = runtimeMode ?? status?.runtime_mode ?? 'production';
  const showSampleButtons = effectiveRuntimeMode !== 'production';
  const handleDownload = (path: string, fallbackFilename?: string) => {
    void downloadApiFile(path, 'admin', fallbackFilename).catch((err) => {
      if (!handleAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '下载失败', 'err');
      }
    });
  };
  return (
  <>
          {/* ================= 课程包与更新（CL-04 / SV-08 / SV-15） ================= */}
          {tab === 'packs' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">课程包与离线更新</h1>
                  <p className="text-sm text-[#475569]">课程包需配合学校授权文件解锁使用，导入后立即生效，无需重装软件。</p>
                </div>
                <button
                  type="button"
                  onClick={() => packFileRef.current?.click()}
                  className="yq-btn-primary"
                >
                  <Upload className="h-4 w-4" />
                  导入课程包 / 更新包
                </button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {catalogPacks.map((p) => (
                  <div key={p.pack_id} className="yq-panel flex flex-col justify-between p-5">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-[#475569]">{p.pack_id} · v{p.version}</span>
                        <StatusPill tone={p.authorized ? 'green' : p.status === 'phase2' ? 'neutral' : 'orange'}>
                          {p.authorized ? '已授权开通' : p.status === 'phase2' ? '即将推出' : '扩展选配'}
                        </StatusPill>
                      </div>
                      <h3 className="mt-2 text-lg font-black text-[#0F172A]">{p.name}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#475569]">{p.description}</p>
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs">
                      <span>含 {p.unit_count} 个单元 · 包文件：{p.installed ? '已入库' : '未导入'}</span>
                      {showSampleButtons && !p.installed && p.pack_id === 'PACK-SCN-PARK-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_park_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                      {showSampleButtons && !p.installed && p.pack_id === 'PACK-BOT-MICRODUCK-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_microduck_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                      {showSampleButtons && !p.installed && p.pack_id === 'PACK-BOT-FENGHUOLUN-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_fenghuolun_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                      {showSampleButtons && !p.installed && p.pack_id === 'PACK-CAMPUS-CUSTOM-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_campus_custom_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================= 备份与恢复（SV-10 / SV-09） ================= */}
          {tab === 'backup' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">全校数据加密备份与恢复</h1>
                  <p className="text-sm text-[#475569]">每日自动备份至本机备份盘，滚动保留最近 30 天。换机恢复需同步提供主密钥备份与新授权文件。</p>
                </div>
                <div className="yq-btn-group flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownload('/api/v1/admin/master-key/export', 'master-key.txt')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5 yq-panel px-4 py-2 text-sm font-bold hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <Key className="h-4 w-4 text-[#EA5B18]" />
                    导出主密钥备份
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await apiRequest<{ backup: { filename: string } }>('/api/v1/admin/backups', { method: 'POST', role: 'admin' });
                        await refreshAll();
                        flash(`已创建加密备份：${r.backup.filename}`);
                      } catch (err) {
                        if (!handleAuthExpired(err)) {
                          flash(err instanceof Error ? err.message : '手动备份失败', 'err');
                        }
                      }
                    }}
                    className="yq-btn-primary rounded-xl bg-[#EA5B18] px-4 py-2 text-sm font-bold text-white cursor-pointer"
                  >
                    立即手动备份
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <input
                  value={restoreKeyHex}
                  onChange={(e) => setRestoreKeyHex(e.target.value)}
                  placeholder="可选：更换新服务器恢复时粘贴主密钥（本机恢复请留空）"
                  className="flex-1 yq-panel px-3 py-2 font-mono text-xs"
                />
                <input
                  ref={restoreFileRef}
                  type="file"
                  accept=".yqbak"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    e.target.value = '';
                    setConfirmState({
                      title: '从加密备份恢复数据库？',
                      description: `将使用文件「${f.name}」覆盖当前数据库（恢复前系统会自动保留回滚快照，密钥错误时将拒绝恢复）。`,
                      confirmLabel: '确认解密并恢复',
                      tone: 'warn',
                      onConfirm: async () => {
                        const fd = new FormData();
                        fd.append('file', f);
                        if (restoreKeyHex.trim()) fd.append('master_key_hex', restoreKeyHex.trim());
                        try {
                          await apiRequest('/api/v1/admin/backups/restore', { method: 'POST', role: 'admin', body: fd, isFormData: true });
                          setRestoreKeyHex('');
                          setConfirmState(null);
                          try {
                            await refreshAll();
                            flash('已从加密备份成功恢复数据库！');
                          } catch (reErr) {
                            if (handleAuthExpired(reErr)) {
                              setLoginErr('数据库已从加密备份成功恢复！因签名密钥已随备份更新，请重新登录。');
                            } else {
                              flash('数据库已恢复，刷新状态时出错，请手动刷新页面。', 'warn');
                            }
                          }
                        } catch (err) {
                          setConfirmState(null);
                          if (!handleAuthExpired(err)) {
                            flash(err instanceof Error ? err.message : '恢复失败', 'err');
                          }
                        }
                      },
                    });
                  }}
                />
                <button
                  type="button"
                  onClick={() => restoreFileRef.current?.click()}
                  className="yq-btn-secondary"
                >
                  <RotateCcw className="h-4 w-4" />
                  从 U 盘备份文件恢复
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFF3F8]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">备份文件</th>
                      <th scope="col" className="px-4 py-2.5">类型</th>
                      <th scope="col" className="px-4 py-2.5">大小</th>
                      <th scope="col" className="px-4 py-2.5">时间</th>
                      <th scope="col" className="px-4 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF3F8]">
                    {backups.map((b) => (
                      <tr key={b.backup_id}>
                        <td className="px-4 py-2.5 font-mono text-xs">{b.filename}</td>
                        <td className="px-4 py-2.5">
                          <StatusPill tone={b.kind === 'pre_upgrade' ? 'blue' : 'neutral'}>
                            {b.kind === 'auto' ? '每日自动' : b.kind === 'pre_upgrade' ? '升级前备份' : '手动备份'}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-2.5 text-xs">{Math.round(b.size_bytes / 1024)} KB</td>
                        <td className="px-4 py-2.5 text-xs text-[#475569]">{b.created_at.replace('T', ' ').slice(0, 19)}</td>
                        <td className="px-4 py-2.5 text-right space-x-3">
                          <button
                            type="button"
                            onClick={() => handleDownload(`/api/v1/admin/backups/${encodeURIComponent(b.filename)}/download`, b.filename)}
                            className="yq-btn-tertiary yq-btn-sm text-xs font-bold text-[#0E3386] hover:underline cursor-pointer"
                          >
                            下载到 U 盘
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: '恢复到历史加密备份？',
                                description: `将数据库回滚至 ${b.filename}，当前未备份的变更将被覆盖。`,
                                confirmLabel: '确认本机恢复',
                                tone: 'warn',
                                onConfirm: async () => {
                                  try {
                                    await apiRequest('/api/v1/admin/backups/restore', {
                                      method: 'POST',
                                      role: 'admin',
                                      body: { filename: b.filename },
                                    });
                                    setRestoreKeyHex('');
                                    setConfirmState(null);
                                    try {
                                      await refreshAll();
                                      flash(`已成功恢复至备份 ${b.filename}`);
                                    } catch (reErr) {
                                      if (handleAuthExpired(reErr)) {
                                        setLoginErr(`已恢复至备份 ${b.filename}，请重新登录。`);
                                      }
                                    }
                                  } catch (err) {
                                    setConfirmState(null);
                                    if (!handleAuthExpired(err)) {
                                      flash(err instanceof Error ? err.message : '本机恢复失败', 'err');
                                    }
                                  }
                                },
                              })
                            }
                            className="yq-btn-text-danger yq-btn-sm text-xs font-semibold text-[#9A3412] hover:underline cursor-pointer"
                          >
                            本机恢复
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= 数据与删除（按学生彻底删除 SV-18） ================= */}
          {tab === 'data' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-black">按学生清理数据</h1>
                <p className="mt-1 text-sm text-[#475569]">
                  学生转出或毕业时，按学校要求彻底删除该生的花名册信息、作品、运行记录、求助与学习档案。本机备份中的副本随 30 天保留期滚动删除。
                  <strong className="text-[#0F172A]">（注意：此页不展示任何学生作品内容）</strong>
                </p>
              </div>
              <div className="flex gap-2">
                <input
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="按学号、姓名或班级检索…"
                  className="flex-1 rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => void refreshAll()}
                  className="yq-btn-secondary px-5 py-2 text-sm font-bold cursor-pointer"
                >
                  查询
                </button>
              </div>
              <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFF3F8]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">学号</th>
                      <th scope="col" className="px-4 py-2.5">姓名</th>
                      <th scope="col" className="px-4 py-2.5">班级</th>
                      <th scope="col" className="px-4 py-2.5 text-right">彻底删除</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF3F8]">
                    {studentList.map((st) => (
                      <tr key={st.student_no}>
                        <td className="px-4 py-2.5 font-mono">{st.student_no}</td>
                        <td className="px-4 py-2.5 font-bold">{st.name}</td>
                        <td className="px-4 py-2.5 text-[#475569]">{st.class_name}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: `彻底删除 ${st.name}（${st.student_no}）？`,
                                description: '将永久清除该生的花名册、座次、作品、运行记录、求助与学习档案（双人同座时自动保留同桌记录）。本机加密备份副本将随 30 天保留期滚动删除。',
                                confirmLabel: '确认永久删除',
                                tone: 'danger',
                                inputConfig: {
                                  label: `为防止误删，请输入该生学号 ${st.student_no} 确认：`,
                                  placeholder: st.student_no,
                                  mustMatch: st.student_no,
                                },
                                onConfirm: async () => {
                                  try {
                                    const r = await apiRequest<{ removedRuns: number; removedWorks: number; removedEvals: number }>(
                                      `/api/v1/admin/students/${encodeURIComponent(st.student_no)}`,
                                      { method: 'DELETE', role: 'admin' },
                                    );
                                    await refreshAll();
                                    setConfirmState(null);
                                    flash(`已彻底删除该生全部数据（清理运行记录 ${r.removedRuns} 条、作品 ${r.removedWorks} 份、评价 ${r.removedEvals} 条）。`);
                                  } catch (err) {
                                    setConfirmState(null);
                                    if (!handleAuthExpired(err)) {
                                      flash(err instanceof Error ? err.message : '删除学生数据失败', 'err');
                                    }
                                  }
                                },
                              })
                            }
                            className="rounded-lg border border-[#F5BDBD] bg-[#FEECEB] px-3 py-1 text-xs font-bold text-[#B91C1C] hover:bg-[#B91C1C] hover:text-white transition cursor-pointer"
                          >
                            按学号删除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= 日志、脱敏指标与诊断（SV-12 / SV-13 / SV-17） ================= */}
          {tab === 'logs' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-black">运行状态、排障诊断与审计日志</h1>
                <div className="yq-btn-group flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownload('/api/v1/admin/metrics?download=1', 'metrics.json')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="h-4 w-4 text-[#0E3386]" />
                    导出运行统计报告
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload('/api/v1/admin/diagnostics', 'diagnostics.zip')}
                    className="yq-btn-primary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileArchive className="h-4 w-4" />
                    一键导出诊断包
                  </button>
                </div>
              </div>

              {/* 匿名运行指标卡（不含姓名与学号） */}
              {metrics && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ['课堂任务完成率', `${metrics.class_completion_rate_pct}%`],
                    ['平均尝试次数 / 座', `${metrics.avg_runs_per_seat_unit} 次`],
                    ['平均备课用时', `${metrics.avg_prep_duration_min} 分钟`],
                    ['平均求助次数 / 课', `${metrics.avg_helps_per_seat_session} 次`],
                    ['首次完成平均用时', `${metrics.avg_first_completion_min} 分钟`],
                    ['3D 场景平均加载', `${(Number(metrics.avg_scene_load_time_ms ?? 0) / 1000).toFixed(2)} 秒`],
                    ['3D 画面流畅度', `${metrics.avg_viewport_fps} 帧/秒`],
                    ['每百节异常次数', `${metrics.crash_rate_per_100_sessions} 次`],
                  ].map(([k, v]) => (
                    <div key={k} className="yq-panel p-4">
                      <div className="text-xs text-[#475569]">{k}</div>
                      <div className="mt-1 text-xl font-black text-[#0F172A]">{v}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* 远程协助记录 */}
              <div className="yq-panel p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-extrabold">
                      <Headphones className="h-4 w-4 text-[#0E3386]" />
                      远程协助开关与记录
                    </h3>
                    {status && (
                      <StatusPill tone={status.remote_support.enabled ? 'orange' : 'neutral'}>
                        {status.remote_support.enabled ? '已临时开启' : '未开启'}
                      </StatusPill>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <input
                      value={remotePurpose}
                      onChange={(e) => setRemotePurpose(e.target.value)}
                      placeholder="开启事由（将写入审计日志）"
                      className="w-52 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5"
                    />
                    <Select
                      value={remoteHours}
                      onValueChange={(next) => setRemoteHours(Number(next))}
                    >
                      <SelectTrigger
                        aria-label="远程支持有效时长"
                        className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={1}>1 小时</SelectItem>
                        <SelectItem value={2}>2 小时</SelectItem>
                        <SelectItem value={4}>4 小时</SelectItem>
                      </SelectContent>
                    </Select>
                    <button
                      type="button"
                      onClick={() => void handleToggleRemoteSupport()}
                      className={`yq-btn-sm whitespace-nowrap cursor-pointer ${
                        status?.remote_support.enabled
                          ? 'yq-btn-danger'
                          : 'yq-btn-primary'
                      }`}
                    >
                      {status?.remote_support.enabled ? '立即关闭通道' : '经同意后开启'}
                    </button>
                  </div>
                </div>
                {remoteLogs.length > 0 && (
                  <div className="mt-2 divide-y divide-[#EFF3F8] text-xs">
                    {remoteLogs.slice(0, 5).map((r) => (
                      <div key={r.id} className="flex justify-between py-1.5">
                        <span><strong>{r.action === 'enable' ? '开启通道' : '关闭通道'}</strong> · {r.purpose ?? '—'}</span>
                        <span className="text-[#616E7C]">{r.created_at.replace('T', ' ').slice(0, 19)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 操作审计日志（保留不少于 6 个月，参照网络安全法第 23 条） */}
              <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#EFF3F8] px-4 py-2.5 text-xs font-bold text-[#334155]">
                  <span>系统操作审计日志（自动保留不少于 6 个月）</span>
                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#616E7C]" />
                    <input
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="筛选动作或详情关键词…"
                      className="w-full rounded-lg border border-[#E2E8F0] bg-white py-1 pr-2.5 pl-7 text-xs font-normal outline-none focus:border-[#0E3386]"
                    />
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[#EFF3F8] text-xs">
                  {auditLogs
                    .filter((l) => {
                      const q = logSearch.trim().toLowerCase();
                      return (
                        !q ||
                        l.action.toLowerCase().includes(q) ||
                        l.detail.toLowerCase().includes(q) ||
                        l.actor.toLowerCase().includes(q)
                      );
                    })
                    .map((l) => (
                      <div key={l.id} className="flex items-center justify-between gap-4 px-4 py-2 hover:bg-[#F8FAFC]">
                        <div className="min-w-0">
                          <span className="mr-2 rounded bg-[#EFF3F8] px-1.5 py-0.5 font-mono font-bold">{l.action}</span>
                          <span className="text-[#0F172A]">{l.detail}</span>
                        </div>
                        <span className="shrink-0 font-mono text-[#616E7C]">
                          {l.actor} · {l.created_at.replace('T', ' ').slice(0, 19)}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}
  </>
  );
};
