import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyRound,
  Users,
  Cpu,
  Package,
  HardDrive,
  UserX,
  Activity,
  Upload,
  Download,
  RefreshCw,
  AlertTriangle,
  LogOut,
  FileArchive,
  Headphones,
  RotateCcw,
  Key,
  Copy,
  Lock,
  Search,
} from 'lucide-react';
import { AppTopBar, StatusPill } from '../../components/AppChrome';
import { ConfirmDialog, type ConfirmDialogProps } from '../../components/ConfirmModal';
import {
  ApiError,
  apiRequest,
  buildDownloadUrl,
  getAuthToken,
  setAuthToken,
} from '../../api/client';

type AdminTab = 'license' | 'teachers' | 'seats' | 'packs' | 'backup' | 'data' | 'logs';

interface LicenseStatusResp {
  server_serial: string;
  school_name: string;
  venue_name: string;
  network_address: string;
  server_version: string;
  runtime_version: string;
  client_version: string;
  curriculum_version_label: string;
  setup_completed: boolean;
  service_expired: boolean;
  online_seats: number;
  active_teacher_accounts: number;
  last_backup_at: string | null;
  last_backup_status: string | null;
  remote_support: { enabled: boolean; expires_at: string | null; purpose: string | null };
  sample_packages: string[];
  license: {
    license_id: string;
    school_name: string;
    venue_name: string;
    server_serial: string;
    tier_label: string;
    modes: string[];
    student_seats: number;
    teacher_accounts: number;
    packs: Array<{ pack_id: string; version: string; name?: string }>;
    service_start_date: string;
    service_end_date: string;
    issued_at: string;
  } | null;
}

export const AdminPortal: React.FC<{
  onGoHome: () => void;
  startInWizard?: boolean;
}> = ({ onGoHome, startInWizard = false }) => {
  const [wizardMode, setWizardMode] = useState(startInWizard);
  useEffect(() => {
    setWizardMode(startInWizard);
  }, [startInWizard]);
  const [authed, setAuthed] = useState(Boolean(getAuthToken('admin')));
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('license');
  const [banner, setBanner] = useState<{ text: string; tone: 'ok' | 'err' | 'warn' } | null>(null);

  // 首次设置向导字段（SV-02）
  const [wizOtp, setWizOtp] = useState('YQ-INIT-2027');
  const [wizNewPass, setWizNewPass] = useState('admin123');
  const [wizSchool, setWizSchool] = useState('香洲实验小学');
  const [wizVenue, setWizVenue] = useState('信息科技教室 1');
  const [wizNet, setWizNet] = useState('http://192.168.1.100:8780');
  const [wizLicText, setWizLicText] = useState('');

  // 管理数据
  const [status, setStatus] = useState<LicenseStatusResp | null>(null);
  const [teachers, setTeachers] = useState<Array<{ uid: string; username: string; display_name: string; active: number; created_at: string }>>([]);
  const [maxTeachers, setMaxTeachers] = useState(1);
  const [newTUser, setNewTUser] = useState('');
  const [newTName, setNewTName] = useState('');
  const [newTPass, setNewTPass] = useState('');

  const [seats, setSeats] = useState<Array<{ seat_no: number; mac_address: string | null; label: string; client_version: string | null; cache_synced: boolean; version_mismatch: boolean }>>([]);
  const [editSeatNo, setEditSeatNo] = useState('21');
  const [editSeatMac, setEditSeatMac] = useState('00:1A:2B:07:01:15');

  const [catalogPacks, setCatalogPacks] = useState<Array<{ pack_id: string; name: string; type: string; version: string; description: string; unit_count: number; authorized: boolean; installed: boolean; status: string }>>([]);
  const [backups, setBackups] = useState<Array<{ backup_id: string; filename: string; size_bytes: number; kind: string; status: string; created_at: string }>>([]);
  const [restoreKeyHex, setRestoreKeyHex] = useState('');

  const [studentQuery, setStudentQuery] = useState('');
  const [studentList, setStudentList] = useState<Array<{ student_no: string; name: string; class_name: string; semester: string }>>([]);

  const [metrics, setMetrics] = useState<Record<string, unknown> | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: number; actor: string; role: string; action: string; detail: string; created_at: string }>>([]);
  const [remoteLogs, setRemoteLogs] = useState<Array<{ id: number; action: string; actor: string; purpose: string | null; expires_at: string | null; created_at: string }>>([]);
  const [remotePurpose, setRemotePurpose] = useState('经学校同意的试点问题排查');
  const [remoteHours, setRemoteHours] = useState(2);
  const [logSearch, setLogSearch] = useState('');
  const [confirmState, setConfirmState] = useState<Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null>(null);

  const licFileRef = useRef<HTMLInputElement | null>(null);
  const packFileRef = useRef<HTMLInputElement | null>(null);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  const flash = useCallback((text: string, tone: 'ok' | 'err' | 'warn' = 'ok') => {
    setBanner({ text, tone });
  }, []);

  const triggerDownload = (url: string, filename?: string) => {
    const a = document.createElement('a');
    a.href = url;
    if (filename) a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleAuthExpired = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      setAuthToken('admin', null);
      setAuthed(false);
      setStatus(null);
      setLoginErr('登录状态已失效或密钥已更新，请重新登录管理员账号。');
      return true;
    }
    return false;
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [st, tResp, sResp, cResp, bResp, mResp, lResp, stSearch] = await Promise.all([
        apiRequest<LicenseStatusResp>('/api/v1/license/status', { role: 'admin' }),
        apiRequest<{ teachers: typeof teachers; max_accounts: number }>('/api/v1/admin/teachers', { role: 'admin' }),
        apiRequest<{ seats: typeof seats }>('/api/v1/admin/seats', { role: 'admin' }),
        apiRequest<{ packs: typeof catalogPacks }>('/api/v1/curriculum/catalog', { role: 'admin' }),
        apiRequest<{ backups: typeof backups }>('/api/v1/admin/backups', { role: 'admin' }),
        apiRequest<{ metrics: Record<string, unknown> }>('/api/v1/admin/metrics', { role: 'admin' }),
        apiRequest<{ audit_logs: typeof auditLogs; remote_support_logs: typeof remoteLogs }>('/api/v1/admin/logs', { role: 'admin' }),
        apiRequest<{ students: typeof studentList }>(`/api/v1/admin/students/search?q=${encodeURIComponent(studentQuery)}`, { role: 'admin' }),
      ]);
      setStatus(st);
      setTeachers(tResp.teachers);
      setMaxTeachers(tResp.max_accounts);
      setSeats(sResp.seats);
      setCatalogPacks(cResp.packs);
      setBackups(bResp.backups);
      setMetrics(mResp.metrics);
      setAuditLogs(lResp.audit_logs);
      setRemoteLogs(lResp.remote_support_logs);
      setStudentList(stSearch.students);
    } catch (err) {
      if (!handleAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '加载管理数据失败', 'err');
      }
      throw err;
    }
  }, [studentQuery, handleAuthExpired, flash]);

  const handleToggleRemoteSupport = useCallback(async () => {
    if (!status) return;
    const currentlyEnabled = status.remote_support.enabled;
    try {
      await apiRequest('/api/v1/admin/remote-support', {
        method: 'POST',
        role: 'admin',
        body: { enabled: !currentlyEnabled, duration_hours: remoteHours, purpose: remotePurpose.trim() || '经学校同意的问题排查' },
      });
      await refreshAll();
      flash(currentlyEnabled ? '远程支持通道已关闭并记录审计日志' : `已临时开启远程支持 ${remoteHours} 小时并记录审计日志`, 'ok');
    } catch (err) {
      if (!handleAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '切换远程支持状态失败', 'err');
      }
    }
  }, [status, remoteHours, remotePurpose, refreshAll, flash, handleAuthExpired]);

  useEffect(() => {
    if (authed && !wizardMode) {
      void refreshAll().catch(() => {});
    }
  }, [authed, wizardMode]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    try {
      const r = await apiRequest<{ token: string; setup_completed: boolean }>('/api/v1/auth/login', {
        method: 'POST',
        body: { username, password, role: 'admin' },
      });
      setAuthToken('admin', r.token);
      setAuthed(true);
      if (!r.setup_completed) setWizardMode(true);
    } catch (err) {
      setLoginErr(err instanceof ApiError ? `${err.code ?? ''} ${err.message}` : '登录失败');
    }
  };

  const handleImportLicense = async (input: File | string) => {
    try {
      if (typeof input === 'string') {
        await apiRequest('/api/v1/admin/license/import', {
          method: 'POST',
          role: 'admin',
          body: { sample_filename: input },
        });
      } else {
        const fd = new FormData();
        fd.append('file', input);
        await apiRequest('/api/v1/admin/license/import', {
          method: 'POST',
          role: 'admin',
          body: fd,
          isFormData: true,
        });
      }
      await refreshAll();
      flash('授权文件 Ed25519 签名与序列号校验通过，已立即生效（无需重装）！', 'ok');
    } catch (err) {
      const e = err as ApiError;
      flash(`${e.code ?? 'E401'}：${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
    }
  };

  const handleImportPackOrUpdate = async (input: File | string) => {
    try {
      let resp: Record<string, unknown>;
      if (typeof input === 'string') {
        resp = await apiRequest('/api/v1/admin/packs/import', {
          method: 'POST',
          role: 'admin',
          body: { sample_filename: input },
        });
      } else {
        const fd = new FormData();
        fd.append('file', input);
        resp = await apiRequest('/api/v1/admin/packs/import', {
          method: 'POST',
          role: 'admin',
          body: fd,
          isFormData: true,
        });
      }
      await refreshAll();
      if (resp.kind === 'update') {
        const upd = resp.update as { version: string; name: string };
        flash(
          `升级成功！已先自动加密备份 ${String(resp.backup_filename)}，当前版本 v${upd.version}${resp.deferred_until_class_end ? '（不影响正在进行的课堂，下课后生效）' : ''}`,
          'ok',
        );
      } else {
        flash(String(resp.note ?? '课程包导入成功'), resp.authorized ? 'ok' : 'warn');
      }
    } catch (err) {
      const e = err as ApiError;
      await refreshAll().catch(() => {});
      flash(`${e.code ?? 'ERROR'}：${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
    }
  };

  // ================= 首次设置向导（SV-02 / IF-20） =================
  if (wizardMode) {
    return (
      <div className="flex min-h-screen flex-col bg-[#F5F4F0]">
        <AppTopBar roleLabel="管理员 · 首次设置向导（SV-02）" onGoHome={onGoHome} />
        <div className="mx-auto flex w-full max-w-xl flex-1 items-center justify-center p-6">
          <div className="w-full rounded-3xl border border-[#DCD9CF] bg-white p-8 shadow-sm">
            <h1 className="text-2xl font-black text-[#1B222A]">预装服务器首次设置向导</h1>
            <p className="mt-1 text-sm text-[#52606D]">
              新机通电接网后，请输入随箱一次性初始密码（或当前管理员密码），设置学校场地信息并导入授权文件。
            </p>
            <div className="mt-5 space-y-3 text-sm">
              <div>
                <label className="font-bold">一次性初始密码（或当前管理员密码）</label>
                <input value={wizOtp} onChange={(e) => setWizOtp(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3 py-2" />
              </div>
              <div>
                <label className="font-bold">设置新管理员密码（至少 6 位）</label>
                <input type="password" value={wizNewPass} onChange={(e) => setWizNewPass(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold">学校名称</label>
                  <input value={wizSchool} onChange={(e) => setWizSchool(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3 py-2" />
                </div>
                <div>
                  <label className="font-bold">教学场地</label>
                  <input value={wizVenue} onChange={(e) => setWizVenue(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3 py-2" />
                </div>
              </div>
              <div>
                <label className="font-bold">局域网访问地址</label>
                <input value={wizNet} onChange={(e) => setWizNet(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3 py-2" />
              </div>
              <div>
                <label className="font-bold">离线授权 JSON（可选，也可进入后台后导入）</label>
                <textarea rows={3} value={wizLicText} onChange={(e) => setWizLicText(e.target.value)} placeholder="粘贴 .yqlic.json 内容或留空稍后导入" className="mt-1 w-full rounded-xl border border-[#DCD9CF] p-2.5 font-mono text-xs" />
              </div>
              {banner && (
                <div className={`rounded-xl px-3.5 py-2 text-xs font-bold ${banner.tone === 'err' ? 'bg-[#FEECEB] text-[#B91C1C]' : 'bg-[#E9F5EE] text-[#1D5C3B]'}`}>
                  {banner.text}
                </div>
              )}
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setWizardMode(false)} className="rounded-xl border border-[#DCD9CF] px-4 py-2.5 font-semibold cursor-pointer">
                  返回
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const license_json = wizLicText.trim() ? JSON.parse(wizLicText) : undefined;
                      const r = await apiRequest<{ token: string; master_key_fingerprint: string }>('/api/v1/admin/setup-wizard', {
                        method: 'POST',
                        body: {
                          initial_password: wizOtp,
                          new_admin_password: wizNewPass,
                          school_name: wizSchool,
                          venue_name: wizVenue,
                          network_address: wizNet,
                          license_json,
                        },
                      });
                      setAuthToken('admin', r.token);
                      setAuthed(true);
                      setWizardMode(false);
                      flash(`首次设置完成！数据库加密主密钥指纹：${r.master_key_fingerprint}，建议立即在「备份与恢复」导出密钥备份。`, 'ok');
                    } catch (err) {
                      flash(err instanceof Error ? err.message : '设置失败', 'err');
                    }
                  }}
                  className="flex-1 rounded-xl bg-[#0E3386] py-2.5 font-bold text-white hover:bg-[#0A2666] cursor-pointer"
                >
                  完成首次设置并进入管理台
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 管理员登录页
  if (!authed) {
    return (
      <div className="flex min-h-screen flex-col bg-[#F5F4F0]">
        <AppTopBar roleLabel="管理员 · 登录" onGoHome={onGoHome} />
        <div className="flex flex-1 items-center justify-center p-6">
          <form onSubmit={(e) => void handleLogin(e)} className="w-full max-w-md rounded-3xl border border-[#DCD9CF] bg-white p-8 shadow-sm">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt="元企科技" className="h-7 object-contain" />
            <h1 className="mt-4 text-2xl font-black text-[#1B222A]">实验室管理员登录</h1>
            <p className="mt-1 text-sm text-[#52606D]">
              演示账号：<code className="rounded bg-[#EFECE5] px-1.5 py-0.5">admin / admin123</code>（管理界面不展示任何学生作品内容 SV-11）
            </p>
            <div className="mt-5 space-y-4">
              <div>
                <label className="block text-sm font-bold text-[#334155]">管理员账号</label>
                <input value={username} onChange={(e) => setUsername(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3.5 py-2.5 text-sm" required />
              </div>
              <div>
                <label className="block text-sm font-bold text-[#334155]">登录密码</label>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-xl border border-[#DCD9CF] px-3.5 py-2.5 text-sm" required />
              </div>
              {loginErr && <div className="rounded-xl bg-[#FEECEB] px-3.5 py-2 text-sm font-semibold text-[#B91C1C]">{loginErr}</div>}
              <button type="submit" className="w-full rounded-xl bg-[#252C34] py-3 text-base font-bold text-white hover:bg-[#1B222A] cursor-pointer">
                登录管理台
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; Icon: React.ElementType }> = [
    { id: 'license', label: '授权', Icon: KeyRound },
    { id: 'teachers', label: '教师账号', Icon: Users },
    { id: 'seats', label: '机位登记', Icon: Cpu },
    { id: 'packs', label: '课程包与更新', Icon: Package },
    { id: 'backup', label: '备份与恢复', Icon: HardDrive },
    { id: 'data', label: '数据与删除', Icon: UserX },
    { id: 'logs', label: '日志与诊断', Icon: Activity },
  ];

  const lic = status?.license;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F5F4F0]">
      <AppTopBar
        roleLabel="管理员"
        subtitle={status ? `序列号 ${status.server_serial} · v${status.server_version}` : ''}
        onGoHome={onGoHome}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setAuthToken('admin', null);
              setAuthed(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/20 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出
          </button>
        }
      />

      <input
        ref={licFileRef}
        type="file"
        accept=".json,.yqlic"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportLicense(f);
          e.target.value = '';
        }}
      />
      <input
        ref={packFileRef}
        type="file"
        accept=".json,.yqpack,.yqupd"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportPackOrUpdate(f);
          e.target.value = '';
        }}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* 左侧竖排导航（精确对应线框图 W12） */}
        <aside className="flex w-[192px] shrink-0 flex-col gap-1.5 border-r border-[#DCD9CF] bg-[#EFECE5] p-3">
          {navItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[15px] font-bold transition cursor-pointer ${
                tab === id
                  ? 'border-2 border-[#252C34] bg-white text-[#1B222A] shadow-2xs'
                  : 'border-2 border-transparent text-[#52606D] hover:bg-white/60 hover:text-[#1B222A]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
          <div className="mt-auto rounded-xl border border-[#DCD9CF] bg-white/75 p-2.5 text-[11px] text-[#52606D]">
            <div className="flex items-center gap-1 font-bold text-[#1B222A]">
              <Lock className="h-3 w-3 text-[#0E3386]" />
              最小权限隔离
            </div>
            <div className="mt-0.5 leading-snug">按 SV-11 规范，管理端不设学生作品内容入口。</div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 overflow-y-auto bg-white p-6">
          {banner && (
            <div
              className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold ${
                banner.tone === 'ok'
                  ? 'border-[#B6DFC7] bg-[#E9F5EE] text-[#1D5C3B]'
                  : banner.tone === 'warn'
                    ? 'border-[#F4C4AC] bg-[#FDF0E9] text-[#B83E0A]'
                    : 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} className="text-xs underline cursor-pointer">
                关闭
              </button>
            </div>
          )}

          {/* ================= W12 授权总览 ================= */}
          {tab === 'license' && status && (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-5 lg:col-span-8">
                <div className="flex items-center justify-between">
                  <h1 className="text-2xl font-black text-[#1B222A]">授权</h1>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setWizardMode(true)}
                      className="rounded-xl border border-[#DCD9CF] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE5] cursor-pointer"
                    >
                      重开首次设置向导
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshAll()}
                      className="inline-flex items-center gap-1 rounded-xl border border-[#DCD9CF] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE5] cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      刷新
                    </button>
                  </div>
                </div>

                {/* 授权详情双列表格（完全对齐线框图 W12 的 9 行字段） */}
                <div className="overflow-hidden rounded-2xl border border-[#DCD9CF]">
                  <table className="w-full text-left text-sm">
                    <tbody className="divide-y divide-[#EAE7DF]">
                      {[
                        ['授权编号', lic?.license_id ?? '未导入（请先导入授权文件）'],
                        ['学校与教学场地', `${lic?.school_name ?? status.school_name} · ${lic?.venue_name ?? status.venue_name}`],
                        ['服务器序列号', status.server_serial],
                        ['档位与开放模式', lic ? `${lic.tier_label} · 引导模式` : '—'],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td className="w-44 bg-[#FAF9F6] px-5 py-3.5 font-bold text-[#334155]">{k}</td>
                          <td className="px-5 py-3.5 font-medium text-[#1B222A]">{v}</td>
                        </tr>
                      ))}
                      <tr>
                        <td className="w-44 bg-[#FAF9F6] px-5 py-3.5 font-bold text-[#334155]">学生席位</td>
                        <td className="px-5 py-3.5">
                          {lic ? (
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-[#1B222A]">
                                {lic.student_seats} 个（当前在线 {status.online_seats}）
                              </span>
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EFECE5]">
                                <div
                                  className="h-full rounded-full bg-[#0E3386] transition-[width]"
                                  style={{ width: `${Math.min(100, (status.online_seats / Math.max(1, lic.student_seats)) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#FAF9F6] px-5 py-3.5 font-bold text-[#334155]">教师账号</td>
                        <td className="px-5 py-3.5">
                          {lic ? (
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-[#1B222A]">
                                {lic.teacher_accounts} 个（已启用 {status.active_teacher_accounts}）
                              </span>
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EFECE5]">
                                <div
                                  className={`h-full rounded-full transition-[width] ${status.active_teacher_accounts >= lic.teacher_accounts ? 'bg-[#E65A1C]' : 'bg-[#236B46]'}`}
                                  style={{ width: `${Math.min(100, (status.active_teacher_accounts / Math.max(1, lic.teacher_accounts)) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                      {[
                        [
                          '年度服务期限',
                          lic
                            ? `${lic.service_start_date} 至 ${lic.service_end_date}${status.service_expired ? '（已到期：现有课程照常使用，拒绝新更新包）' : '（有效期内）'}`
                            : '—',
                        ],
                        [
                          '已开通课程包',
                          lic && lic.packs.length > 0
                            ? lic.packs.map((p) => `${p.name ?? p.pack_id} ${p.version}`).join('、')
                            : '无',
                        ],
                        ['课程库与软件版本', `${status.curriculum_version_label} · 软件 v${status.server_version}（运行环境 ${status.runtime_version}）`],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td className="w-44 bg-[#FAF9F6] px-5 py-3.5 font-bold text-[#334155]">{k}</td>
                          <td className="px-5 py-3.5 font-medium text-[#1B222A]">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => licFileRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#252C34] px-6 py-3 text-sm font-bold text-white hover:bg-[#1B222A] cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    导入授权文件 (.yqlic.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => packFileRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border-2 border-[#252C34] bg-white px-6 py-3 text-sm font-bold text-[#1B222A] hover:bg-[#EFECE5] cursor-pointer"
                  >
                    <Package className="h-4 w-4" />
                    导入课程包或更新包
                  </button>
                </div>

                {/* 内置真实 Ed25519 签名测试包快捷验证区 */}
                <div className="rounded-2xl border border-[#C5D6F5] bg-[#EAF0FB]/45 p-4">
                  <div className="text-sm font-extrabold text-[#0E3386]">
                    内置 Ed25519 签名测试包（供一键验收 SV-05 / SV-07 / SV-08 / SV-15 / CL-04）
                  </div>
                  <p className="mt-1 text-xs text-[#52606D]">
                    下列文件均由真实 Ed25519 私钥签发（篡改/错序列号/过期/回滚用例除外），点击即可测试导入校验或下载离线文件：
                  </p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {[
                      { file: 'license_full_expansion_40seats.yqlic.json', label: '40席位 + 全课程包扩展授权', kind: 'lic', tag: '正常解锁', tone: 'green' as const },
                      { file: 'license_base_20seats.yqlic.json', label: '20席位基础课程库授权', kind: 'lic', tag: '恢复默认', tone: 'blue' as const },
                      { file: 'license_tampered_E401.yqlic.json', label: '测试篡改授权（预期 E401）', kind: 'lic', tag: 'E401', tone: 'red' as const },
                      { file: 'license_wrong_serial_E401.yqlic.json', label: '测试错序列号授权（预期 E401）', kind: 'lic', tag: 'E401', tone: 'red' as const },
                      { file: 'update_2027_spring_1.0.4.yqupd.json', label: '1.0.4 有效维护更新包', kind: 'pack', tag: '正常升级', tone: 'green' as const },
                      { file: 'update_expired_service_E403.yqupd.json', label: '测试超服务期更新（预期 E403）', kind: 'pack', tag: 'E403', tone: 'orange' as const },
                      { file: 'update_rollback_sim_E404.yqupd.json', label: '测试升级失败回滚（预期 E404）', kind: 'pack', tag: 'E404', tone: 'orange' as const },
                      { file: 'pack_incompatible_E302.yqpack.json', label: '测试版本不兼容包（预期 E302）', kind: 'pack', tag: 'E302', tone: 'orange' as const },
                    ].map((it) => (
                      <div key={it.file} className="flex items-center justify-between gap-2 rounded-xl border border-[#DCD9CF] bg-white px-3 py-2 text-xs transition hover:border-[#0E3386]">
                        <button
                          type="button"
                          onClick={() => void (it.kind === 'lic' ? handleImportLicense(it.file) : handleImportPackOrUpdate(it.file))}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left font-bold text-[#1B222A] hover:text-[#0E3386] cursor-pointer"
                        >
                          <StatusPill tone={it.tone} className="shrink-0 text-[10px] px-1.5 py-0">
                            {it.tag}
                          </StatusPill>
                          <span className="truncate">{it.label}</span>
                        </button>
                        <a
                          href={buildDownloadUrl(`/api/v1/admin/samples/${it.file}`, 'admin')}
                          className="shrink-0 text-[#52606D] hover:text-[#0E3386]"
                          title="下载原始签名文件"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* 右侧三张快捷操作卡（完全对齐线框图 W12） */}
              <div className="space-y-4 lg:col-span-4">
                <div className="rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-5">
                  <div className="text-base font-black text-[#1B222A]">备份</div>
                  <div className="mt-2 text-sm text-[#52606D]">
                    最近备份：{status.last_backup_at ? status.last_backup_at.replace('T', ' ').slice(0, 16) : '尚未备份'}
                  </div>
                  <div className="mt-1 text-sm text-[#1D5C3B] font-semibold">
                    状态：{status.last_backup_status ?? '—'}（AES-256-GCM 加密）
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await apiRequest<{ backup: { filename: string } }>('/api/v1/admin/backups', { method: 'POST', role: 'admin' });
                        await refreshAll();
                        triggerDownload(buildDownloadUrl(`/api/v1/admin/backups/${r.backup.filename}/download`, 'admin'), r.backup.filename);
                        flash(`已生成加密备份 ${r.backup.filename} 并开始导出`);
                      } catch (err) {
                        if (!handleAuthExpired(err)) {
                          flash(err instanceof Error ? err.message : '生成备份失败', 'err');
                        }
                      }
                    }}
                    className="mt-4 w-full rounded-xl border-2 border-[#252C34] bg-white py-2.5 text-sm font-bold hover:bg-[#EFECE5] cursor-pointer"
                  >
                    导出到 U 盘
                  </button>
                </div>

                <div className="rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-5">
                  <div className="text-base font-black text-[#1B222A]">诊断</div>
                  <div className="mt-2 text-sm text-[#52606D]">不含学生姓名、学号与作品内容（SV-12）</div>
                  <a
                    href={buildDownloadUrl('/api/v1/admin/diagnostics', 'admin')}
                    className="mt-4 block w-full rounded-xl border-2 border-[#252C34] bg-white py-2.5 text-center text-sm font-bold hover:bg-[#EFECE5]"
                  >
                    导出诊断包 (.zip)
                  </a>
                </div>

                <div className="rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-black text-[#1B222A]">远程支持</span>
                    <StatusPill tone={status.remote_support.enabled ? 'orange' : 'neutral'}>
                      {status.remote_support.enabled ? '已临时开启' : '未开启'}
                    </StatusPill>
                  </div>
                  <div className="mt-2 text-xs text-[#52606D]">
                    {status.remote_support.enabled
                      ? `有效期至 ${status.remote_support.expires_at?.replace('T', ' ').slice(0, 16)}`
                      : '依据《个人信息保护法》第二十一条，须经学校同意后临时开启并留痕。'}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleRemoteSupport()}
                    className={`mt-4 w-full rounded-xl border-2 py-2.5 text-sm font-bold cursor-pointer ${
                      status.remote_support.enabled
                        ? 'border-[#E65A1C] bg-[#E65A1C] text-white'
                        : 'border-[#252C34] bg-white text-[#1B222A] hover:bg-[#EFECE5]'
                    }`}
                  >
                    {status.remote_support.enabled ? '立即关闭远程通道' : '经学校同意后开启'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================= 教师账号管理（TE-01 / SV-06 / E108） ================= */}
          {tab === 'teachers' && (
            <div className="max-w-3xl space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-2xl font-black">教师账号管理</h1>
                <StatusPill tone={teachers.filter((t) => t.active).length >= maxTeachers ? 'orange' : 'green'}>
                  已启用 {teachers.filter((t) => t.active).length} / 授权上限 {maxTeachers}
                </StatusPill>
              </div>
              <div className="grid gap-2 rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-4 sm:grid-cols-4">
                <input value={newTUser} onChange={(e) => setNewTUser(e.target.value)} placeholder="登录账号" className="rounded-xl border border-[#DCD9CF] bg-white px-3 py-2 text-sm" />
                <input value={newTName} onChange={(e) => setNewTName(e.target.value)} placeholder="教师姓名" className="rounded-xl border border-[#DCD9CF] bg-white px-3 py-2 text-sm" />
                <input type="password" value={newTPass} onChange={(e) => setNewTPass(e.target.value)} placeholder="初始密码(≥6位)" className="rounded-xl border border-[#DCD9CF] bg-white px-3 py-2 text-sm" />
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
                  className="rounded-xl bg-[#0E3386] px-4 py-2 text-sm font-bold text-white cursor-pointer"
                >
                  创建教师账号
                </button>
              </div>
              <div className="overflow-hidden rounded-2xl border border-[#DCD9CF]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFECE5]">
                    <tr>
                      <th className="px-4 py-2.5">账号</th>
                      <th className="px-4 py-2.5">姓名</th>
                      <th className="px-4 py-2.5">状态</th>
                      <th className="px-4 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAE7DF]">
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
                            className="text-xs font-bold text-[#0E3386] hover:underline cursor-pointer"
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
                            className="text-xs font-semibold text-[#52606D] hover:underline cursor-pointer"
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

          {/* ================= 机位登记与客户端版本管理（SV-04 / SV-14） ================= */}
          {tab === 'seats' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">机位登记（网卡 MAC 地址）</h1>
                  <p className="text-sm text-[#52606D]">装有还原系统的学生机重启后仍按服务器登记的 MAC 自动显示原座位号。</p>
                </div>
                <a
                  href={buildDownloadUrl('/api/v1/admin/seats/export', 'admin')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCD9CF] px-4 py-2 text-sm font-bold hover:bg-[#EFECE5]"
                >
                  <Download className="h-4 w-4" />
                  导出 CSV
                </a>
              </div>

              {/* 静默安装命令条（NF-05 / CL-11） */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCD9CF] bg-[#FAF9F6] px-4 py-2.5 text-xs">
                <div>
                  <span className="font-bold text-[#1B222A]">Windows 机房镜像静默安装命令（缓存置于还原保护外）：</span>
                  <code className="ml-1 rounded bg-[#EFECE5] px-2 py-0.5 font-mono">
                    YQ-Arena-OS-Edu-Setup-{status?.client_version ?? '1.0.3'}-x64.exe /S /CACHE_DIR=D:\YQArenaCache
                  </code>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const cmd = `YQ-Arena-OS-Edu-Setup-${status?.client_version ?? '1.0.3'}-x64.exe /S /CACHE_DIR=D:\\YQArenaCache`;
                    let copied = false;
                    try {
                      if (navigator.clipboard?.writeText) {
                        await navigator.clipboard.writeText(cmd);
                        copied = true;
                      }
                    } catch {
                      copied = false;
                    }
                    if (!copied) {
                      try {
                        const ta = document.createElement('textarea');
                        ta.value = cmd;
                        ta.style.position = 'fixed';
                        ta.style.opacity = '0';
                        document.body.appendChild(ta);
                        ta.select();
                        copied = document.execCommand('copy');
                        document.body.removeChild(ta);
                      } catch {
                        copied = false;
                      }
                    }
                    flash(copied ? '已复制静默安装命令' : '当前浏览器限制自动复制，请手动选中命令复制', copied ? 'ok' : 'warn');
                  }}
                  className="inline-flex items-center gap-1 font-bold text-[#0E3386] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制
                </button>
              </div>

              <div className="flex flex-wrap gap-2 rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-3">
                <input value={editSeatNo} onChange={(e) => setEditSeatNo(e.target.value)} placeholder="座位号 (1-40)" className="w-32 rounded-xl border border-[#DCD9CF] bg-white px-3 py-1.5 text-sm" />
                <input value={editSeatMac} onChange={(e) => setEditSeatMac(e.target.value)} placeholder="MAC 地址 (如 00:1A:2B:07:01:15)" className="w-64 rounded-xl border border-[#DCD9CF] bg-white px-3 py-1.5 font-mono text-sm" />
                <button
                  type="button"
                  onClick={async () => {
                    const parsedSeat = Number(editSeatNo.trim());
                    if (!editSeatNo.trim() || !Number.isInteger(parsedSeat) || parsedSeat < 1 || parsedSeat > 40) {
                      flash('请输入有效的座位号（1–40 的整数）', 'err');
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
                        body: { seat_no: parsedSeat, mac_address: macClean || null },
                      });
                      await refreshAll();
                      flash(`已登记 ${parsedSeat} 号机位`);
                    } catch (err) {
                      if (!handleAuthExpired(err)) {
                        flash(err instanceof Error ? err.message : '登记失败', 'err');
                      }
                    }
                  }}
                  className="rounded-xl bg-[#0E3386] px-4 py-1.5 text-sm font-bold text-white cursor-pointer"
                >
                  登记 / 更新机位
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#DCD9CF]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFECE5]">
                    <tr>
                      <th className="px-4 py-2.5">座位号</th>
                      <th className="px-4 py-2.5">网卡 MAC 地址</th>
                      <th className="px-4 py-2.5">资源缓存</th>
                      <th className="px-4 py-2.5">客户端版本</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAE7DF]">
                    {seats.map((s) => (
                      <tr key={s.seat_no} className={s.version_mismatch ? 'bg-[#FDF0E9]/60' : ''}>
                        <td className="px-4 py-2.5 font-mono font-bold">{String(s.seat_no).padStart(2, '0')} 号</td>
                        <td className="px-4 py-2.5 font-mono text-xs">{s.mac_address ?? '未登记'}</td>
                        <td className="px-4 py-2.5">
                          <StatusPill tone={s.cache_synced ? 'green' : 'orange'}>
                            {s.cache_synced ? '已分发就绪' : '待补齐'}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-2.5">
                          {s.version_mismatch ? (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#B83E0A]">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              v{s.client_version}（E501 不一致，请更新机房镜像）
                            </span>
                          ) : s.client_version ? (
                            <span className="font-mono text-xs text-[#1D5C3B]">v{s.client_version} ✓</span>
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

          {/* ================= 课程包与更新（CL-04 / SV-08 / SV-15） ================= */}
          {tab === 'packs' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">课程包与离线更新</h1>
                  <p className="text-sm text-[#52606D]">开通状态只认离线授权文件；导入了包文件但未授权的仍显示为「可另购」（CL-04）。</p>
                </div>
                <button
                  type="button"
                  onClick={() => packFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-5 py-2.5 text-sm font-bold text-white cursor-pointer"
                >
                  <Upload className="h-4 w-4" />
                  导入课程包 / 更新包
                </button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {catalogPacks.map((p) => (
                  <div key={p.pack_id} className="flex flex-col justify-between rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-5">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-[#52606D]">{p.pack_id} · v{p.version}</span>
                        <StatusPill tone={p.authorized ? 'green' : p.status === 'phase2' ? 'neutral' : 'orange'}>
                          {p.authorized ? '已授权开通' : p.status === 'phase2' ? '二期预告' : '可另购'}
                        </StatusPill>
                      </div>
                      <h3 className="mt-2 text-lg font-black text-[#1B222A]">{p.name}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#52606D]">{p.description}</p>
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-[#E5E2D9] pt-3 text-xs">
                      <span>含 {p.unit_count} 个单元 · 包文件：{p.installed ? '已入库' : '未导入'}</span>
                      {!p.installed && p.pack_id === 'PACK-SCN-PARK-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_park_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                      {!p.installed && p.pack_id === 'PACK-BOT-MICRODUCK-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_microduck_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                      {!p.installed && p.pack_id === 'PACK-BOT-FENGHUOLUN-1.0' && (
                        <button type="button" onClick={() => void handleImportPackOrUpdate('pack_fenghuolun_1.0.yqpack.json')} className="font-bold text-[#0E3386] hover:underline cursor-pointer">
                          导入示例包
                        </button>
                      )}
                      {!p.installed && p.pack_id === 'PACK-CAMPUS-CUSTOM-1.0' && (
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
            <div className="max-w-4xl space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">加密备份与恢复（AES-256-GCM）</h1>
                  <p className="text-sm text-[#52606D]">每日自动备份至本机备份盘，滚动保留最近 30 天。换机恢复需同步提供主密钥备份与新授权文件。</p>
                </div>
                <div className="flex gap-2">
                  <a
                    href={buildDownloadUrl('/api/v1/admin/master-key/export', 'admin')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCD9CF] bg-white px-4 py-2 text-sm font-bold hover:bg-[#EFECE5]"
                  >
                    <Key className="h-4 w-4 text-[#E65A1C]" />
                    导出主密钥备份
                  </a>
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
                    className="rounded-xl bg-[#0E3386] px-4 py-2 text-sm font-bold text-white cursor-pointer"
                  >
                    立即手动备份
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#DCD9CF] bg-[#FAF9F6] p-4">
                <input
                  value={restoreKeyHex}
                  onChange={(e) => setRestoreKeyHex(e.target.value)}
                  placeholder="可选：换机恢复时粘贴 64 位 Hex 主密钥（本机恢复留空即可）"
                  className="flex-1 rounded-xl border border-[#DCD9CF] bg-white px-3 py-2 font-mono text-xs"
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
                          setConfirmState(null);
                          try {
                            await refreshAll();
                            flash('已从加密备份成功恢复数据库！');
                          } catch (reErr) {
                            if (reErr instanceof ApiError && (reErr.status === 401 || reErr.status === 403)) {
                              setAuthToken('admin', null);
                              setAuthed(false);
                              setStatus(null);
                              setLoginErr('数据库已从加密备份成功恢复！因签名密钥已随备份更新，请重新登录。');
                            } else {
                              flash('数据库已恢复，刷新状态时出错，请手动刷新页面。', 'warn');
                            }
                          }
                        } catch (err) {
                          setConfirmState(null);
                          flash(err instanceof Error ? err.message : '恢复失败', 'err');
                        }
                      },
                    });
                  }}
                />
                <button
                  type="button"
                  onClick={() => restoreFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white px-4 py-2 text-sm font-bold cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                  从 U 盘 .yqbak 恢复
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#DCD9CF]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFECE5]">
                    <tr>
                      <th className="px-4 py-2.5">备份文件</th>
                      <th className="px-4 py-2.5">类型</th>
                      <th className="px-4 py-2.5">大小</th>
                      <th className="px-4 py-2.5">时间</th>
                      <th className="px-4 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAE7DF]">
                    {backups.map((b) => (
                      <tr key={b.backup_id}>
                        <td className="px-4 py-2.5 font-mono text-xs">{b.filename}</td>
                        <td className="px-4 py-2.5">
                          <StatusPill tone={b.kind === 'pre_upgrade' ? 'blue' : 'neutral'}>
                            {b.kind === 'auto' ? '每日自动' : b.kind === 'pre_upgrade' ? '升级前备份' : '手动备份'}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-2.5 text-xs">{Math.round(b.size_bytes / 1024)} KB</td>
                        <td className="px-4 py-2.5 text-xs text-[#52606D]">{b.created_at.replace('T', ' ').slice(0, 19)}</td>
                        <td className="px-4 py-2.5 text-right space-x-3">
                          <a
                            href={buildDownloadUrl(`/api/v1/admin/backups/${b.filename}/download`, 'admin')}
                            className="text-xs font-bold text-[#0E3386] hover:underline"
                          >
                            下载到 U 盘
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: '恢复到历史加密备份？',
                                description: `将数据库回滚至 ${b.filename}，当前未备份的变更将被覆盖。`,
                                confirmLabel: '确认本机恢复',
                                tone: 'warn',
                                onConfirm: async () => {
                                  await apiRequest('/api/v1/admin/backups/restore', {
                                    method: 'POST',
                                    role: 'admin',
                                    body: { filename: b.filename },
                                  });
                                  setConfirmState(null);
                                  try {
                                    await refreshAll();
                                    flash(`已成功恢复至备份 ${b.filename}`);
                                  } catch (reErr) {
                                    if (reErr instanceof ApiError && (reErr.status === 401 || reErr.status === 403)) {
                                      setAuthToken('admin', null);
                                      setAuthed(false);
                                      setStatus(null);
                                      setLoginErr(`已恢复至备份 ${b.filename}，请重新登录。`);
                                    }
                                  }
                                },
                              })
                            }
                            className="text-xs font-semibold text-[#B83E0A] hover:underline cursor-pointer"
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
            <div className="max-w-3xl space-y-5">
              <div>
                <h1 className="text-2xl font-black">按学生删除数据（SV-18）</h1>
                <p className="mt-1 text-sm text-[#52606D]">
                  学生转出或毕业时，按学校要求彻底删除该生的花名册信息、作品、运行记录、求助与学习档案。本机备份中的副本随 30 天保留期滚动删除。
                  <strong className="text-[#1B222A]">（注意：此页不展示任何学生作品内容）</strong>
                </p>
              </div>
              <div className="flex gap-2">
                <input
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="按学号、姓名或班级检索…"
                  className="flex-1 rounded-xl border border-[#DCD9CF] px-3.5 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => void refreshAll()}
                  className="rounded-xl bg-[#252C34] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                >
                  查询
                </button>
              </div>
              <div className="overflow-hidden rounded-2xl border border-[#DCD9CF]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFECE5]">
                    <tr>
                      <th className="px-4 py-2.5">学号</th>
                      <th className="px-4 py-2.5">姓名</th>
                      <th className="px-4 py-2.5">班级</th>
                      <th className="px-4 py-2.5 text-right">彻底删除</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAE7DF]">
                    {studentList.map((st) => (
                      <tr key={st.student_no}>
                        <td className="px-4 py-2.5 font-mono">{st.student_no}</td>
                        <td className="px-4 py-2.5 font-bold">{st.name}</td>
                        <td className="px-4 py-2.5 text-[#52606D]">{st.class_name}</td>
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
                                  const r = await apiRequest<{ removedRuns: number; removedWorks: number; removedEvals: number }>(
                                    `/api/v1/admin/students/${st.student_no}`,
                                    { method: 'DELETE', role: 'admin' },
                                  );
                                  await refreshAll();
                                  setConfirmState(null);
                                  flash(`已彻底删除该生全部数据（清理运行记录 ${r.removedRuns} 条、作品 ${r.removedWorks} 份、评价 ${r.removedEvals} 条）。`);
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
                <h1 className="text-2xl font-black">日志、指标与脱敏诊断</h1>
                <div className="flex gap-2">
                  <a
                    href={buildDownloadUrl('/api/v1/admin/metrics?download=1', 'admin')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCD9CF] bg-white px-4 py-2 text-sm font-bold hover:bg-[#EFECE5]"
                  >
                    <Download className="h-4 w-4 text-[#0E3386]" />
                    导出脱敏指标 JSON
                  </a>
                  <a
                    href={buildDownloadUrl('/api/v1/admin/diagnostics', 'admin')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#252C34] px-4 py-2 text-sm font-bold text-white"
                  >
                    <FileArchive className="h-4 w-4" />
                    一键导出诊断包 (.zip)
                  </a>
                </div>
              </div>

              {/* 第十一章脱敏指标卡（SV-17：不含姓名与学号） */}
              {metrics && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ['课堂完成率', `${metrics.class_completion_rate_pct}%`],
                    ['平均运行次数/座·单元', `${metrics.avg_runs_per_seat_unit} 次`],
                    ['平均备课时长', `${metrics.avg_prep_duration_min} 分钟`],
                    ['平均求助次数/座·课', `${metrics.avg_helps_per_seat_session} 次`],
                    ['首个任务完成均值', `${metrics.avg_first_completion_min} 分钟`],
                    ['场景加载均值', `${metrics.avg_scene_load_time_ms} ms`],
                    ['仿真视窗均值帧率', `${metrics.avg_viewport_fps} FPS`],
                    ['百节崩溃率', `${metrics.crash_rate_per_100_sessions}`],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-xl border border-[#DCD9CF] bg-[#FAF9F6] p-3.5">
                      <div className="text-xs text-[#52606D]">{k}</div>
                      <div className="mt-1 text-xl font-black text-[#1B222A]">{v}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* 远程支持记录（SV-13） */}
              <div className="rounded-2xl border border-[#DCD9CF] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-extrabold">
                      <Headphones className="h-4 w-4 text-[#0E3386]" />
                      远程支持开关与记录（SV-13）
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
                      className="w-52 rounded-lg border border-[#DCD9CF] px-2.5 py-1.5"
                    />
                    <select
                      value={remoteHours}
                      onChange={(e) => setRemoteHours(Number(e.target.value))}
                      aria-label="远程支持有效时长"
                      className="rounded-lg border border-[#DCD9CF] px-2 py-1.5"
                    >
                      <option value={1}>1 小时</option>
                      <option value={2}>2 小时</option>
                      <option value={4}>4 小时</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleToggleRemoteSupport()}
                      className={`rounded-lg px-3 py-1.5 font-bold whitespace-nowrap cursor-pointer transition ${
                        status?.remote_support.enabled
                          ? 'bg-[#E65A1C] text-white hover:bg-[#C2450E]'
                          : 'bg-[#0E3386] text-white hover:bg-[#0A2666]'
                      }`}
                    >
                      {status?.remote_support.enabled ? '立即关闭通道' : '经同意后开启'}
                    </button>
                  </div>
                </div>
                {remoteLogs.length > 0 && (
                  <div className="mt-2 divide-y divide-[#EFECE5] text-xs">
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
              <div className="overflow-hidden rounded-2xl border border-[#DCD9CF]">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#EFECE5] px-4 py-2.5 text-xs font-bold text-[#334155]">
                  <span>操作审计日志（保留 ≥ 6 个月 · 参照《网络安全法》第二十三条）</span>
                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#616E7C]" />
                    <input
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="筛选动作或详情关键词…"
                      className="w-full rounded-lg border border-[#DCD9CF] bg-white py-1 pr-2.5 pl-7 text-xs font-normal outline-none focus:border-[#0E3386]"
                    />
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[#EAE7DF] text-xs">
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
                      <div key={l.id} className="flex items-center justify-between gap-4 px-4 py-2 hover:bg-[#FAF9F6]">
                        <div className="min-w-0">
                          <span className="mr-2 rounded bg-[#EFECE5] px-1.5 py-0.5 font-mono font-bold">{l.action}</span>
                          <span className="text-[#1B222A]">{l.detail}</span>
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
        </main>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        inputConfig={confirmState?.inputConfig}
        onConfirm={(v) => confirmState?.onConfirm(v)}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
