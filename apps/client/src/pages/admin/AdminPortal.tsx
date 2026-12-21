import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APP_VERSION,
  MAX_STUDENT_SEATS,
  tLicenseType,
  type LicenseType,
} from '@yq-edu/shared';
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
  Coins,
  ShieldAlert,
  Globe,
  Wifi,
  Sparkles,
} from 'lucide-react';
import { AppTopBar, StatusPill } from '../../components/AppChrome';
import { AuthLoginPage } from '../../components/AuthLoginPage';
import { ConfirmDialog, type ConfirmDialogProps } from '../../components/ConfirmModal';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ApiError,
  apiRequest,
  buildDownloadUrl,
  getAuthToken,
  getDesktopBridge,
  isDemoMode,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';

type AdminTab = 'license' | 'teachers' | 'seats' | 'packs' | 'backup' | 'data' | 'logs';

interface LicenseStatusResp {
  runtime_mode?: 'production' | 'demo';
  server_serial: string;
  school_name: string;
  venue_name: string;
  network_address: string;
  server_version: string;
  runtime_version: string;
  client_version: string;
  curriculum_version_label: string;
  setup_completed: boolean;
  lab_seat_claim_mode?: boolean;
  seat_capacity?: number;
  service_expired: boolean;
  online_seats: number;
  active_teacher_accounts: number;
  last_backup_at: string | null;
  last_backup_status: string | null;
  remote_support: { enabled: boolean; expires_at: string | null; purpose: string | null };
  sample_packages: string[];
  license_eval?: {
    license_type: LicenseType;
    sku: string;
    expire_at: string | null;
    expired: boolean;
    service_expired: boolean;
    days_until_expiry: number | null;
    expiring_soon: boolean;
    watermark_text: string | null;
    meter_enabled: boolean;
    country_code: string;
    locale: 'zh-CN' | 'en-US';
  };
  metering?: {
    balance: number;
    total_recharged: number;
    total_consumed: number;
    security_locked: boolean;
    security_reason: string | null;
    vouchers: Array<{ voucher_id: string; points: number; tier_label: string | null; imported_at: string; actor: string }>;
    ledger: Array<{
      id: number;
      entry_type: string;
      delta_points: number;
      balance_after: number;
      billing_mode: string | null;
      detail: string;
      created_at: string;
    }>;
  };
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
    license_type?: LicenseType;
    sku?: string;
    expire_at?: string | null;
    watermark_text?: string | null;
    meter_enabled?: boolean;
    country_code?: string;
    locale?: 'zh-CN' | 'en-US';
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
  const [demoMode, setDemoMode] = useState<boolean>(() => isDemoMode());
  const [discoveredSerial, setDiscoveredSerial] = useState<string>('');
  const [localFirstRunOtp, setLocalFirstRunOtp] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('license');
  const [banner, setBanner] = useState<{ text: string; tone: 'ok' | 'err' | 'warn' } | null>(null);

  // 首次设置向导字段（SV-02）
  const [wizOtp, setWizOtp] = useState(() => (isDemoMode() ? 'YQ-INIT-2027' : ''));
  const [wizNewPass, setWizNewPass] = useState(() => (isDemoMode() ? 'admin123' : ''));
  const [wizSchool, setWizSchool] = useState(() => (isDemoMode() ? '香洲区暨大未来小学' : ''));
  const [wizVenue, setWizVenue] = useState(() => (isDemoMode() ? '信息科技教室 1' : '信息科技教室 1'));
  const [wizNet, setWizNet] = useState('http://127.0.0.1:8780');
  const [wizLicText, setWizLicText] = useState('');
  const wizLicFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void apiRequest<{
      runtime_mode?: 'production' | 'demo';
      server_serial?: string;
      lan_ips?: string[];
    }>('/api/v1/discovery', { allowWhenSimOffline: true })
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        setDemoMode(isD);
        if (d.server_serial) setDiscoveredSerial(d.server_serial);
        if (d.lan_ips && d.lan_ips[0]) setWizNet(`http://${d.lan_ips[0]}:8780`);
      })
      .catch(() => {});

    const desktop = getDesktopBridge();
    if (desktop?.getHostStatus) {
      void desktop
        .getHostStatus()
        .then((hs) => {
          if (hs.firstRunOtp) setLocalFirstRunOtp(hs.firstRunOtp);
        })
        .catch(() => {});
    }
  }, []);

  // 管理数据
  const [status, setStatus] = useState<LicenseStatusResp | null>(null);
  const [teachers, setTeachers] = useState<Array<{ uid: string; username: string; display_name: string; active: number; created_at: string }>>([]);
  const [maxTeachers, setMaxTeachers] = useState(1);
  const [newTUser, setNewTUser] = useState('');
  const [newTName, setNewTName] = useState('');
  const [newTPass, setNewTPass] = useState('');

  const [seats, setSeats] = useState<
    Array<{
      seat_no: number;
      ip_address: string | null;
      mac_address: string | null;
      device_token: string | null;
      binding_source: string;
      label: string;
      client_version: string | null;
      cache_synced: boolean;
      agent_online?: boolean;
      version_mismatch: boolean;
    }>
  >([]);
  const [onlineAgentsCount, setOnlineAgentsCount] = useState(0);
  const [labClaimMode, setLabClaimMode] = useState(false);
  const [batchIpPrefix, setBatchIpPrefix] = useState('192.168.10.');
  const [batchIpStart, setBatchIpStart] = useState('101');
  const [batchIpCount, setBatchIpCount] = useState('45');
  const [editSeatNo, setEditSeatNo] = useState('1');
  const [editSeatIp, setEditSeatIp] = useState('192.168.10.101');
  const [editSeatMac, setEditSeatMac] = useState('');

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
  const [cloudCfg, setCloudCfg] = useState<{
    default_hq_api_url: string;
    hq_api_url: string;
    hq_sync_enabled: boolean;
    has_device_secret: boolean;
    device_secret_hint: string | null;
    has_hq_public_key: boolean;
    source: 'db' | 'env' | 'none';
    cloud_policy: {
      hq_connected: boolean;
      registered: boolean;
      locked: boolean;
      lock_reason: string | null;
      announcement: string | null;
      synced_at: string | null;
      last_command_ack: { command_id: string; command_type: string; acked_at: string; message: string } | null;
    };
  } | null>(null);
  const [cloudUrlInput, setCloudUrlInput] = useState('');
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(true);
  const [cloudSecretInput, setCloudSecretInput] = useState('');
  const [cloudSaving, setCloudSaving] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);

  const licFileRef = useRef<HTMLInputElement | null>(null);
  const voucherFileRef = useRef<HTMLInputElement | null>(null);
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
      const [st, tResp, sResp, cResp, bResp, mResp, lResp, stSearch, ccResp] = await Promise.all([
        apiRequest<LicenseStatusResp>('/api/v1/license/status', { role: 'admin' }),
        apiRequest<{ teachers: typeof teachers; max_accounts: number }>('/api/v1/admin/teachers', { role: 'admin' }),
        apiRequest<{ seats: typeof seats; lab_seat_claim_mode?: boolean; online_agents_count?: number }>('/api/v1/admin/seats', { role: 'admin' }),
        apiRequest<{ packs: typeof catalogPacks }>('/api/v1/curriculum/catalog', { role: 'admin' }),
        apiRequest<{ backups: typeof backups }>('/api/v1/admin/backups', { role: 'admin' }),
        apiRequest<{ metrics: Record<string, unknown> }>('/api/v1/admin/metrics', { role: 'admin' }),
        apiRequest<{ audit_logs: typeof auditLogs; remote_support_logs: typeof remoteLogs }>('/api/v1/admin/logs', { role: 'admin' }),
        apiRequest<{ students: typeof studentList }>(`/api/v1/admin/students/search?q=${encodeURIComponent(studentQuery)}`, { role: 'admin' }),
        apiRequest<NonNullable<typeof cloudCfg>>('/api/v1/admin/cloud-config', { role: 'admin' }),
      ]);
      setStatus(st);
      setCloudCfg(ccResp);
      setCloudUrlInput(ccResp.hq_api_url || ccResp.default_hq_api_url);
      setCloudSyncEnabled(ccResp.hq_sync_enabled);
      setTeachers(tResp.teachers);
      setMaxTeachers(tResp.max_accounts);
      setSeats(sResp.seats);
      setOnlineAgentsCount(Number(sResp.online_agents_count ?? 0));
      setLabClaimMode(Boolean(sResp.lab_seat_claim_mode ?? st.lab_seat_claim_mode));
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
      window.dispatchEvent(new Event('yq:license-updated'));
      flash('离线授权文件已生效', 'ok');
    } catch (err) {
      const e = err as ApiError;
      flash(`${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
    }
  };

  const handleImportVoucher = async (input: File | string) => {
    try {
      let resp: { points_added?: number; balance?: number; voucher_id?: string };
      if (typeof input === 'string') {
        resp = await apiRequest('/api/v1/admin/vouchers/import', {
          method: 'POST',
          role: 'admin',
          body: { sample_filename: input },
        });
      } else {
        const fd = new FormData();
        fd.append('file', input);
        resp = await apiRequest('/api/v1/admin/vouchers/import', {
          method: 'POST',
          role: 'admin',
          body: fd,
          isFormData: true,
        });
      }
      await refreshAll();
      flash(
        `点卡充值成功：+${resp.points_added ?? 0} 点（${resp.voucher_id ?? '—'}），当前余额 ${resp.balance ?? 0} 点。`,
        'ok',
      );
    } catch (err) {
      const e = err as ApiError;
      flash(`${e.code ? `${e.code}：` : ''}${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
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
      flash(`${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
    }
  };

  // ================= 首次设置向导 =================
  if (wizardMode) {
    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar roleLabel="管理员 · 首次设置向导" onGoHome={onGoHome} />
        <div className="flex flex-1 items-center justify-center px-5 py-8 sm:px-8">
          <div className="grid w-full max-w-5xl overflow-hidden rounded-[34px] border border-[#E2E8F0] bg-white yq-auth-shell md:min-h-[560px] md:grid-cols-[0.92fr_1.15fr]">
            {/* 左：品牌语境区（与登录页同源天光 + 网格大气层） */}
            <div className="yq-login-vista relative hidden flex-col overflow-hidden p-10 md:flex md:border-r md:border-[#E2E8F0]/50 lg:p-12">
              <img
                src={`${import.meta.env.BASE_URL}logo.png`}
                alt="元企科技"
                className="relative z-10 h-8 w-fit object-contain"
              />
              <div className="relative z-10 my-auto py-8">
                <h1 className="text-[32px] font-black leading-[1.18] tracking-tight text-[#0F172A] lg:text-[36px]">
                  校内服务器
                  <br />
                  首次设置向导
                </h1>
                <p className="mt-3.5 max-w-[34ch] text-[13px] leading-relaxed text-[#475569]">
                  新机通电接网后，请输入随箱初始密码（或当前管理员密码），填好学校场地信息并导入授权文件，三分钟即可开机上课。
                </p>
              </div>
            </div>

            {/* 右：设置表单区 */}
            <div className="flex flex-col justify-center p-7 sm:p-10">
              <div className="mb-5 md:hidden">
                <img src={`${import.meta.env.BASE_URL}logo.png`} alt="元企科技" className="h-7 object-contain" />
                <h1 className="mt-3 text-2xl font-black text-[#0F172A]">校内服务器首次设置向导</h1>
                <p className="mt-1 text-sm text-[#475569]">
                  请输入随箱初始密码，设置学校场地信息并导入授权文件。
                </p>
              </div>
              <div className="space-y-3 text-sm">
                {discoveredSerial && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#64748B]">本机设备序列号（用于向元企科技申请专属授权）</div>
                      <div className="font-mono text-sm font-black tracking-wide text-[#0F172A] select-all">
                        {discoveredSerial}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(discoveredSerial);
                        flash(`已复制设备序列号：${discoveredSerial}`, 'ok');
                      }}
                      className="yq-btn-secondary yq-btn-sm shrink-0 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                  </div>
                )}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-[#334155]">初始密码（或当前管理员密码）</label>
                    {localFirstRunOtp && (
                      <button
                        type="button"
                        onClick={() => {
                          setWizOtp(localFirstRunOtp);
                          flash('已读取本机一次性初始化密码，激活完成后该凭据文件将自动销毁', 'ok');
                        }}
                        className="text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                      >
                        读取本机初始密码
                      </button>
                    )}
                  </div>
                  <input
                    value={wizOtp}
                    onChange={(e) => setWizOtp(e.target.value)}
                    placeholder="请输入一次性初始密码（例如 YQ-XXXX-XXXX）"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 font-mono outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">
                    设置新管理员密码（{demoMode ? '至少 6 位' : '至少 8 位，且不能与初始密码相同'}）
                  </label>
                  <input
                    type="password"
                    value={wizNewPass}
                    onChange={(e) => setWizNewPass(e.target.value)}
                    placeholder="请输入新的管理员登录密码"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-[#334155]">学校名称</label>
                    <input
                      value={wizSchool}
                      onChange={(e) => setWizSchool(e.target.value)}
                      placeholder="例如 某某实验小学"
                      className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-[#334155]">教学场地</label>
                    <input
                      value={wizVenue}
                      onChange={(e) => setWizVenue(e.target.value)}
                      placeholder="例如 信息科技教室 1"
                      className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="font-bold text-[#334155]">局域网访问地址</label>
                  <input value={wizNet} onChange={(e) => setWizNet(e.target.value)} className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 outline-none focus:border-[#0E3386] focus:bg-white" />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-[#334155]">离线授权文件（硬件绑定加密授权）</label>
                    <input
                      ref={wizLicFileRef}
                      type="file"
                      accept=".json,.yqlic"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        void f.text().then((txt) => {
                          setWizLicText(txt);
                          try {
                            const parsed = JSON.parse(txt) as { payload?: { school_name?: string; venue_name?: string } };
                            if (parsed.payload?.school_name && !wizSchool.trim()) {
                              setWizSchool(parsed.payload.school_name);
                            }
                            if (parsed.payload?.venue_name) {
                              setWizVenue(parsed.payload.venue_name);
                            }
                          } catch {
                            // let server validate JSON
                          }
                          flash(`已加载授权文件：${f.name}`, 'ok');
                        });
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => wizLicFileRef.current?.click()}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      选择本地授权文件
                    </button>
                  </div>
                  <textarea rows={3} value={wizLicText} onChange={(e) => setWizLicText(e.target.value)} placeholder="点击右上角选择本地离线授权文件，或直接粘贴授权内容" className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-xs outline-none focus:border-[#0E3386] focus:bg-white" />
                </div>
                {banner && (
                  <div className={`rounded-xl px-3.5 py-2 text-xs font-bold ${banner.tone === 'err' ? 'bg-[#FEECEB] text-[#B91C1C]' : 'bg-[#E9F5EE] text-[#1D5C3B]'}`}>
                    {banner.text}
                  </div>
                )}
                <div className="yq-btn-group flex gap-2 pt-2">
                  <button type="button" onClick={() => setWizardMode(false)} className="yq-btn-secondary rounded-xl px-4 py-2.5 font-semibold cursor-pointer">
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
                        window.dispatchEvent(new Event('yq:license-updated'));
                        flash('首次设置已完成！建议立即前往「备份与恢复」导出主密钥备份并妥善保管。', 'ok');
                      } catch (err) {
                        flash(err instanceof Error ? err.message : '设置失败', 'err');
                      }
                    }}
                    className="yq-btn-primary flex-1 rounded-xl py-2.5 font-bold cursor-pointer"
                  >
                    完成首次设置并进入管理台
                  </button>
                </div>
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
      <AuthLoginPage
        variant="admin"
        topBarRoleLabel="学校管理端 · 登录"
        onGoHome={onGoHome}
        roleTitle="学校管理端"
        roleMeta="授权 · 机位 · 备份恢复"
        formTitle="学校管理员登录"
        formHint="请输入学校管理员账号与密码"
        usernameLabel="账号"
        usernamePlaceholder="请输入管理员账号"
        username={username}
        onUsernameChange={setUsername}
        password={password}
        onPasswordChange={setPassword}
        submitLabel="登录学校管理端"
        errorMsg={loginErr}
        onSubmit={(e) => void handleLogin(e)}
      />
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
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel="学校管理端"
        subtitle={status ? `序列号 ${status.server_serial} · v${status.server_version}` : ''}
        onGoHome={onGoHome}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setAuthToken('admin', null);
              setAuthed(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569] ring-1 ring-[#E2E8F0] transition hover:bg-[#FFF3EC] hover:text-[#EA5B18] cursor-pointer"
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
        ref={voucherFileRef}
        type="file"
        accept=".json,.yqvoucher"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportVoucher(f);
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
        <aside className="flex w-[206px] shrink-0 flex-col gap-1 border-r border-[#E2E8F0]/60 bg-white/55 p-2.5 backdrop-blur-xl">
          {navItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`yq-nav-item flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[15px] font-bold cursor-pointer ${
                tab === id
                  ? 'yq-nav-item-active'
                  : 'text-[#475569] hover:bg-white/70 hover:text-[#0F172A]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
          <div className="mt-auto rounded-xl border border-[#E2E8F0] bg-white/75 p-2.5 text-[11px] text-[#475569]">
            <div className="flex items-center gap-1 font-bold text-[#0F172A]">
              <Lock className="h-3 w-3 text-[#0E3386]" />
              最小权限隔离
            </div>
            <div className="mt-0.5 leading-snug">管理台专注设备与运维，不设学生作品内容入口。</div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 overflow-y-auto px-5 py-5 lg:px-8 lg:py-7 [&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[1680px]">
          {banner && (
            <div
              className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold ${
                banner.tone === 'ok'
                  ? 'border-[#B6DFC7] bg-[#E9F5EE] text-[#1D5C3B]'
                  : banner.tone === 'warn'
                    ? 'border-[#F4C4AC] bg-[#FFF3EC] text-[#9A3412]'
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
                  <h1 className="text-2xl font-black text-[#0F172A]">授权</h1>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (status?.school_name) setWizSchool(status.school_name);
                        if (status?.venue_name) setWizVenue(status.venue_name);
                        setWizardMode(true);
                      }}
                      className="yq-btn-tertiary yq-btn-sm rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                    >
                      重开首次设置向导
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshAll()}
                      className="yq-btn-tertiary yq-btn-sm inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      刷新
                    </button>
                  </div>
                </div>

                {/* V2.0 授权状态警示横幅（E405 到期只读 / 到期倒计时 / E408 防篡改锁定 / DEMO-KIT 水印提醒） */}
                {status.license_eval?.expired && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-sm text-[#991B1B]">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <div className="font-black">授权已于 {status.license_eval.expire_at} 到期（只读模式）</div>
                      <div className="mt-0.5 text-xs">
                        已暂停新开课与学生入座，历史班级、成绩与学习档案仍可查看和导出。导入新的离线授权文件即可恢复。
                      </div>
                    </div>
                  </div>
                )}
                {!status.license_eval?.expired && status.license_eval?.expiring_soon && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-3 text-sm text-[#9A3412]">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <div className="font-black">
                        授权即将到期：剩余 {status.license_eval.days_until_expiry} 天（到期日 {status.license_eval.expire_at}）
                      </div>
                      <div className="mt-0.5 text-xs">请提前导入续期离线授权文件，避免到期后影响正常上课。</div>
                    </div>
                  </div>
                )}
                {status.license_eval?.license_type === 'demo' && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-3 text-sm text-[#1E3A8A]">
                    <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#EA5B18]" />
                    <div>
                      <div className="font-black">当前为演示版授权（DEMO-KIT）</div>
                      <div className="mt-0.5 text-xs">
                        水印：{status.license_eval.watermark_text || '元启具身 · 演示专用'} · 有效期至 {status.license_eval.expire_at ?? '—'}
                      </div>
                    </div>
                  </div>
                )}
                {status.metering?.security_locked && (
                  <div className="flex items-start gap-3 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-sm text-[#991B1B]">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <div className="font-black">时间或计次账本校验异常（E408）</div>
                      <div className="mt-0.5 text-xs">{status.metering.security_reason || '请校准服务器时间后联系技术支持。'}</div>
                    </div>
                  </div>
                )}

                {/* 授权详情双列表格（V2.0 商业模式 + 硬件绑定加密授权） */}
                <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                  <table className="w-full text-left text-sm">
                    <tbody className="divide-y divide-[#EFF3F8]">
                      {[
                        ['授权编号', lic?.license_id ?? '未导入（请先导入离线授权文件）'],
                        ['学校与教学场地', `${lic?.school_name ?? status.school_name} · ${lic?.venue_name ?? status.venue_name}`],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">{k}</td>
                          <td className="px-5 py-3.5 font-medium text-[#0F172A]">{v}</td>
                        </tr>
                      ))}
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">服务器序列号</td>
                        <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-bold select-all">{status.server_serial}</span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(status.server_serial);
                                flash(`已复制服务器序列号：${status.server_serial}`);
                              }}
                              className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="h-3 w-3" />
                              复制
                            </button>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">授权类型</td>
                        <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusPill
                              tone={
                                status.license_eval?.expired
                                  ? 'red'
                                  : status.license_eval?.license_type === 'demo'
                                    ? 'orange'
                                    : status.license_eval?.license_type === 'metered'
                                      ? 'blue'
                                      : 'green'
                              }
                            >
                              {tLicenseType(status.license_eval?.license_type ?? 'perpetual')} · {status.license_eval?.sku ?? 'EDU-H1'}
                            </StatusPill>
                            <span className="text-xs text-[#475569]">硬件绑定加密授权 · {lic?.tier_label ?? '—'}</span>
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">使用有效期</td>
                        <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                          {status.license_eval?.expire_at ? (
                            <span className={status.license_eval.expired ? 'font-bold text-[#B91C1C]' : ''}>
                              至 {status.license_eval.expire_at}（
                              {status.license_eval.expired
                                ? '已到期 · 仅保留历史档案只读导出'
                                : `剩余 ${status.license_eval.days_until_expiry ?? 0} 天`}
                              ）
                            </span>
                          ) : (
                            <span className="font-semibold text-[#1D5C3B]">永久有效（不限授课时长）</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">学生席位</td>
                        <td className="px-5 py-3.5">
                          {lic ? (
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-[#0F172A]">
                                {lic.student_seats} 席（当前在线 {status.online_seats}）
                              </span>
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EFF3F8]">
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
                        <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">教师账号</td>
                        <td className="px-5 py-3.5">
                          {lic ? (
                            <div className="flex items-center gap-3">
                              <span className="font-semibold text-[#0F172A]">
                                {lic.teacher_accounts} 个（已启用 {status.active_teacher_accounts}）
                              </span>
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EFF3F8]">
                                <div
                                  className={`h-full rounded-full transition-[width] ${status.active_teacher_accounts >= lic.teacher_accounts ? 'bg-[#EA5B18]' : 'bg-[#236B46]'}`}
                                  style={{ width: `${Math.min(100, (status.active_teacher_accounts / Math.max(1, lic.teacher_accounts)) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                      {[
                        [
                          '年度维保与更新期',
                          lic
                            ? `${lic.service_start_date} 至 ${lic.service_end_date}${status.service_expired ? '（已到期：现有课程照常使用，拒绝新更新包）' : '（有效期内）'}`
                            : '—',
                        ],
                        [
                          '区域与默认语言',
                          `${status.license_eval?.country_code ?? 'CN'} · ${status.license_eval?.locale === 'en-US' ? 'English (en-US)' : '简体中文 (zh-CN)'}`,
                        ],
                        [
                          '已开通课程包',
                          lic && lic.packs.length > 0
                            ? lic.packs.map((p) => `${p.name ?? p.pack_id} ${p.version}`).join('、')
                            : '无',
                        ],
                        ['课程库与平台版本', `${status.curriculum_version_label} · 平台 v${status.server_version}（引擎 v${status.runtime_version}）`],
                      ].map(([k, v]) => (
                        <tr key={k}>
                          <td className="w-44 bg-[#F8FAFC] px-5 py-3.5 font-bold text-[#334155]">{k}</td>
                          <td className="px-5 py-3.5 font-medium text-[#0F172A]">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="yq-btn-group flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => licFileRef.current?.click()}
                    className="yq-btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-bold cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    导入离线授权文件
                  </button>
                  <button
                    type="button"
                    onClick={() => voucherFileRef.current?.click()}
                    className="yq-btn-secondary inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer"
                  >
                    <Coins className="h-4 w-4 text-[#EA5B18]" />
                    导入离线点卡充值包
                  </button>
                  <button
                    type="button"
                    onClick={() => packFileRef.current?.click()}
                    className="yq-btn-secondary inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-bold cursor-pointer"
                  >
                    <Package className="h-4 w-4" />
                    导入课程包或更新包
                  </button>
                </div>

                {/* 官网总部云控与自动授权绑定（支持断网离线兜底与纯离线模式一键切换） */}
                {cloudCfg && (
                  <div className="yq-panel space-y-4 p-5" data-testid="admin-cloud-config-panel">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                          <Globe className="h-4 w-4 text-[#0E3386]" />
                          官网总部云控与自动授权绑定
                        </h2>
                        <p className="mt-0.5 text-xs text-[#475569]">
                          仅校内主机与官网总部通信（学生端始终局域网直连）；断网时自动沿用本机缓存授权，不影响上课。
                        </p>
                      </div>
                      <StatusPill
                        tone={
                          !cloudCfg.hq_sync_enabled
                            ? 'neutral'
                            : cloudCfg.cloud_policy.locked
                              ? 'red'
                              : cloudCfg.cloud_policy.hq_connected && cloudCfg.cloud_policy.registered
                                ? 'green'
                                : cloudCfg.cloud_policy.hq_connected
                                  ? 'orange'
                                  : 'neutral'
                        }
                      >
                        {!cloudCfg.hq_sync_enabled
                          ? '纯离线模式'
                          : cloudCfg.cloud_policy.locked
                            ? '总部已远程锁定'
                            : cloudCfg.cloud_policy.hq_connected && cloudCfg.cloud_policy.registered
                              ? '已连通总部 · 已建档'
                              : cloudCfg.cloud_policy.hq_connected
                                ? '已连通总部 · 待建档'
                                : '未连通总部（离线兜底）'}
                      </StatusPill>
                    </div>

                    {cloudCfg.cloud_policy.locked && (
                      <div className="flex items-center gap-2 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-xs font-bold text-[#B91C1C]">
                        <Lock className="h-4 w-4 shrink-0" />
                        <span>当前锁定原因：{cloudCfg.cloud_policy.lock_reason || '总部云控中心已暂停本校服务'}</span>
                      </div>
                    )}
                    {cloudCfg.cloud_policy.announcement && (
                      <div className="flex items-center gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-semibold text-[#1E3A8A]">
                        <Wifi className="h-4 w-4 shrink-0" />
                        <span>总部公告：{cloudCfg.cloud_policy.announcement}</span>
                      </div>
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>官网总控地址</span>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={cloudUrlInput}
                            onChange={(e) => setCloudUrlInput(e.target.value)}
                            placeholder={cloudCfg.default_hq_api_url}
                            className="flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs font-normal text-[#0F172A]"
                          />
                          <button
                            type="button"
                            onClick={() => setCloudUrlInput(cloudCfg.default_hq_api_url)}
                            className="yq-btn-secondary yq-btn-sm shrink-0 cursor-pointer"
                          >
                            填入官网
                          </button>
                        </div>
                      </label>

                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>
                          设备防重放密钥（可选，严格模式必填）
                          {cloudCfg.has_device_secret && (
                            <span className="ml-1.5 font-mono text-[11px] font-normal text-[#1D5C3B]">
                              已加密保存 {cloudCfg.device_secret_hint}
                            </span>
                          )}
                        </span>
                        <input
                          type="password"
                          value={cloudSecretInput}
                          onChange={(e) => setCloudSecretInput(e.target.value)}
                          placeholder={cloudCfg.has_device_secret ? '留空保持当前密钥不变' : '留空为兼容模式，或填入总部密钥'}
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs font-normal text-[#0F172A]"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cloudSyncEnabled}
                          onChange={(e) => setCloudSyncEnabled(e.target.checked)}
                          className="h-4 w-4 accent-[#0E3386]"
                        />
                        启用联网同步总部（关闭后为纯离线模式，不向公网发起请求）
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {cloudCfg.has_device_secret && (
                          <button
                            type="button"
                            disabled={cloudSaving}
                            onClick={async () => {
                              setCloudSaving(true);
                              try {
                                await apiRequest('/api/v1/admin/cloud-config', {
                                  method: 'PUT',
                                  role: 'admin',
                                  body: { clear_secret: true },
                                });
                                setCloudSecretInput('');
                                await refreshAll();
                                flash('已清除设备防重放密钥', 'ok');
                              } catch (err) {
                                if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '操作失败', 'err');
                              } finally {
                                setCloudSaving(false);
                              }
                            }}
                            className="yq-btn-secondary yq-btn-sm cursor-pointer"
                          >
                            清除密钥
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={cloudSaving}
                          onClick={async () => {
                            setCloudSaving(true);
                            try {
                              const r = await apiRequest<{
                                sync_result?: { hq_connected: boolean; registered: boolean; message: string } | null;
                              }>('/api/v1/admin/cloud-config', {
                                method: 'PUT',
                                role: 'admin',
                                body: {
                                  hq_api_url: cloudUrlInput.trim(),
                                  hq_sync_enabled: cloudSyncEnabled,
                                  ...(cloudSecretInput.trim() ? { hq_device_secret: cloudSecretInput.trim() } : {}),
                                  sync_now: cloudSyncEnabled,
                                },
                              });
                              setCloudSecretInput('');
                              await refreshAll();
                              const msg = r.sync_result?.message ?? '云控配置已保存';
                              flash(msg, r.sync_result?.hq_connected === false && cloudSyncEnabled ? 'warn' : 'ok');
                            } catch (err) {
                              if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '保存失败', 'err');
                            } finally {
                              setCloudSaving(false);
                            }
                          }}
                          className="yq-btn-primary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${cloudSaving ? 'animate-spin' : ''}`} />
                          {cloudSaving ? '正在保存与探测…' : '保存并测试连通'}
                        </button>
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={async () => {
                            setCloudSyncing(true);
                            try {
                              const res = await apiRequest<{
                                hq_connected: boolean;
                                registered: boolean;
                                license_updated?: boolean;
                                message: string;
                              }>('/api/v1/license/sync-online', {
                                method: 'POST',
                                role: 'admin',
                              });
                              await refreshAll();
                              flash(res.message, res.hq_connected ? 'ok' : 'warn');
                            } catch (err) {
                              if (!handleAuthExpired(err)) flash(err instanceof Error ? err.message : '同步失败', 'err');
                            } finally {
                              setCloudSyncing(false);
                            }
                          }}
                          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                          {cloudSyncing ? '正在拉取…' : '立即拉取授权与指令'}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[#EFF3F8] pt-3 text-[11px] text-[#64748B]">
                      <span>上次同步：{cloudCfg.cloud_policy.synced_at ? cloudCfg.cloud_policy.synced_at.replace('T', ' ').slice(0, 19) : '尚未同步'}</span>
                      <span>总部验签公钥：{cloudCfg.has_hq_public_key ? '已自动固定互信' : '待首次建档同步后固定'}</span>
                      {cloudCfg.cloud_policy.last_command_ack && (
                        <span>
                          最近指令：{cloudCfg.cloud_policy.last_command_ack.command_type}（{cloudCfg.cloud_policy.last_command_ack.message}）
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* PRD V2.0 3.2：离线点卡充值与计次核销台账（EDU-Y1 模式或已有充值记录时展开） */}
                {(status.license_eval?.meter_enabled || (status.metering?.total_recharged ?? 0) > 0) && status.metering && (
                  <div className="yq-panel space-y-4 p-5" data-testid="admin-metering-panel">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                          <Coins className="h-4 w-4 text-[#EA5B18]" />
                          离线点卡与计次账本
                        </h2>
                        <p className="mt-0.5 text-xs text-[#475569]">
                          导入离线点卡充值点数，查看扣点明细并导出对账单。
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={buildDownloadUrl('/api/v1/exports/metering-statement?format=csv', 'admin')}
                          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1"
                        >
                          <Download className="h-3.5 w-3.5" />
                          导出对账 CSV
                        </a>
                        <a
                          href={buildDownloadUrl('/api/v1/exports/metering-statement?format=html', 'admin')}
                          target="_blank"
                          rel="noreferrer"
                          className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1"
                        >
                          <Download className="h-3.5 w-3.5" />
                          打印对账单 (PDF)
                        </a>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">当前可用点数</div>
                        <div className={`mt-1 font-mono text-2xl font-black ${status.metering.balance <= 0 ? 'text-[#B91C1C]' : 'text-[#EA5B18]'}`}>
                          {status.metering.balance}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">累计充值点数</div>
                        <div className="mt-1 font-mono text-2xl font-black text-[#1D5C3B]">{status.metering.total_recharged}</div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">累计核销点数</div>
                        <div className="mt-1 font-mono text-2xl font-black text-[#0F172A]">{status.metering.total_consumed}</div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] font-semibold text-[#64748B]">账本校验</div>
                        <div className="mt-1.5">
                          <StatusPill tone={status.metering.security_locked ? 'red' : 'green'}>
                            {status.metering.security_locked ? '校验异常 (E408)' : '正常'}
                          </StatusPill>
                        </div>
                      </div>
                    </div>

                    {status.metering.vouchers.length > 0 && (
                      <div className="overflow-hidden rounded-xl border border-[#E2E8F0]">
                        <div className="bg-[#EFF3F8] px-3 py-1.5 text-xs font-bold text-[#334155]">
                          已充值点卡记录
                        </div>
                        <div className="divide-y divide-[#EFF3F8] text-xs">
                          {status.metering.vouchers.slice(0, 6).map((v) => (
                            <div key={v.voucher_id} className="flex items-center justify-between px-3 py-2">
                              <span className="font-mono font-bold text-[#0F172A]">
                                {v.voucher_id} · <span className="text-[#1D5C3B]">+{v.points} 点</span>
                              </span>
                              <span className="text-[#64748B]">
                                {v.tier_label ?? '离线点卡'} · {v.imported_at.replace('T', ' ').slice(0, 16)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 离线授权与升级体验包：仅演示模式展示，正式商业版彻底隐藏 */}
                {status.runtime_mode === 'demo' && status.sample_packages.length > 0 && (
                  <details className="yq-panel p-4">
                    <summary className="cursor-pointer select-none text-sm font-bold text-[#334155] hover:text-[#0E3386]">
                      测试授权与体验包
                    </summary>
                    <p className="mt-1.5 text-xs text-[#475569]">
                      点击下方测试包可切换不同授权状态，或下载离线文件手动导入：
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {[
                        { prefix: 'license_edu_h1_45seats', label: 'EDU-H1 45 席永久买断版（恢复标准）', kind: 'lic', tag: '永久买断', tone: 'blue' as const },
                        { prefix: 'license_full_expansion_90seats', label: 'EDU-H1 90 席 + 全课程包扩容', kind: 'lic', tag: '扩容解锁', tone: 'green' as const },
                        { prefix: 'license_edu_s1_subscription_active', label: 'EDU-S1 轻量年租版（剩 20 天提醒）', kind: 'lic', tag: '0押金年租', tone: 'orange' as const },
                        { prefix: 'license_edu_s1_subscription_expired', label: 'EDU-S1 到期只读锁定态（E405）', kind: 'lic', tag: '到期只读', tone: 'red' as const },
                        { prefix: 'license_edu_y1_metered_45seats', label: 'EDU-Y1 研学/430 计次版（45 席）', kind: 'lic', tag: '计次模式', tone: 'blue' as const },
                        { prefix: 'license_demo_kit_90d', label: 'DEMO-KIT 90 天便携演示盒（含水印）', kind: 'lic', tag: '演示水印', tone: 'orange' as const },
                        { prefix: 'voucher_500pts', label: '500 点离线充值卡', kind: 'voucher', tag: '点卡充值', tone: 'green' as const },
                        { prefix: 'voucher_1000pts', label: '1,000 点标准离线充值卡', kind: 'voucher', tag: '点卡充值', tone: 'green' as const },
                        { prefix: 'license_tampered_E401', label: '损坏或篡改离线授权文件', kind: 'lic', tag: '安全拦截', tone: 'red' as const },
                        { prefix: 'license_wrong_serial_E401', label: '非本机序列号离线授权文件', kind: 'lic', tag: '安全拦截', tone: 'red' as const },
                        { prefix: 'update_2027_spring', label: '常规维护离线更新包', kind: 'pack', tag: '平滑升级', tone: 'green' as const },
                        { prefix: 'update_expired_service_E403', label: '超出维保期更新包（E403）', kind: 'pack', tag: '期限提示', tone: 'orange' as const },
                        { prefix: 'update_rollback_sim_E404', label: '升级异常自动回滚（E404）', kind: 'pack', tag: '自动回滚', tone: 'orange' as const },
                        { prefix: 'pack_incompatible_E302', label: '高版本不兼容课程包（E302）', kind: 'pack', tag: '版本保护', tone: 'orange' as const },
                      ]
                        .map((item) => ({
                          ...item,
                          file: status.sample_packages.find((fn) => fn.startsWith(item.prefix)),
                        }))
                        .filter((item): item is typeof item & { file: string } => Boolean(item.file))
                        .map((it) => (
                          <div key={it.file} className="flex items-center justify-between gap-2 yq-panel px-3 py-2 text-xs transition hover:border-[#0E3386]">
                            <button
                              type="button"
                              onClick={() =>
                                void (it.kind === 'lic'
                                  ? handleImportLicense(it.file)
                                  : it.kind === 'voucher'
                                    ? handleImportVoucher(it.file)
                                    : handleImportPackOrUpdate(it.file))
                              }
                              className="flex min-w-0 flex-1 items-center gap-2 text-left font-bold text-[#0F172A] hover:text-[#0E3386] cursor-pointer"
                            >
                              <StatusPill tone={it.tone} className="shrink-0 text-[10px] px-1.5 py-0">
                                {it.tag}
                              </StatusPill>
                              <span className="truncate">{it.label}</span>
                            </button>
                            <a
                              href={buildDownloadUrl(`/api/v1/admin/samples/${it.file}`, 'admin')}
                              className="yq-btn-tertiary yq-btn-sm shrink-0 text-[#475569] hover:text-[#0E3386]"
                              title="下载离线体验文件"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        ))}
                    </div>
                  </details>
                )}
              </div>

              {/* 右侧三张快捷操作卡 */}
              <div className="space-y-4 lg:col-span-4">
                <div className="yq-panel p-5">
                  <div className="text-base font-black text-[#0F172A]">备份</div>
                  <div className="mt-2 text-sm text-[#475569]">
                    最近备份：{status.last_backup_at ? status.last_backup_at.replace('T', ' ').slice(0, 16) : '尚未备份'}
                  </div>
                  <div className="mt-1 text-sm text-[#1D5C3B] font-semibold">
                    状态：{status.last_backup_status ?? '—'}（已加密保护）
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
                    className="yq-btn-secondary mt-4 w-full py-2.5 text-sm font-bold cursor-pointer"
                  >
                    导出到 U 盘
                  </button>
                </div>

                <div className="yq-panel p-5">
                  <div className="text-base font-black text-[#0F172A]">诊断</div>
                  <div className="mt-2 text-sm text-[#475569]">自动隐藏学生姓名、学号与作品内容，放心发送给售后排障</div>
                  <a
                    href={buildDownloadUrl('/api/v1/admin/diagnostics', 'admin')}
                    className="yq-btn-secondary mt-4 flex w-full py-2.5 text-sm font-bold"
                  >
                    导出诊断包
                  </a>
                </div>

                <div className="yq-panel p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-black text-[#0F172A]">远程协助</span>
                    <StatusPill tone={status.remote_support.enabled ? 'orange' : 'neutral'}>
                      {status.remote_support.enabled ? '已临时开启' : '未开启'}
                    </StatusPill>
                  </div>
                  <div className="mt-2 text-xs text-[#475569]">
                    {status.remote_support.enabled
                      ? `有效期至 ${status.remote_support.expires_at?.replace('T', ' ').slice(0, 16)}`
                      : '默认关闭，仅在需要协助排障时经学校授权临时开启，并全程留痕。'}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleRemoteSupport()}
                    className={`mt-4 w-full py-2.5 text-sm font-bold cursor-pointer ${
                      status.remote_support.enabled
                        ? 'yq-btn-primary'
                        : 'yq-btn-secondary'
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
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-2xl font-black">教师账号管理</h1>
                <StatusPill tone={teachers.filter((t) => t.active).length >= maxTeachers ? 'orange' : 'green'}>
                  已启用 {teachers.filter((t) => t.active).length} / 授权上限 {maxTeachers}
                </StatusPill>
              </div>
              <div className="grid gap-2 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-4">
                <input value={newTUser} onChange={(e) => setNewTUser(e.target.value)} placeholder="登录账号" className="yq-panel px-3 py-2 text-sm" />
                <input value={newTName} onChange={(e) => setNewTName(e.target.value)} placeholder="教师姓名" className="yq-panel px-3 py-2 text-sm" />
                <input type="password" value={newTPass} onChange={(e) => setNewTPass(e.target.value)} placeholder="初始密码(≥6位)" className="yq-panel px-3 py-2 text-sm" />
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
                      <th className="px-4 py-2.5">账号</th>
                      <th className="px-4 py-2.5">姓名</th>
                      <th className="px-4 py-2.5">状态</th>
                      <th className="px-4 py-2.5 text-right">操作</th>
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
                <a
                  href={buildDownloadUrl('/api/v1/admin/seats/export', 'admin')}
                  className="yq-btn-secondary inline-flex items-center gap-1.5"
                >
                  <Download className="h-4 w-4" />
                  导出机位 CSV
                </a>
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
                  <a
                    href={buildDownloadUrl('/api/v1/admin/lab-policy-kit', 'admin')}
                    className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold"
                  >
                    <Download className="h-4 w-4" />
                    下载 Windows 系统策略部署包 (.zip)
                  </a>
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
                      <th className="px-4 py-2.5">座位号</th>
                      <th className="px-4 py-2.5">固定内网 IP</th>
                      <th className="px-4 py-2.5">认座方式</th>
                      <th className="px-4 py-2.5">浏览器 / MAC 绑定</th>
                      <th className="px-4 py-2.5">系统守护</th>
                      <th className="px-4 py-2.5">版本</th>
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
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black">全校数据加密备份与恢复</h1>
                  <p className="text-sm text-[#475569]">每日自动备份至本机备份盘，滚动保留最近 30 天。换机恢复需同步提供主密钥备份与新授权文件。</p>
                </div>
                <div className="yq-btn-group flex gap-2">
                  <a
                    href={buildDownloadUrl('/api/v1/admin/master-key/export', 'admin')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5 yq-panel px-4 py-2 text-sm font-bold hover:bg-[#EFF3F8]"
                  >
                    <Key className="h-4 w-4 text-[#EA5B18]" />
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
                      <th className="px-4 py-2.5">备份文件</th>
                      <th className="px-4 py-2.5">类型</th>
                      <th className="px-4 py-2.5">大小</th>
                      <th className="px-4 py-2.5">时间</th>
                      <th className="px-4 py-2.5 text-right">操作</th>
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
                          <a
                            href={buildDownloadUrl(`/api/v1/admin/backups/${b.filename}/download`, 'admin')}
                            className="yq-btn-tertiary yq-btn-sm text-xs font-bold text-[#0E3386] hover:underline"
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
                      <th className="px-4 py-2.5">学号</th>
                      <th className="px-4 py-2.5">姓名</th>
                      <th className="px-4 py-2.5">班级</th>
                      <th className="px-4 py-2.5 text-right">彻底删除</th>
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
                <h1 className="text-2xl font-black">运行状态、排障诊断与审计日志</h1>
                <div className="yq-btn-group flex gap-2">
                  <a
                    href={buildDownloadUrl('/api/v1/admin/metrics?download=1', 'admin')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5"
                  >
                    <Download className="h-4 w-4 text-[#0E3386]" />
                    导出运行统计报告
                  </a>
                  <a
                    href={buildDownloadUrl('/api/v1/admin/diagnostics', 'admin')}
                    className="yq-btn-primary inline-flex items-center gap-1.5"
                  >
                    <FileArchive className="h-4 w-4" />
                    一键导出诊断包
                  </a>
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
