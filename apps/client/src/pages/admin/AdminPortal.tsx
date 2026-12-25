import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyRound,
  Users,
  Cpu,
  Package,
  HardDrive,
  UserX,
  Activity,
  Lock,
  LogOut,
} from 'lucide-react';
import { AppTopBar } from '../../components/AppChrome';
import { AuthLoginPage } from '../../components/AuthLoginPage';
import { ConfirmDialog, type ConfirmDialogProps } from '../../components/ConfirmModal';
import {
  ApiError,
  apiRequest,
  getAuthToken,
  getDesktopBridge,
  isDemoMode,
  isDesktopClient,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import type { WizardStep } from './AdminSetupWizard';
const AdminLicenseCloudTab = React.lazy(() =>
  import('./AdminLicenseCloudTab').then((m) => ({ default: m.AdminLicenseCloudTab })),
);
const AdminOpsTabs = React.lazy(() =>
  import('./AdminOpsTabs').then((m) => ({ default: m.AdminOpsTabs })),
);
const AdminSetupWizard = React.lazy(() =>
  import('./AdminSetupWizard').then((m) => ({ default: m.AdminSetupWizard })),
);
const AdminTeachersSeatsTab = React.lazy(() =>
  import('./AdminTeachersSeatsTab').then((m) => ({ default: m.AdminTeachersSeatsTab })),
);
import type {
  AdminBanner,
  AdminTab,
  AuditLogRow,
  BackupRow,
  CatalogPackRow,
  CloudConfigSummary,
  LicenseStatusResp,
  RemoteSupportLogRow,
  SeatRegistryRow,
  StudentSearchRow,
  TeacherAccountRow,
} from './admin-types';

export const AdminPortal: React.FC<{
  onGoHome: () => void;
  onGoTeacher?: () => void;
  startInWizard?: boolean;
}> = ({ onGoHome, onGoTeacher, startInWizard = false }) => {
  const [wizardMode, setWizardMode] = useState(startInWizard);
  const [wizardInitialStep, setWizardInitialStep] = useState<WizardStep | undefined>(undefined);
  useEffect(() => {
    setWizardMode(startInWizard);
  }, [startInWizard]);
  const [authed, setAuthed] = useState(Boolean(getAuthToken('admin')));
  const [demoMode, setDemoMode] = useState<boolean>(() => isDemoMode());
  const [demoAdminCreds, setDemoAdminCreds] = useState<{ username: string; password: string } | null>(null);
  const [discoveredSerial, setDiscoveredSerial] = useState<string>('');
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [setupCompleted, setSetupCompleted] = useState<boolean | null>(null);
  const [hasValidLicense, setHasValidLicense] = useState<boolean>(false);
  const [localFirstRunOtp, setLocalFirstRunOtp] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('license');
  const [banner, setBanner] = useState<AdminBanner | null>(null);

  // 首次设置向导字段（SV-02）
  const [wizOtp, setWizOtp] = useState('');
  const [wizNewPass, setWizNewPass] = useState('');
  const [wizSchool, setWizSchool] = useState(() => (isDemoMode() ? '香洲区暨大未来小学' : ''));
  const [wizVenue, setWizVenue] = useState(() => (isDemoMode() ? '信息科技教室 1' : '信息科技教室 1'));
  const [wizNet, setWizNet] = useState('http://127.0.0.1:8780');
  const [wizLicText, setWizLicText] = useState('');

  useEffect(() => {
    void apiRequest<{
      runtime_mode?: 'production' | 'demo';
      server_serial?: string;
      lan_ips?: string[];
      setup_completed?: boolean;
      has_valid_license?: boolean;
      school_name?: string;
      venue_name?: string;
      demo_quick_login?: {
        enabled?: boolean;
        admin?: { username?: string; password?: string };
      };
    }>('/api/v1/discovery', { allowWhenSimOffline: true })
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        setDemoMode(isD);
        if (
          isD &&
          !isDesktopClient() &&
          d.demo_quick_login?.enabled &&
          d.demo_quick_login.admin?.username &&
          d.demo_quick_login.admin?.password
        ) {
          const creds = {
            username: d.demo_quick_login.admin.username,
            password: d.demo_quick_login.admin.password,
          };
          setDemoAdminCreds(creds);
          setUsername((prev) => (prev ? prev : creds.username));
          setPassword((prev) => (prev ? prev : creds.password));
        } else {
          setDemoAdminCreds(null);
        }
        if (d.server_serial) setDiscoveredSerial(d.server_serial);
        if (Array.isArray(d.lan_ips)) {
          setLanIps(d.lan_ips);
          if (d.lan_ips[0]) setWizNet(`http://${d.lan_ips[0]}:8780`);
        }
        setSetupCompleted(Boolean(d.setup_completed));
        setHasValidLicense(Boolean(d.has_valid_license));
        if (d.school_name && d.school_name !== '未设置学校') {
          setWizSchool((prev) => prev || d.school_name!);
        }
        if (d.venue_name && d.venue_name !== '未设置场地') {
          setWizVenue(d.venue_name);
        }
      })
      .catch(() => setSetupCompleted((value) => value ?? false));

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
  const [teachers, setTeachers] = useState<TeacherAccountRow[]>([]);
  const [maxTeachers, setMaxTeachers] = useState(1);
  const [newTUser, setNewTUser] = useState('');
  const [newTName, setNewTName] = useState('');
  const [newTPass, setNewTPass] = useState('');

  const [seats, setSeats] = useState<SeatRegistryRow[]>([]);
  const [onlineAgentsCount, setOnlineAgentsCount] = useState(0);
  const [labClaimMode, setLabClaimMode] = useState(false);
  const [batchIpPrefix, setBatchIpPrefix] = useState('192.168.10.');
  const [batchIpStart, setBatchIpStart] = useState('101');
  const [batchIpCount, setBatchIpCount] = useState('45');
  const [editSeatNo, setEditSeatNo] = useState('1');
  const [editSeatIp, setEditSeatIp] = useState('192.168.10.101');
  const [editSeatMac, setEditSeatMac] = useState('');

  const [catalogPacks, setCatalogPacks] = useState<CatalogPackRow[]>([]);
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [restoreKeyHex, setRestoreKeyHex] = useState('');

  const [studentQuery, setStudentQuery] = useState('');
  const [studentList, setStudentList] = useState<StudentSearchRow[]>([]);

  const [metrics, setMetrics] = useState<Record<string, unknown> | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [remoteLogs, setRemoteLogs] = useState<RemoteSupportLogRow[]>([]);
  const [remotePurpose, setRemotePurpose] = useState('经学校同意的试点问题排查');
  const [remoteHours, setRemoteHours] = useState(2);
  const [logSearch, setLogSearch] = useState('');
  const [confirmState, setConfirmState] = useState<Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null>(null);
  const [cloudCfg, setCloudCfg] = useState<CloudConfigSummary | null>(null);
  const [cloudUrlInput, setCloudUrlInput] = useState('');
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(true);
  const [cloudSecretInput, setCloudSecretInput] = useState('');
  const [cloudSaving, setCloudSaving] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [rosterRequiresHmacHint, setRosterRequiresHmacHint] = useState(false);

  const licFileRef = useRef<HTMLInputElement | null>(null);
  const voucherFileRef = useRef<HTMLInputElement | null>(null);
  const packFileRef = useRef<HTMLInputElement | null>(null);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  const flash = useCallback((text: string, tone: 'ok' | 'err' | 'warn' = 'ok') => {
    setBanner({ text, tone });
  }, []);

  const updateSetupState = useCallback((patch: { setupCompleted?: boolean; hasValidLicense?: boolean }) => {
    if (patch.setupCompleted !== undefined) setSetupCompleted(patch.setupCompleted);
    if (patch.hasValidLicense !== undefined) setHasValidLicense(patch.hasValidLicense);
  }, []);

  const resetAdminSessionState = useCallback(() => {
    setWizOtp('');
    setWizNewPass('');
    setWizLicText('');
    setRestoreKeyHex('');
    setCloudSecretInput('');
    setNewTUser('');
    setNewTName('');
    setNewTPass('');
    setConfirmState(null);
    setBanner(null);
    setStudentQuery('');
    setLogSearch('');

    setStatus(null);
    setTeachers([]);
    setMaxTeachers(1);
    setSeats([]);
    setOnlineAgentsCount(0);
    setLabClaimMode(false);
    setCatalogPacks([]);
    setBackups([]);
    setStudentList([]);
    setMetrics(null);
    setAuditLogs([]);
    setRemoteLogs([]);
    setCloudCfg(null);
    setCloudUrlInput('');
    setRosterRequiresHmacHint(false);

    if (demoAdminCreds) {
      setUsername(demoAdminCreds.username);
      setPassword(demoAdminCreds.password);
    } else {
      setPassword('');
    }
  }, [demoAdminCreds]);

  const handleAuthExpired = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && (err.status === 401 || (err.status === 403 && err.code === 'E107'))) {
      setAuthToken('admin', null);
      setAuthed(false);
      resetAdminSessionState();
      setLoginErr('登录状态已失效或密钥已更新，请重新登录管理员账号。');
      return true;
    }
    return false;
  }, [resetAdminSessionState]);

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
      if (ccResp.has_device_secret) {
        setRosterRequiresHmacHint(false);
      } else {
        const serverReqHmac =
          ccResp.cloud_policy?.roster_requires_hmac ?? ccResp.roster_requires_hmac;
        if (typeof serverReqHmac === 'boolean') {
          setRosterRequiresHmacHint(serverReqHmac);
        }
      }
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
      const r = await apiRequest<{ token: string; setup_completed: boolean; has_valid_license?: boolean }>('/api/v1/auth/login', {
        method: 'POST',
        body: { username, password, role: 'admin' },
      });
      setAuthToken('admin', r.token);
      setPassword('');
      setAuthed(true);
      setSetupCompleted(Boolean(r.setup_completed));
      setHasValidLicense(Boolean(r.has_valid_license));
      if (!r.setup_completed) {
        setWizardInitialStep(1);
        setWizardMode(true);
      } else if (!r.has_valid_license) {
        setWizardInitialStep(3);
        setWizardMode(true);
      } else {
        setWizardInitialStep(undefined);
        setWizardMode(false);
      }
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
      if (handleAuthExpired(err)) return;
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
      if (handleAuthExpired(err)) return;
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
      if (handleAuthExpired(err)) return;
      const e = err as ApiError;
      await refreshAll().catch(() => {});
      flash(`${e.message}${e.data?.detail ? `（${e.data.detail}）` : ''}`, 'err');
    }
  };


  if (wizardMode && setupCompleted === null) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-slate-600" role="status">正在读取机房设置…</div>;
  }
  if (wizardMode && (!setupCompleted || authed)) {
    return (
      <Suspense fallback={<div className="flex min-h-[40vh] items-center justify-center text-sm text-slate-600" role="status">正在加载初始化向导…</div>}>
        <AdminSetupWizard
          onGoHome={onGoHome}
          onGoTeacher={onGoTeacher}
          demoMode={demoMode}
          discoveredSerial={discoveredSerial}
          lanIps={lanIps}
          setupCompleted={Boolean(setupCompleted)}
          hasValidLicense={hasValidLicense}
          authed={authed}
          initialStep={wizardInitialStep}
          localFirstRunOtp={localFirstRunOtp}
          wizOtp={wizOtp}
          setWizOtp={setWizOtp}
          wizNewPass={wizNewPass}
          setWizNewPass={setWizNewPass}
          wizSchool={wizSchool}
          setWizSchool={setWizSchool}
          wizVenue={wizVenue}
          setWizVenue={setWizVenue}
          wizNet={wizNet}
          setWizNet={setWizNet}
          wizLicText={wizLicText}
          setWizLicText={setWizLicText}
          banner={banner}
          flash={flash}
          setWizardMode={setWizardMode}
          setAuthed={setAuthed}
          onSetupStateChange={updateSetupState}
          onAuthExpired={handleAuthExpired}
        />
      </Suspense>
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
        formHint={
          wizardMode && !hasValidLicense
            ? '请使用现有管理员账号登录，继续办理授权'
            : demoAdminCreds
              ? '在线体验示例：已自动填入演示管理员账号与密码，可直接点击登录'
              : '请输入学校管理员账号与密码'
        }
        usernameLabel="账号"
        usernamePlaceholder="请输入管理员账号"
        username={username}
        onUsernameChange={setUsername}
        password={password}
        onPasswordChange={setPassword}
        submitLabel="登录学校管理端"
        errorMsg={loginErr}
        onSubmit={(e) => void handleLogin(e)}
        demoUser={demoAdminCreds?.username}
        demoPass={demoAdminCreds?.password}
        onFillDemo={
          demoAdminCreds
            ? () => {
                setUsername(demoAdminCreds.username);
                setPassword(demoAdminCreds.password);
                setLoginErr(null);
              }
            : undefined
        }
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


  return (
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel="学校管理端"
        subtitle={status ? `序列号 ${status.server_serial} · v${status.server_version}` : ''}
        showLanguageSwitcher={false}
        onGoHome={onGoHome}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setAuthToken('admin', null);
              setAuthed(false);
              resetAdminSessionState();
              setLoginErr(null);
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


          <Suspense fallback={<div className="py-12 text-center text-sm text-[#64748B]">正在加载管理模块…</div>}>
            {tab === 'license' && status && (
              <AdminLicenseCloudTab
                status={status}
                demoMode={demoMode}
                cloudCfg={cloudCfg}
                cloudUrlInput={cloudUrlInput}
                setCloudUrlInput={setCloudUrlInput}
                cloudSyncEnabled={cloudSyncEnabled}
                setCloudSyncEnabled={setCloudSyncEnabled}
                cloudSecretInput={cloudSecretInput}
                setCloudSecretInput={setCloudSecretInput}
                cloudSaving={cloudSaving}
                setCloudSaving={setCloudSaving}
                cloudSyncing={cloudSyncing}
                setCloudSyncing={setCloudSyncing}
                rosterRequiresHmacHint={rosterRequiresHmacHint}
                setRosterRequiresHmacHint={setRosterRequiresHmacHint}
                licFileRef={licFileRef}
                voucherFileRef={voucherFileRef}
                packFileRef={packFileRef}
                setWizSchool={setWizSchool}
                setWizVenue={setWizVenue}
                setWizardMode={setWizardMode}
                refreshAll={refreshAll}
                handleAuthExpired={handleAuthExpired}
                handleImportLicense={handleImportLicense}
                handleImportVoucher={handleImportVoucher}
                handleImportPackOrUpdate={handleImportPackOrUpdate}
                handleToggleRemoteSupport={handleToggleRemoteSupport}
                flash={flash}
              />
            )}

            {(tab === 'teachers' || tab === 'seats') && (
              <AdminTeachersSeatsTab
                tab={tab}
                status={status}
                teachers={teachers}
                maxTeachers={maxTeachers}
                newTUser={newTUser}
                setNewTUser={setNewTUser}
                newTName={newTName}
                setNewTName={setNewTName}
                newTPass={newTPass}
                setNewTPass={setNewTPass}
                seats={seats}
                onlineAgentsCount={onlineAgentsCount}
                labClaimMode={labClaimMode}
                setLabClaimMode={setLabClaimMode}
                batchIpPrefix={batchIpPrefix}
                setBatchIpPrefix={setBatchIpPrefix}
                batchIpStart={batchIpStart}
                setBatchIpStart={setBatchIpStart}
                batchIpCount={batchIpCount}
                setBatchIpCount={setBatchIpCount}
                editSeatNo={editSeatNo}
                setEditSeatNo={setEditSeatNo}
                editSeatIp={editSeatIp}
                setEditSeatIp={setEditSeatIp}
                editSeatMac={editSeatMac}
                setEditSeatMac={setEditSeatMac}
                setConfirmState={setConfirmState}
                refreshAll={refreshAll}
                handleAuthExpired={handleAuthExpired}
                flash={flash}
              />
            )}

            {(tab === 'packs' || tab === 'backup' || tab === 'data' || tab === 'logs') && (
              <AdminOpsTabs
                tab={tab}
                runtimeMode={status?.runtime_mode ?? (demoMode ? 'demo' : 'production')}
                status={status}
                catalogPacks={catalogPacks}
                packFileRef={packFileRef}
                backups={backups}
                restoreKeyHex={restoreKeyHex}
                setRestoreKeyHex={setRestoreKeyHex}
                restoreFileRef={restoreFileRef}
                studentQuery={studentQuery}
                setStudentQuery={setStudentQuery}
                studentList={studentList}
                setStudentList={setStudentList}
                metrics={metrics}
                auditLogs={auditLogs}
                remoteLogs={remoteLogs}
                remotePurpose={remotePurpose}
                setRemotePurpose={setRemotePurpose}
                remoteHours={remoteHours}
                setRemoteHours={setRemoteHours}
                logSearch={logSearch}
                setLogSearch={setLogSearch}
                setConfirmState={setConfirmState}
                refreshAll={refreshAll}
                handleAuthExpired={handleAuthExpired}
                handleImportPackOrUpdate={handleImportPackOrUpdate}
                handleToggleRemoteSupport={handleToggleRemoteSupport}
                setAuthed={setAuthed}
                setStatus={setStatus}
                setLoginErr={setLoginErr}
                flash={flash}
              />
            )}
          </Suspense>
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
