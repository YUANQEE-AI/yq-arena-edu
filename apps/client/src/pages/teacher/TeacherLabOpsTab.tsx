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
import { apiRequest, downloadApiFile } from '../../api/client';
import { useI18n } from '../../i18n';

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
  const { tx, tDyn } = useI18n();
  const txRef = useRef(tx);
  txRef.current = tx;
  const handleDownload = (path: string, fallbackFilename?: string) => {
    void downloadApiFile(path, 'teacher', fallbackFilename).catch((err) => {
      onNotify(
        err instanceof Error ? err.message : tx('下载失败', 'Falha ao transferir', 'Download failed'),
        'warn',
      );
    });
  };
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
  const [remotePurpose, setRemotePurpose] = useState(() =>
    tx('经学校同意的课堂设备排障', 'Manutenção autorizada pela escola', 'School-authorized lab troubleshooting', '經學校同意的課堂設備排障'),
  );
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
      onNotify(
        err instanceof Error
          ? err.message
          : txRef.current('加载校内机房运维数据失败', 'Falha ao carregar dados de operação da sala', 'Failed to load lab operations data', '載入校內機房維運數據失敗'),
        'warn',
      );
    }
  }, [studentQuery, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const subTabs: Array<{ id: LabOpsSubTab; label: string; Icon: React.ElementType }> = [
    { id: 'seats', label: tx('机位与认座', 'Postos e Lugares', 'Seats & Binding', '機位與認座'), Icon: Cpu },
    { id: 'data', label: tx('按学生清理数据', 'Limpeza por Aluno', 'Student Data Erasure', '按學生清理數據'), Icon: UserX },
    { id: 'backup', label: tx('本校备份与恢复', 'Cópias e Restauro', 'Backup & Restore', '本校備份與恢復'), Icon: HardDrive },
    { id: 'diagnostics', label: tx('诊断与远程协助', 'Diagnóstico e Suporte', 'Diagnostics & Support', '診斷與遠端協助'), Icon: Activity },
  ];

  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-[#0F172A]">{tx('机房运维', 'Operações da Sala', 'Lab Operations', '機房維運')}</h1>
        </div>
        <button type="button" onClick={() => void loadAll()} className="yq-btn-secondary">
          <RefreshCw className="h-4 w-4" />
          {tx('刷新状态', 'Atualizar', 'Refresh Status', '重新整理狀態')}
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
                  <h2 className="text-base font-black text-[#0F172A]">{tx('机房浏览器认座模式', 'Modo de Reivindicação no Navegador', 'Browser Seat Claim Mode', '機房瀏覽器認座模式')}</h2>
                  <StatusPill tone={labClaimMode ? 'green' : 'neutral'}>
                    {labClaimMode ? tx('已开启认座', 'Reivindicação Ativa', 'Claim Mode On', '已開啟認座') : tx('常规模式', 'Modo Normal', 'Standard Mode', '常規模式')}
                  </StatusPill>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#475569]">
                  {tx('在线守护终端', 'Postos com agente online:', 'Online guard terminals:', '在線守護終端')}{' '}
                  <strong className="text-[#0F172A]">{onlineAgentsCount}</strong>
                  {tx(
                    ' 台 · 开启后学生首次点选座位号即可绑定机位',
                    ' · Quando ativo, os alunos vinculam o posto ao selecionar o lugar pela 1.ª vez',
                    ' · When enabled, students bind seats on their first seat selection',
                    ' 台 · 開啟後學生首次點選座位號即可綁定機位',
                  )}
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
                    onNotify(
                      labClaimMode
                        ? tx('已关闭机房认座模式', 'Modo de reivindicação desativado', 'Seat claim mode disabled', '已關閉機房認座模式')
                        : tx('已开启机房认座模式', 'Modo de reivindicação ativado', 'Seat claim mode enabled', '已開啟機房認座模式'),
                    );
                  }}
                  className={labClaimMode ? 'yq-btn-secondary' : 'yq-btn-primary'}
                >
                  <Wifi className="h-4 w-4" />
                  {labClaimMode
                    ? tx('关闭认座模式', 'Desativar Reivindicação', 'Disable Claim Mode', '關閉認座模式')
                    : tx('开启机房一键认座', 'Ativar Reivindicação de Lugar', 'Enable Seat Claim Mode', '開啟機房一鍵認座')}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('/api/v1/admin/lab-policy-kit', 'lab-policy-kit.zip')}
                  className="yq-btn-secondary cursor-pointer"
                >
                  <Download className="h-4 w-4 text-[#0E3386]" />
                  {tx('Windows 机房策略包', 'Pacote de Política Windows', 'Windows Lab Policy Pack', 'Windows 機房策略包')}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('/api/v1/admin/seats/export', 'seats.csv')}
                  className="yq-btn-secondary cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  {tx('导出机位 CSV', 'Exportar Postos CSV', 'Export Seats CSV', '匯出機位 CSV')}
                </button>
              </div>
            </div>

            <div className="yq-panel space-y-3 p-5 lg:col-span-7">
              <h2 className="text-base font-black text-[#0F172A]">
                {tx('一键按固定内网 IP 段批量映射机位', 'Mapeamento em Lote por Gama de IP Local', 'Batch Map Seats by Fixed LAN IP Range', '一鍵按固定內網 IP 段批次映射機位')}
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-bold text-[#475569]">{tx('网段前缀', 'Prefixo de Rede', 'Subnet Prefix', '網段前綴')}</label>
                  <input
                    value={batchIpPrefix}
                    onChange={(e) => setBatchIpPrefix(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#475569]">{tx('起始主机号', 'Host Inicial', 'Start Host #', '起始主機號')}</label>
                  <input
                    value={batchIpStart}
                    onChange={(e) => setBatchIpStart(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#475569]">
                    {tx(`机位数量（1–${MAX_STUDENT_SEATS}）`, `N.º de Postos (1–${MAX_STUDENT_SEATS})`, `Seat Count (1–${MAX_STUDENT_SEATS})`, `機位數量（1–${MAX_STUDENT_SEATS}）`)}
                  </label>
                  <input
                    value={batchIpCount}
                    onChange={(e) => setBatchIpCount(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-[#64748B]">
                  {tx(
                    `将生成 01–${batchIpCount} 号座对应 ${batchIpPrefix}${batchIpStart} 起连续内网 IP`,
                    `Gerará os lugares 01–${batchIpCount} a partir do IP ${batchIpPrefix}${batchIpStart}`,
                    `Maps seats 01–${batchIpCount} sequentially starting from ${batchIpPrefix}${batchIpStart}`,
                    `將產生 01–${batchIpCount} 號座對應 ${batchIpPrefix}${batchIpStart} 起連續內網 IP`,
                  )}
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
                      onNotify(
                        tx(
                          `已批量映射固定 IP 机位：${r.range}`,
                          `Postos mapeados por IP fixo: ${r.range}`,
                          `Batch mapped fixed-IP seats: ${r.range}`,
                          `已批次映射固定 IP 機位：${r.range}`,
                        ),
                      );
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : tx('批量映射失败', 'Falha no mapeamento em lote', 'Batch mapping failed', '批次映射失敗'), 'warn');
                    }
                  }}
                  className="yq-btn-primary yq-btn-sm"
                >
                  {tx('生成固定 IP 映射', 'Gerar Mapeamento IP', 'Generate IP Mapping', '產生固定 IP 映射')}
                </button>
              </div>
            </div>
          </div>

          {/* 单座登记编辑 */}
          <div className="yq-panel p-5">
            <h2 className="text-sm font-black text-[#0F172A]">{tx('单座手工登记 / 修正', 'Registo / Correção Individual de Posto', 'Manual Seat Registration / Edit', '單座手動登記 / 修正')}</h2>
            <div className="mt-3 flex flex-wrap items-end gap-2.5">
              <div>
                <label className="block text-xs font-bold text-[#475569]">{tx('座位号', 'Lugar', 'Seat #', '座位號')}</label>
                <input
                  value={editSeatNo}
                  onChange={(e) => setEditSeatNo(e.target.value)}
                  className="mt-1 w-24 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div className="min-w-[180px] flex-1">
                <label className="block text-xs font-bold text-[#475569]">{tx('固定内网 IP', 'IP Local Fixo', 'Fixed LAN IP', '固定內網 IP')}</label>
                <input
                  value={editSeatIp}
                  onChange={(e) => setEditSeatIp(e.target.value)}
                  placeholder={tx('如 192.168.10.107', 'ex.: 192.168.10.107', 'e.g., 192.168.10.107', '如 192.168.10.107')}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div className="min-w-[180px] flex-1">
                <label className="block text-xs font-bold text-[#475569]">{tx('网卡 MAC（可选）', 'Endereço MAC (Opcional)', 'MAC Address (Optional)', '網卡 MAC（選填）')}</label>
                <input
                  value={editSeatMac}
                  onChange={(e) => setEditSeatMac(e.target.value)}
                  placeholder={tx('可选，如 00:1A:2B:07:01:07', 'Opcional, ex.: 00:1A:2B:07:01:07', 'Optional, e.g., 00:1A:2B:07:01:07', '選填，如 00:1A:2B:07:01:07')}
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
                    onNotify(
                      tx(
                        `已保存 ${String(editSeatNo).padStart(2, '0')} 号机位映射`,
                        `Mapeamento do lugar ${String(editSeatNo).padStart(2, '0')} guardado`,
                        `Saved mapping for seat ${String(editSeatNo).padStart(2, '0')}`,
                        `已儲存 ${String(editSeatNo).padStart(2, '0')} 號機位映射`,
                      ),
                    );
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : tx('保存失败', 'Falha ao guardar', 'Failed to save', '儲存失敗'), 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                {tx('保存机位', 'Guardar Posto', 'Save Seat', '儲存機位')}
              </button>
            </div>

            <div className="mt-4 max-h-[340px] overflow-y-auto rounded-xl border border-[#E2E8F0]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#EFF3F8] font-bold text-[#475569]">
                  <tr>
                    <th scope="col" className="px-3.5 py-2.5">{tx('座号', 'Lugar', 'Seat', '座號')}</th>
                    <th scope="col" className="px-3.5 py-2.5">{tx('固定内网 IP', 'IP Local Fixo', 'Fixed LAN IP', '固定內網 IP')}</th>
                    <th scope="col" className="px-3.5 py-2.5">{tx('浏览器认座', 'Vínculo Browser', 'Browser Binding', '瀏覽器認座')}</th>
                    <th scope="col" className="px-3.5 py-2.5">{tx('网卡 MAC', 'MAC', 'MAC Address', '網卡 MAC')}</th>
                    <th scope="col" className="px-3.5 py-2.5">{tx('守护进程', 'Agente', 'Guard Agent', '守護進程')}</th>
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
                        {s.device_token ? (
                          <StatusPill tone="blue">{tx('已绑定', 'Vinculado', 'Bound', '已綁定')}</StatusPill>
                        ) : (
                          <span className="text-[#94A3B8]">{tx('未绑定', 'Não vinculado', 'Unbound', '未綁定')}</span>
                        )}
                      </td>
                      <td className="px-3.5 py-2 font-mono text-[#64748B]">{s.mac_address || '—'}</td>
                      <td className="px-3.5 py-2">
                        <StatusPill tone={s.agent_online ? 'green' : 'neutral'}>
                          {s.agent_online ? tx('在线', 'Online', 'Online', '在線') : tx('离线', 'Offline', 'Offline', '離線')}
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
            <h2 className="text-base font-black text-[#0F172A]">{tx('按学生清理数据', 'Eliminação de Dados por Aluno', 'Erase Data by Student', '按學生清理數據')}</h2>
            <p className="mt-1 text-xs text-[#475569]">
              {tx(
                '按学号检索并彻底删除学生作品、运行记录与学习档案（不可恢复）',
                'Pesquise por n.º de aluno e elimine definitivamente trabalhos, execuções e portefólio (irreversível)',
                'Search by student ID to permanently delete student works, run history, and portfolio (irreversible)',
                '按學號檢索並徹底刪除學生作品、執行記錄與學習檔案（不可恢復）',
              )}
            </p>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
              <input
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
                placeholder={tx('输入学号、姓名或班级名称检索…', 'Pesquisar por n.º de aluno, nome ou turma…', 'Search by student ID, name, or class…', '輸入學號、姓名或班級名稱檢索…')}
                className="h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>
            <button type="button" onClick={() => void loadAll()} className="yq-btn-secondary">
              {tx('检索', 'Pesquisar', 'Search', '檢索')}
            </button>
          </div>

          <div className="max-h-[420px] overflow-y-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-[#EFF3F8] text-xs font-bold text-[#475569]">
                <tr>
                  <th scope="col" className="px-4 py-2.5">{tx('学号', 'N.º Aluno', 'Student ID', '學號')}</th>
                  <th scope="col" className="px-4 py-2.5">{tx('姓名', 'Nome', 'Name', '姓名')}</th>
                  <th scope="col" className="px-4 py-2.5">{tx('所属班级', 'Turma', 'Class', '所屬班級')}</th>
                  <th scope="col" className="px-4 py-2.5">{tx('学期', 'Semestre', 'Semester', '學期')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right">{tx('操作', 'Ação', 'Action', '操作')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] bg-white">
                {studentList.map((st) => (
                  <tr key={st.student_no} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#0E3386]">{st.student_no}</td>
                    <td className="px-4 py-2.5 font-bold text-[#0F172A]">{st.name}</td>
                    <td className="px-4 py-2.5 text-xs text-[#475569]">{tDyn(st.class_name)}</td>
                    <td className="px-4 py-2.5 text-xs text-[#64748B]">{tDyn(st.semester)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: tx(
                              `彻底删除「${st.name} (${st.student_no})」的全部数据？`,
                              `Eliminar definitivamente todos os dados de "${st.name} (${st.student_no})"?`,
                              `Permanently delete all data for "${st.name} (${st.student_no})"?`,
                              `徹底刪除「${st.name} (${st.student_no})」的全部數據？`,
                            ),
                            description: tx(
                              '删除后不可撤销，该学生在本校服务器中的所有作品、运行轨迹与学习档案将被永久清空。',
                              'Ação irreversível: todos os trabalhos, trajetórias e portefólio deste aluno neste servidor serão apagados permanentemente.',
                              'This cannot be undone. All works, run logs, and portfolio records for this student on this server will be permanently erased.',
                              '刪除後不可復原，該學生在本校伺服器中的所有作品、執行軌跡與學習檔案將被永久清空。',
                            ),
                            confirmLabel: tx('确认彻底删除', 'Confirmar Eliminação', 'Permanently Delete', '確認徹底刪除'),
                            tone: 'danger',
                            onConfirm: async () => {
                              try {
                                await apiRequest(`/api/v1/admin/students/${encodeURIComponent(st.student_no)}`, {
                                  method: 'DELETE',
                                  role: 'teacher',
                                });
                                setConfirmState(null);
                                await loadAll();
                                onNotify(
                                  tx(
                                    `已彻底删除 ${st.name}（${st.student_no}）的全部校内数据`,
                                    `Todos os dados de ${st.name} (${st.student_no}) foram eliminados`,
                                    `Permanently deleted all data for ${st.name} (${st.student_no})`,
                                    `已徹底刪除 ${st.name}（${st.student_no}）的全部校內數據`,
                                  ),
                                );
                              } catch (err) {
                                setConfirmState(null);
                                onNotify(
                                  err instanceof Error
                                    ? err.message
                                    : tx('仅管理员可执行此操作', 'Apenas o administrador pode executar esta ação', 'Admin privileges required for this action', '僅管理員可執行此操作'),
                                  'warn',
                                );
                              }
                            },
                          })
                        }
                        className="yq-btn-danger yq-btn-sm"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {tx('彻底删除', 'Eliminar', 'Delete Permanently', '徹底刪除')}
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
              <h2 className="text-base font-black text-[#0F172A]">
                {tx('本校数据加密备份（滚动保留 30 天）', 'Cópias de Segurança Encriptadas (retenção de 30 dias)', 'Encrypted Campus Backups (30-Day Rolling)', '本校數據加密備份（滾動保留 30 天）')}
              </h2>
              <p className="mt-1 text-xs text-[#475569]">
                {tx(
                  '备份文件采用高强度加密保护，导出至 U 盘或校内网盘保存；更换电脑恢复时需配套主密钥文件。',
                  'Os ficheiros de cópia são encriptados e podem ser guardados em pen USB ou rede escolar; o restauro noutro computador requer a chave mestra.',
                  'Backup files use strong encryption for storage on USB drives or campus network shares; restoring on another server requires the master key file.',
                  '備份檔案採用高強度加密保護，匯出至 USB 隨身碟或校內網盤儲存；更換電腦恢復時需配套主金鑰檔案。',
                )}
              </p>
            </div>
            <div className="yq-btn-group">
              <button
                type="button"
                onClick={async () => {
                  await apiRequest('/api/v1/admin/backups', { method: 'POST', role: 'teacher', body: {} });
                  await loadAll();
                  onNotify(tx('已成功创建本校最新加密备份', 'Cópia de segurança encriptada criada com sucesso', 'Encrypted backup created successfully', '已成功建立本校最新加密備份'));
                }}
                className="yq-btn-primary"
              >
                <HardDrive className="h-4 w-4" />
                {tx('立即创建加密备份', 'Criar Cópia Agora', 'Create Backup Now', '立即建立加密備份')}
              </button>
              <button
                type="button"
                onClick={() => handleDownload('/api/v1/admin/master-key/export', 'master-key.txt')}
                className="yq-btn-secondary cursor-pointer"
              >
                <Key className="h-4 w-4 text-[#0E3386]" />
                {tx('导出加密主密钥', 'Exportar Chave Mestra', 'Export Master Key', '匯出加密主金鑰')}
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            <div className="yq-panel overflow-hidden lg:col-span-7">
              <div className="border-b border-[#E2E8F0] px-5 py-3 text-sm font-black text-[#0F172A]">
                {tx(`历史备份清单（${backups.length} 份）`, `Histórico de Cópias (${backups.length})`, `Backup History (${backups.length})`, `歷史備份清單（${backups.length} 份）`)}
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
                    <button
                      type="button"
                      onClick={() => handleDownload(`/api/v1/admin/backups/${encodeURIComponent(b.filename)}/download`, b.filename)}
                      className="yq-btn-secondary yq-btn-sm cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5 text-[#0E3386]" />
                      {tx('导出 U 盘', 'Transferir', 'Download', '匯出隨身碟')}
                    </button>
                  </div>
                ))}
                {backups.length === 0 && (
                  <div className="p-8 text-center text-sm text-[#64748B]">
                    {tx('暂无加密备份', 'Sem cópias de segurança', 'No encrypted backups yet', '暫無加密備份')}
                  </div>
                )}
              </div>
            </div>

            <div className="yq-panel space-y-3 p-5 lg:col-span-5">
              <h2 className="text-sm font-black text-[#0F172A]">
                {tx('从加密备份恢复本校数据', 'Restaurar Dados a Partir de Cópia Encriptada', 'Restore Campus Data from Backup', '從加密備份恢復本校數據')}
              </h2>
              <p className="text-xs text-[#475569]">
                {tx(
                  '本机恢复留空主密钥即可；如为跨机器迁移恢复，请粘贴之前导出的 64 位主密钥。',
                  'Deixe a chave vazia para restauro no mesmo servidor; para migração para outro equipamento, cole a chave mestra de 64 caracteres.',
                  'Leave the master key blank for same-machine restore; paste the 64-char exported master key when migrating to another computer.',
                  '本機恢復留空主金鑰即可；如為跨機器遷移恢復，請貼上之前匯出的 64 位主金鑰。',
                )}
              </p>
              <input
                value={restoreKeyHex}
                onChange={(e) => setRestoreKeyHex(e.target.value)}
                placeholder={tx('可选：跨机恢复主密钥 Hex', 'Opcional: Chave Mestra Hex (migração)', 'Optional: Master Key Hex (cross-machine)', '選填：跨機恢復主金鑰 Hex')}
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
                    onNotify(tx('已从加密备份成功恢复本校数据', 'Dados restaurados com sucesso a partir da cópia encriptada', 'Campus data restored from encrypted backup', '已從加密備份成功恢復本校數據'));
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : tx('恢复失败', 'Falha no restauro', 'Restore failed', '恢復失敗'), 'warn');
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
                {tx('选择 .yqbak 文件并恢复', 'Selecionar Ficheiro .yqbak e Restaurar', 'Select .yqbak File & Restore', '選擇 .yqbak 檔案並恢復')}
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
                <h2 className="text-base font-black text-[#0F172A]">{tx('排障诊断包导出', 'Exportar Pacote de Diagnóstico', 'Export Diagnostics Bundle', '排障診斷包匯出')}</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
                  {tx(
                    '导出系统运行状态与脱敏诊断日志（不含学生个人信息）',
                    'Exporta o estado do sistema e registos anonimizados (sem dados pessoais de alunos)',
                    'Exports system status and anonymized diagnostic logs (no student personal data)',
                    '匯出系統執行狀態與脫敏診斷日誌（不含學生個人資訊）',
                  )}
                </p>
                {metrics && (
                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                    {Object.entries(metrics).slice(0, 6).map(([k, v]) => (
                      <div key={k} className="truncate">
                        <span className="text-[#64748B]">{k}{tx('：', ': ', ': ', '：')}</span>
                        <strong className="font-mono text-[#0F172A]">{String(v ?? '—')}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="yq-btn-group mt-4">
                <button
                  type="button"
                  onClick={() => handleDownload('/api/v1/admin/diagnostics', 'diagnostics.zip')}
                  className="yq-btn-primary cursor-pointer"
                >
                  <FileArchive className="h-4 w-4" />
                  {tx('一键导出脱敏诊断包 (.zip)', 'Exportar Diagnóstico (.zip)', 'Export Diagnostics (.zip)', '一鍵匯出脫敏診斷包 (.zip)')}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('/api/v1/admin/metrics?download=1', 'metrics.json')}
                  className="yq-btn-secondary cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  {tx('导出运行指标 JSON', 'Exportar Métricas JSON', 'Export Metrics JSON', '匯出執行指標 JSON')}
                </button>
              </div>
            </div>

            <div className="yq-panel flex flex-col justify-between p-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                    <Headphones className="h-4.5 w-4.5 text-[#0E3386]" />
                    {tx('临时远程协助通道', 'Acesso Temporário de Suporte Remoto', 'Temporary Remote Support', '臨時遠端協助通道')}
                  </h2>
                  <StatusPill tone={remoteEnabled ? 'orange' : 'neutral'}>
                    {remoteEnabled ? tx('临时开启中', 'Ativo Temporariamente', 'Temporarily Active', '臨時開啟中') : tx('默认关闭', 'Desativado por Predefinição', 'Off by Default', '預設關閉')}
                  </StatusPill>
                </div>
                <p className="text-xs text-[#475569]">
                  {tx('默认关闭，开启后到期自动关闭并记录审计。', 'Desativado por predefinição; expira automaticamente com registo de auditoria.', 'Disabled by default; automatically expires with full audit logging.', '預設關閉，開啟後到期自動關閉並記錄稽核。')}
                  {remoteEnabled && remoteExpiresAt && (
                    <span className="ml-1 font-bold text-[#EA5B18]">
                      {tx('到期时间：', 'Expira em: ', 'Expires at: ', '到期時間：')}{remoteExpiresAt.slice(0, 19).replace('T', ' ')}
                    </span>
                  )}
                </p>
                <div className="flex gap-2">
                  <input
                    value={remotePurpose}
                    onChange={(e) => setRemotePurpose(e.target.value)}
                    className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs outline-none"
                    placeholder={tx('填写开启事由', 'Motivo da ativação', 'Reason for enabling', '填寫開啟事由')}
                  />
                  <select
                    value={remoteHours}
                    onChange={(e) => setRemoteHours(Number(e.target.value))}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-bold outline-none"
                  >
                    <option value={1}>{tx('1 小时', '1 hora', '1 hour', '1 小時')}</option>
                    <option value={2}>{tx('2 小时', '2 horas', '2 hours', '2 小時')}</option>
                    <option value={4}>{tx('4 小时', '4 horas', '4 hours', '4 小時')}</option>
                    <option value={8}>{tx('8 小时', '8 horas', '8 hours', '8 小時')}</option>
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
                      onNotify(
                        remoteEnabled
                          ? tx('已关闭临时远程协助通道', 'Suporte remoto desativado', 'Remote support disabled', '已關閉臨時遠端協助通道')
                          : tx(`已临时开启远程协助 ${remoteHours} 小时`, `Suporte remoto ativado por ${remoteHours} hora(s)`, `Remote support enabled for ${remoteHours} hour(s)`, `已臨時開啟遠端協助 ${remoteHours} 小時`),
                      );
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : tx('操作失败', 'Operação falhada', 'Operation failed', '操作失敗'), 'warn');
                    }
                  }}
                  className={remoteEnabled ? 'yq-btn-danger' : 'yq-btn-secondary'}
                >
                  {remoteEnabled
                    ? tx('立即关闭远程协助', 'Desativar Suporte Agora', 'Disable Remote Support', '立即關閉遠端協助')
                    : tx('经学校同意临时开启', 'Ativar com Autorização Escolar', 'Enable with School Approval', '經學校同意臨時開啟')}
                </button>
              </div>
            </div>
          </div>

          <div className="yq-panel overflow-hidden">
            <div className="border-b border-[#E2E8F0] px-5 py-3 text-sm font-black text-[#0F172A]">
              {tx(
                `本校近期运维与远程协助记录（${remoteLogs.length} 条协助 / ${auditLogs.length} 条审计）`,
                `Registos Recentes de Operação e Suporte (${remoteLogs.length} suporte / ${auditLogs.length} auditoria)`,
                `Recent Lab Ops & Support Logs (${remoteLogs.length} support / ${auditLogs.length} audit)`,
                `本校近期維運與遠端協助記錄（${remoteLogs.length} 條協助 / ${auditLogs.length} 條稽核）`,
              )}
            </div>
            <div className="max-h-[260px] divide-y divide-[#E2E8F0] overflow-y-auto">
              {auditLogs.slice(0, 30).map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#0E3386]">{l.actor}</span>
                    <span className="mx-1.5 text-[#CBD5E1]">·</span>
                    <span className="text-[#334155]">{tDyn(l.detail)}</span>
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
