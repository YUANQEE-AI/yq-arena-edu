import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Download,
  FileArchive,
  HardDrive,
  Headphones,
  Key,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserX,
  Wifi,
} from 'lucide-react';
import { MAX_STUDENT_SEATS } from '@yq-edu/shared';
import { StatusPill } from '../../components/AppChrome';
import { ConfirmDialog, type ConfirmDialogProps } from '../../components/ConfirmModal';
import { apiRequest, buildDownloadUrl } from '../../api/client';

type LabOpsSubTab = 'seats' | 'data' | 'backup' | 'diagnostics';

interface SeatRow {
  seat_no: number;
  ip_address: string | null;
  mac_address: string | null;
  device_token: string | null;
  binding_source: string;
  label: string;
  client_version: string | null;
  agent_online?: boolean;
}

interface BackupRow {
  backup_id: string;
  filename: string;
  size_bytes: number;
  kind: string;
  status: string;
  created_at: string;
}

interface StudentSearchRow {
  student_no: string;
  name: string;
  class_name: string;
  semester: string;
}

interface AuditRow {
  id: number;
  actor: string;
  role: string;
  action: string;
  detail: string;
  created_at: string;
}

interface RemoteLogRow {
  id: number;
  action: string;
  actor: string;
  purpose: string | null;
  expires_at: string | null;
  created_at: string;
}

export const TeacherLabOpsTab: React.FC<{
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
}> = ({ onNotify }) => {
  const [subTab, setSubTab] = useState<LabOpsSubTab>('seats');
  const [confirmState, setConfirmState] = useState<Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null>(null);

  // 1. 机位与认座
  const [seats, setSeats] = useState<SeatRow[]>([]);
  const [labClaimMode, setLabClaimMode] = useState(false);
  const [onlineAgentsCount, setOnlineAgentsCount] = useState(0);
  const [batchIpPrefix, setBatchIpPrefix] = useState('192.168.10.');
  const [batchIpStart, setBatchIpStart] = useState('101');
  const [batchIpCount, setBatchIpCount] = useState('45');
  const [editSeatNo, setEditSeatNo] = useState('1');
  const [editSeatIp, setEditSeatIp] = useState('192.168.10.101');
  const [editSeatMac, setEditSeatMac] = useState('');

  // 2. 按学生清理数据
  const [studentQuery, setStudentQuery] = useState('');
  const [studentList, setStudentList] = useState<StudentSearchRow[]>([]);

  // 3. 备份与恢复
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [restoreKeyHex, setRestoreKeyHex] = useState('');
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  // 4. 诊断与远程协助
  const [metrics, setMetrics] = useState<Record<string, unknown> | null>(null);
  const [remoteEnabled, setRemoteEnabled] = useState(false);
  const [remoteExpiresAt, setRemoteExpiresAt] = useState<string | null>(null);
  const [remotePurpose, setRemotePurpose] = useState('经学校同意的课堂设备排障');
  const [remoteHours, setRemoteHours] = useState(2);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [remoteLogs, setRemoteLogs] = useState<RemoteLogRow[]>([]);

  const loadAll = useCallback(async () => {
    try {
      const [sResp, stResp, bResp, mResp, lResp, licResp] = await Promise.all([
        apiRequest<{ seats: SeatRow[]; lab_seat_claim_mode?: boolean; online_agents_count?: number }>('/api/v1/admin/seats', { role: 'teacher' }),
        apiRequest<{ students: StudentSearchRow[] }>(`/api/v1/admin/students/search?q=${encodeURIComponent(studentQuery)}`, { role: 'teacher' }),
        apiRequest<{ backups: BackupRow[] }>('/api/v1/admin/backups', { role: 'teacher' }),
        apiRequest<{ metrics: Record<string, unknown> }>('/api/v1/admin/metrics', { role: 'teacher' }),
        apiRequest<{ audit_logs: AuditRow[]; remote_support_logs: RemoteLogRow[] }>('/api/v1/admin/logs', { role: 'teacher' }),
        apiRequest<{ remote_support?: { enabled: boolean; expires_at: string | null } }>('/api/v1/license/status', { role: 'teacher' }),
      ]);
      setSeats(sResp.seats);
      setLabClaimMode(Boolean(sResp.lab_seat_claim_mode));
      setOnlineAgentsCount(Number(sResp.online_agents_count ?? 0));
      setStudentList(stResp.students);
      setBackups(bResp.backups);
      setMetrics(mResp.metrics);
      setAuditLogs(lResp.audit_logs);
      setRemoteLogs(lResp.remote_support_logs);
      setRemoteEnabled(Boolean(licResp.remote_support?.enabled));
      setRemoteExpiresAt(licResp.remote_support?.expires_at ?? null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载校内机房运维数据失败', 'warn');
    }
  }, [studentQuery, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const subTabs: Array<{ id: LabOpsSubTab; label: string; Icon: React.ElementType }> = [
    { id: 'seats', label: '机位与认座', Icon: Cpu },
    { id: 'data', label: '按学生清理数据', Icon: UserX },
    { id: 'backup', label: '本校备份与恢复', Icon: HardDrive },
    { id: 'diagnostics', label: '诊断与远程协助', Icon: Activity },
  ];

  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-[#0F172A]">本校机房运维</h1>
          <p className="mt-1 text-sm text-[#475569]">
            原实验室管理员中的本校机房运维功能已整合至教师端，便于任课老师直接维护机位、数据清理、本校备份与排障诊断
          </p>
        </div>
        <button type="button" onClick={() => void loadAll()} className="yq-btn-secondary">
          <RefreshCw className="h-4 w-4" />
          刷新状态
        </button>
      </div>

      {/* 子标签切换 */}
      <div className="flex flex-wrap gap-2">
        {subTabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`yq-seg ${subTab === id ? 'yq-seg-active' : ''}`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* ================= 1. 机位登记与认座 ================= */}
      {subTab === 'seats' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="yq-panel flex flex-col justify-between p-5 lg:col-span-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-black text-[#0F172A]">机房浏览器认座模式</h2>
                  <StatusPill tone={labClaimMode ? 'green' : 'neutral'}>
                    {labClaimMode ? '已开启认座' : '常规模式'}
                  </StatusPill>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#475569]">
                  开启后，学生首次打开电脑只需点选桌面编号即可自动持久化绑定机位，重启后免打字直入座位；当前已在线守护终端{' '}
                  <strong className="text-[#0F172A]">{onlineAgentsCount}</strong> 台。
                </p>
              </div>
              <div className="yq-btn-group mt-4">
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest('/api/v1/admin/lab-claim-mode', {
                      method: 'POST',
                      role: 'teacher',
                      body: { enabled: !labClaimMode },
                    });
                    await loadAll();
                    onNotify(labClaimMode ? '已关闭机房认座模式' : '已开启机房认座模式');
                  }}
                  className={labClaimMode ? 'yq-btn-secondary' : 'yq-btn-primary'}
                >
                  <Wifi className="h-4 w-4" />
                  {labClaimMode ? '关闭认座模式' : '开启机房一键认座'}
                </button>
                <a
                  href={buildDownloadUrl('/api/v1/admin/lab-policy-kit', 'teacher')}
                  className="yq-btn-secondary"
                >
                  <Download className="h-4 w-4 text-[#0E3386]" />
                  Windows 机房策略包
                </a>
                <a
                  href={buildDownloadUrl('/api/v1/admin/seats/export', 'teacher')}
                  className="yq-btn-secondary"
                >
                  <Download className="h-4 w-4" />
                  导出机位 CSV
                </a>
              </div>
            </div>

            <div className="yq-panel space-y-3 p-5 lg:col-span-7">
              <h2 className="text-base font-black text-[#0F172A]">一键按固定内网 IP 段批量映射机位</h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-bold text-[#475569]">网段前缀</label>
                  <input
                    value={batchIpPrefix}
                    onChange={(e) => setBatchIpPrefix(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#475569]">起始主机号</label>
                  <input
                    value={batchIpStart}
                    onChange={(e) => setBatchIpStart(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#475569]">机位数量（1–{MAX_STUDENT_SEATS}）</label>
                  <input
                    value={batchIpCount}
                    onChange={(e) => setBatchIpCount(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-[#64748B]">
                  将生成 01–{batchIpCount} 号座对应 {batchIpPrefix}
                  {batchIpStart} 起连续内网 IP
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await apiRequest<{ range: string }>('/api/v1/admin/seats/batch-ip', {
                        method: 'POST',
                        role: 'teacher',
                        body: {
                          ip_prefix: batchIpPrefix,
                          start_host: Number(batchIpStart),
                          count: Number(batchIpCount),
                        },
                      });
                      await loadAll();
                      onNotify(`已批量映射固定 IP 机位：${r.range}`);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : '批量映射失败', 'warn');
                    }
                  }}
                  className="yq-btn-primary yq-btn-sm"
                >
                  生成固定 IP 映射
                </button>
              </div>
            </div>
          </div>

          {/* 单座登记编辑 */}
          <div className="yq-panel p-5">
            <h2 className="text-sm font-black text-[#0F172A]">单座手工登记 / 修正</h2>
            <div className="mt-3 flex flex-wrap items-end gap-2.5">
              <div>
                <label className="block text-xs font-bold text-[#475569]">座位号</label>
                <input
                  value={editSeatNo}
                  onChange={(e) => setEditSeatNo(e.target.value)}
                  className="mt-1 w-24 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div className="min-w-[180px] flex-1">
                <label className="block text-xs font-bold text-[#475569]">固定内网 IP</label>
                <input
                  value={editSeatIp}
                  onChange={(e) => setEditSeatIp(e.target.value)}
                  placeholder="如 192.168.10.107"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div className="min-w-[180px] flex-1">
                <label className="block text-xs font-bold text-[#475569]">网卡 MAC（可选）</label>
                <input
                  value={editSeatMac}
                  onChange={(e) => setEditSeatMac(e.target.value)}
                  placeholder="可选，如 00:1A:2B:07:01:07"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                />
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiRequest('/api/v1/admin/seats', {
                      method: 'PUT',
                      role: 'teacher',
                      body: {
                        seat_no: Number(editSeatNo),
                        ip_address: editSeatIp.trim() || null,
                        mac_address: editSeatMac.trim() || null,
                      },
                    });
                    await loadAll();
                    onNotify(`已保存 ${String(editSeatNo).padStart(2, '0')} 号机位映射`);
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : '保存失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                保存机位
              </button>
            </div>

            <div className="mt-4 max-h-[340px] overflow-y-auto rounded-xl border border-[#E2E8F0]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#EFF3F8] font-bold text-[#475569]">
                  <tr>
                    <th className="px-3.5 py-2.5">座号</th>
                    <th className="px-3.5 py-2.5">固定内网 IP</th>
                    <th className="px-3.5 py-2.5">浏览器认座</th>
                    <th className="px-3.5 py-2.5">网卡 MAC</th>
                    <th className="px-3.5 py-2.5">守护进程</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] bg-white">
                  {seats.map((s) => (
                    <tr key={s.seat_no} className="hover:bg-[#F8FAFC]">
                      <td className="px-3.5 py-2 font-mono font-black text-[#0F172A]">
                        {String(s.seat_no).padStart(2, '0')}
                      </td>
                      <td className="px-3.5 py-2 font-mono text-[#334155]">{s.ip_address || '—'}</td>
                      <td className="px-3.5 py-2">
                        {s.device_token ? <StatusPill tone="blue">已绑定</StatusPill> : <span className="text-[#94A3B8]">未绑定</span>}
                      </td>
                      <td className="px-3.5 py-2 font-mono text-[#64748B]">{s.mac_address || '—'}</td>
                      <td className="px-3.5 py-2">
                        <StatusPill tone={s.agent_online ? 'green' : 'neutral'}>
                          {s.agent_online ? '在线' : '离线'}
                        </StatusPill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= 2. 按学生清理数据 ================= */}
      {subTab === 'data' && (
        <div className="yq-panel space-y-4 p-5">
          <div>
            <h2 className="text-base font-black text-[#0F172A]">按学生彻底删除数据（转出 / 毕业合规清理）</h2>
            <p className="mt-1 text-xs text-[#475569]">
              根据学生隐私保护规范，学生转学或毕业时可按学号一键彻底清除其在本校服务器中的姓名、作品、运行记录与学习档案。
            </p>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
              <input
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
                placeholder="输入学号、姓名或班级名称检索…"
                className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>
            <button type="button" onClick={() => void loadAll()} className="yq-btn-secondary">
              检索
            </button>
          </div>

          <div className="max-h-[420px] overflow-y-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-[#EFF3F8] text-xs font-bold text-[#475569]">
                <tr>
                  <th className="px-4 py-2.5">学号</th>
                  <th className="px-4 py-2.5">姓名</th>
                  <th className="px-4 py-2.5">所属班级</th>
                  <th className="px-4 py-2.5">学期</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] bg-white">
                {studentList.map((st) => (
                  <tr key={st.student_no} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#0E3386]">{st.student_no}</td>
                    <td className="px-4 py-2.5 font-bold text-[#0F172A]">{st.name}</td>
                    <td className="px-4 py-2.5 text-xs text-[#475569]">{st.class_name}</td>
                    <td className="px-4 py-2.5 text-xs text-[#64748B]">{st.semester}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: `彻底删除「${st.name} (${st.student_no})」的全部数据？`,
                            description: '删除后不可撤销，该学生在本校服务器中的所有作品、运行轨迹与学习档案将被永久清空。',
                            confirmLabel: '确认彻底删除',
                            tone: 'danger',
                            onConfirm: async () => {
                              await apiRequest(`/api/v1/admin/students/${encodeURIComponent(st.student_no)}`, {
                                method: 'DELETE',
                                role: 'teacher',
                              });
                              setConfirmState(null);
                              await loadAll();
                              onNotify(`已彻底删除 ${st.name}（${st.student_no}）的全部校内数据`);
                            },
                          })
                        }
                        className="yq-btn-danger yq-btn-sm"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        彻底删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= 3. 本校数据加密备份与恢复 ================= */}
      {subTab === 'backup' && (
        <div className="space-y-4">
          <div className="yq-panel flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="text-base font-black text-[#0F172A]">本校数据加密备份（滚动保留 30 天）</h2>
              <p className="mt-1 text-xs text-[#475569]">
                备份文件采用高强度加密保护，导出至 U 盘或校内网盘保存；更换电脑恢复时需配套主密钥文件。
              </p>
            </div>
            <div className="yq-btn-group">
              <button
                type="button"
                onClick={async () => {
                  await apiRequest('/api/v1/admin/backups', { method: 'POST', role: 'teacher', body: {} });
                  await loadAll();
                  onNotify('已成功创建本校最新加密备份');
                }}
                className="yq-btn-primary"
              >
                <HardDrive className="h-4 w-4" />
                立即创建加密备份
              </button>
              <a
                href={buildDownloadUrl('/api/v1/admin/master-key/export', 'teacher')}
                className="yq-btn-secondary"
              >
                <Key className="h-4 w-4 text-[#0E3386]" />
                导出加密主密钥
              </a>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <div className="yq-panel overflow-hidden lg:col-span-7">
              <div className="border-b border-[#E2E8F0] px-5 py-3 text-sm font-black text-[#0F172A]">
                历史备份清单（{backups.length} 份）
              </div>
              <div className="divide-y divide-[#E2E8F0]">
                {backups.map((b) => (
                  <div key={b.backup_id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                    <div>
                      <div className="font-mono font-bold text-[#0F172A]">{b.filename}</div>
                      <div className="mt-0.5 text-[#64748B]">
                        {b.created_at.slice(0, 19).replace('T', ' ')} · {(b.size_bytes / 1024).toFixed(1)} KB · {b.kind}
                      </div>
                    </div>
                    <a
                      href={buildDownloadUrl(`/api/v1/admin/backups/${encodeURIComponent(b.filename)}/download`, 'teacher')}
                      className="yq-btn-secondary yq-btn-sm"
                    >
                      <Download className="h-3.5 w-3.5 text-[#0E3386]" />
                      导出 U 盘
                    </a>
                  </div>
                ))}
                {backups.length === 0 && <div className="p-8 text-center text-sm text-[#64748B]">暂无加密备份</div>}
              </div>
            </div>

            <div className="yq-panel space-y-3 p-5 lg:col-span-5">
              <h2 className="text-sm font-black text-[#0F172A]">从加密备份恢复本校数据</h2>
              <p className="text-xs text-[#475569]">
                本机恢复留空主密钥即可；如为跨机器迁移恢复，请粘贴之前导出的 64 位主密钥。
              </p>
              <input
                value={restoreKeyHex}
                onChange={(e) => setRestoreKeyHex(e.target.value)}
                placeholder="可选：跨机恢复主密钥 Hex"
                className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-xs outline-none"
              />
              <input
                ref={restoreFileRef}
                type="file"
                accept=".yqbak"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const fd = new FormData();
                  fd.append('file', file);
                  if (restoreKeyHex.trim()) fd.append('master_key_hex', restoreKeyHex.trim());
                  try {
                    await apiRequest('/api/v1/admin/backups/restore', {
                      method: 'POST',
                      role: 'teacher',
                      body: fd,
                      isFormData: true,
                    });
                    await loadAll();
                    onNotify('已从加密备份成功恢复本校数据');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : '恢复失败', 'warn');
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => restoreFileRef.current?.click()}
                className="yq-btn-secondary w-full"
              >
                <Upload className="h-4 w-4" />
                选择 .yqbak 文件并恢复
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 4. 诊断导出与远程协助开关 ================= */}
      {subTab === 'diagnostics' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="yq-panel flex flex-col justify-between p-5">
              <div>
                <h2 className="text-base font-black text-[#0F172A]">脱敏排障诊断包导出</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
                  自动打包本校运行状态、机位状态与审计日志，并严格剔除全部学生姓名、学号及作品内容，可放心发送售后工程师排障。
                </p>
                {metrics && (
                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                    {Object.entries(metrics).slice(0, 6).map(([k, v]) => (
                      <div key={k} className="truncate">
                        <span className="text-[#64748B]">{k}：</span>
                        <strong className="font-mono text-[#0F172A]">{String(v ?? '—')}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="yq-btn-group mt-4">
                <a href={buildDownloadUrl('/api/v1/admin/diagnostics', 'teacher')} className="yq-btn-primary">
                  <FileArchive className="h-4 w-4" />
                  一键导出脱敏诊断包 (.zip)
                </a>
                <a href={buildDownloadUrl('/api/v1/admin/metrics?download=1', 'teacher')} className="yq-btn-secondary">
                  <Download className="h-4 w-4" />
                  导出运行指标 JSON
                </a>
              </div>
            </div>

            <div className="yq-panel flex flex-col justify-between p-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                    <Headphones className="h-4.5 w-4.5 text-[#0E3386]" />
                    临时远程协助通道
                  </h2>
                  <StatusPill tone={remoteEnabled ? 'orange' : 'neutral'}>
                    {remoteEnabled ? '临时开启中' : '默认关闭'}
                  </StatusPill>
                </div>
                <p className="text-xs text-[#475569]">
                  默认关闭；仅在需要远程协助排障时由学校教师临时开启，到期自动关闭并记录操作审计。
                  {remoteEnabled && remoteExpiresAt && (
                    <span className="ml-1 font-bold text-[#EA5B18]">
                      到期时间：{remoteExpiresAt.slice(0, 19).replace('T', ' ')}
                    </span>
                  )}
                </p>
                <div className="flex gap-2">
                  <input
                    value={remotePurpose}
                    onChange={(e) => setRemotePurpose(e.target.value)}
                    className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs outline-none"
                    placeholder="填写开启事由"
                  />
                  <select
                    value={remoteHours}
                    onChange={(e) => setRemoteHours(Number(e.target.value))}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-bold outline-none"
                  >
                    <option value={1}>1 小时</option>
                    <option value={2}>2 小时</option>
                    <option value={4}>4 小时</option>
                    <option value={8}>8 小时</option>
                  </select>
                </div>
              </div>
              <div className="mt-4">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiRequest('/api/v1/admin/remote-support', {
                        method: 'POST',
                        role: 'teacher',
                        body: {
                          enabled: !remoteEnabled,
                          duration_hours: remoteHours,
                          purpose: remotePurpose,
                        },
                      });
                      await loadAll();
                      onNotify(remoteEnabled ? '已关闭临时远程协助通道' : `已临时开启远程协助 ${remoteHours} 小时`);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : '操作失败', 'warn');
                    }
                  }}
                  className={remoteEnabled ? 'yq-btn-danger' : 'yq-btn-secondary'}
                >
                  {remoteEnabled ? '立即关闭远程协助' : '经学校同意临时开启'}
                </button>
              </div>
            </div>
          </div>

          <div className="yq-panel overflow-hidden">
            <div className="border-b border-[#E2E8F0] px-5 py-3 text-sm font-black text-[#0F172A]">
              本校近期运维与远程协助记录（{remoteLogs.length} 条协助 / {auditLogs.length} 条审计）
            </div>
            <div className="max-h-[260px] divide-y divide-[#E2E8F0] overflow-y-auto">
              {auditLogs.slice(0, 30).map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#0E3386]">{l.actor}</span>
                    <span className="mx-1.5 text-[#CBD5E1]">·</span>
                    <span className="text-[#334155]">{l.detail}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#64748B]">
                    {l.created_at.slice(0, 19).replace('T', ' ')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
