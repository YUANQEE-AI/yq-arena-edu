import React, { startTransition, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  CheckCircle2,
  Coins,
  Copy,
  Database,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Monitor,
  Package,
  Radio,
  ShieldCheck,
  Smartphone,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AppTopBar } from '../components/AppChrome';
import { ConfirmDialog, ToastBanner, type ConfirmDialogProps } from '../components/ConfirmModal';
import { DesktopOnlyGate } from '../components/DesktopOnlyGate';
import { checkCurrentDesktopAccess, type DesktopGuardReason } from '../utils/device-guard';
import {
  getActiveTenantId,
  getHqRefreshToken,
  getHqStoredUser,
  getHqToken,
  HqApiError,
  hqRequest,
  setActiveTenantId,
  setHqSession,
  updateHqStoredUser,
  type HqStoredUser,
} from './hq-api';
const HqTabsPrimary = React.lazy(() =>
  import('./HqTabsPrimary').then((m) => ({ default: m.HqTabsPrimary })),
);
const HqTabsSecondary = React.lazy(() =>
  import('./HqTabsSecondary').then((m) => ({ default: m.HqTabsSecondary })),
);
const HqCloudControlVaultTab = React.lazy(() =>
  import('./HqCloudControlVaultTab').then((m) => ({ default: m.HqCloudControlVaultTab })),
);
const HqMonitorDashboardTab = React.lazy(() =>
  import('./HqMonitorDashboardTab').then((m) => ({ default: m.HqMonitorDashboardTab })),
);
const HqAnalyticsTab = React.lazy(() =>
  import('./HqAnalyticsTab').then((m) => ({ default: m.HqAnalyticsTab })),
);
const HqBillingTab = React.lazy(() =>
  import('./HqBillingTab').then((m) => ({ default: m.HqBillingTab })),
);
const HqTenantsTab = React.lazy(() =>
  import('./HqTenantsTab').then((m) => ({ default: m.HqTenantsTab })),
);
import type {
  HqAuditLog,
  HqControlOverviewResp,
  HqCoursePack,
  HqCurrentWorkspaceResp,
  HqLedgerEntry,
  HqLicense,
  HqLicenseApplication,
  HqOrganization,
  HqOverviewResp,
  HqRenewalDueItem,
  HqRenewalsDueResp,
  HqSchoolTeacher,
  HqTab,
  HqVaultStatusResp,
  HqVoucher,
} from './hq-types';

import { HqLoginView } from './HqLoginView';
import type {
  HqDeviceSecretModalState,
  HqGrantPackModalState,
  HqLicModalState,
  HqMfaModalState,
  HqNewPackModalState,
  HqOrgModalState,
  HqPasswordModalState,
  HqTeacherModalState,
  HqVoucherModalState,
} from './HqModals';
const HqModals = React.lazy(() =>
  import('./HqModals').then((m) => ({ default: m.HqModals })),
);

const HQ_TAB_TITLES: Record<HqTab, string> = {
  overview: '总览仪表盘',
  orgs: '学校与单位',
  licenses: '授权管理',
  vouchers: '点卡与台账',
  teachers: '教师账号',
  packs: '课程包目录',
  control: '云端管控',
  vault: '安全保险箱',
  monitor: '监控大屏',
  analytics: '数据分析',
  billing: '财务与渠道',
  tenants: '多租户管理',
  logs: '审计日志',
};

export const HqAdminApp: React.FC = () => {
  const [desktopBlockReason, setDesktopBlockReason] = useState<DesktopGuardReason>(() =>
    checkCurrentDesktopAccess(),
  );
  useEffect(() => {
    const onResize = () => setDesktopBlockReason(checkCurrentDesktopAccess());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const [authed, setAuthed] = useState(Boolean(getHqToken()));
  const [adminUser, setAdminUser] = useState<HqStoredUser>(
    () => getHqStoredUser() ?? { username: 'admin', display_name: '总部超级管理员', role: 'super_admin', role_label: '超级管理员' },
  );
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(
    () => Boolean(getHqStoredUser()?.must_change_password),
  );
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [mfaChallenge, setMfaChallenge] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Forced initial password change gate state (P0-1)
  const [forcedOldPwd, setForcedOldPwd] = useState('');
  const [forcedNewPwd, setForcedNewPwd] = useState('');
  const [forcedConfirmPwd, setForcedConfirmPwd] = useState('');
  const [forcedShowPass, setForcedShowPass] = useState(false);
  const [forcedPwdErr, setForcedPwdErr] = useState<string | null>(null);
  const [forcedPwdBusy, setForcedPwdBusy] = useState(false);

  const [initialMonitorFullscreen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('fullscreen') === '1';
  });
  const [tab, setTab] = useState<HqTab>(() => {
    if (typeof window !== 'undefined') {
      const qTab = new URLSearchParams(window.location.search).get('tab');
      if (qTab === 'monitor') return 'monitor';
      if (qTab === 'analytics') return 'analytics';
      if (qTab === 'billing') return 'billing';
      if (qTab === 'tenants') return 'tenants';
    }
    return 'overview';
  });
  const tenantSwitcherId = useId();
  const [workspace, setWorkspace] = useState<HqCurrentWorkspaceResp | null>(null);
  const [activeTenantId, setActiveTenantIdState] = useState<string>(
    () => getActiveTenantId() || getHqStoredUser()?.tenant_id || 'tenant_platform',
  );
  useEffect(() => {
    const brandTitle = workspace?.active_tenant?.brand_name || adminUser.tenant?.brand_name || 'YQ Arena 总管理端';
    document.title = authed
      ? `${HQ_TAB_TITLES[tab]} · ${brandTitle}`
      : '管理员登录 · YQ Arena 总管理端';
  }, [authed, tab, workspace, adminUser.tenant?.brand_name]);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'warn' | 'info' } | null>(null);
  const [confirmState, setConfirmState] = useState<Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null>(null);

  // Core data states
  const [overview, setOverview] = useState<HqOverviewResp | null>(null);
  const [orgs, setOrgs] = useState<HqOrganization[]>([]);
  const [licenses, setLicenses] = useState<HqLicense[]>([]);
  const [licenseApplications, setLicenseApplications] = useState<HqLicenseApplication[]>([]);
  const [renewalsDue, setRenewalsDue] = useState<HqRenewalsDueResp | null>(null);
  const [pendingRenewalTarget, setPendingRenewalTarget] = useState<HqRenewalDueItem | null>(null);
  const [vouchers, setVouchers] = useState<HqVoucher[]>([]);
  const [ledger, setLedger] = useState<HqLedgerEntry[]>([]);
  const [teachers, setTeachers] = useState<HqSchoolTeacher[]>([]);
  const [packs, setPacks] = useState<HqCoursePack[]>([]);
  const [auditLogs, setAuditLogs] = useState<HqAuditLog[]>([]);
  const [controlData, setControlData] = useState<HqControlOverviewResp | null>(null);
  const [vaultData, setVaultData] = useState<HqVaultStatusResp | null>(null);
  const [pubKeyPem, setPubKeyPem] = useState<string>('');
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [mfaModal, setMfaModal] = useState<HqMfaModalState | null>(null);
  const [deviceSecretModal, setDeviceSecretModal] = useState<HqDeviceSecretModalState | null>(null);
  const [passwordModal, setPasswordModal] = useState<HqPasswordModalState | null>(null);

  // Filters
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState('all');
  const [licTypeFilter, setLicTypeFilter] = useState('all');
  const [licOrgFilter, setLicOrgFilter] = useState('all');
  const [showLicHistory, setShowLicHistory] = useState(false);
  const [teacherOrgFilter, setTeacherOrgFilter] = useState('all');
  const [logSearch, setLogSearch] = useState('');
  const [logOrgFilter, setLogOrgFilter] = useState('all');

  // Modals
  const [orgModal, setOrgModal] = useState<HqOrgModalState | null>(null);

  const [licModal, setLicModal] = useState<HqLicModalState | null>(null);

  const [voucherModal, setVoucherModal] = useState<HqVoucherModalState | null>(null);

  const [teacherModal, setTeacherModal] = useState<HqTeacherModalState | null>(null);

  const [grantPackModal, setGrantPackModal] = useState<HqGrantPackModalState | null>(null);

  const [newPackModal, setNewPackModal] = useState<HqNewPackModalState | null>(null);

  const postApproveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (postApproveTimerRef.current !== null) {
        window.clearTimeout(postApproveTimerRef.current);
        postApproveTimerRef.current = null;
      }
    };
  }, []);

  const notify = useCallback((text: string, tone: 'ok' | 'warn' | 'info' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3600);
  }, []);

  const clearSensitivePasswordState = useCallback(() => {
    setLoginPass('');
    setLoginTotp('');
    setShowPass(false);
    setMfaChallenge(false);
    setForcedOldPwd('');
    setForcedNewPwd('');
    setForcedConfirmPwd('');
    setForcedShowPass(false);
    setForcedPwdErr(null);
  }, []);

  const resetSessionUiState = useCallback(() => {
    if (postApproveTimerRef.current !== null) {
      window.clearTimeout(postApproveTimerRef.current);
      postApproveTimerRef.current = null;
    }
    clearSensitivePasswordState();
    setDeviceSecretModal(null);
    setMfaModal(null);
    setPasswordModal(null);
    setTeacherModal(null);
    setConfirmState(null);
    setOrgModal(null);
    setLicModal(null);
    setVoucherModal(null);
    setGrantPackModal(null);
    setNewPackModal(null);
    setShowKeyModal(false);
    setToast(null);

    setOverview(null);
    setOrgs([]);
    setLicenses([]);
    setLicenseApplications([]);
    setRenewalsDue(null);
    setVouchers([]);
    setLedger([]);
    setTeachers([]);
    setPacks([]);
    setAuditLogs([]);
    setControlData(null);
    setVaultData(null);
    setWorkspace(null);
    setActiveTenantIdState('tenant_platform');
    setPubKeyPem('');
  }, [clearSensitivePasswordState]);

  const handleLogout = useCallback(() => {
    const capturedToken = getHqToken();
    const capturedRefreshToken = getHqRefreshToken();
    setHqSession(null);
    setMustChangePassword(false);
    setAuthed(false);
    resetSessionUiState();
    setLoginErr(null);
    setLoginNotice(null);
    if (capturedToken || capturedRefreshToken) {
      void hqRequest('/auth/logout', {
        method: 'POST',
        auth: false,
        tokenOverride: capturedToken,
        body: { refresh_token: capturedRefreshToken },
      }).catch(() => {
        // Best-effort remote session revocation after local state is already cleared
      });
    }
  }, [resetSessionUiState]);

  const handleAuthErr = useCallback((err: unknown): boolean => {
    if (err instanceof HqApiError && err.staleEpoch) {
      return true;
    }
    if (err instanceof HqApiError && err.code === 'PASSWORD_CHANGE_REQUIRED') {
      setMustChangePassword(true);
      setAdminUser((prev) => {
        const next = { ...prev, must_change_password: true };
        updateHqStoredUser(next);
        return next;
      });
      return true;
    }
    if (err instanceof HqApiError && err.status === 401) {
      setHqSession(null);
      setMustChangePassword(false);
      setAuthed(false);
      resetSessionUiState();
      setLoginNotice(null);
      setLoginErr('登录状态已过期，请重新登录总部管理后台');
      return true;
    }
    return false;
  }, [resetSessionUiState]);

  const handlePasswordChangeCompleted = useCallback(() => {
    setHqSession(null);
    setMustChangePassword(false);
    setAuthed(false);
    resetSessionUiState();
    setLoginErr(null);
    setLoginNotice('管理员密码修改成功！全部旧会话已安全注销，请使用新密码重新登录。');
  }, [resetSessionUiState]);

  const refreshAll = useCallback(async (opts?: { silent?: boolean }) => {
    if (mustChangePassword || !getHqToken()) return;
    const bgOpt = opts?.silent ? { priority: 'low' as const } : {};
    const secondaryOpt = { priority: 'low' as const };
    try {
      const [wsRes, ov, oRes, lRes, appRes, renRes, vRes, tRes, pRes, aRes, cRes, vaultRes, kRes] = await Promise.all([
        hqRequest<HqCurrentWorkspaceResp>('/tenants/current', bgOpt),
        hqRequest<HqOverviewResp>('/dashboard/overview', bgOpt),
        hqRequest<{ organizations: HqOrganization[] }>('/orgs', bgOpt),
        hqRequest<{ licenses: HqLicense[] }>('/licenses?includeHistory=true', bgOpt),
        hqRequest<{ applications: HqLicenseApplication[] }>('/license-applications', bgOpt),
        hqRequest<HqRenewalsDueResp>('/licenses/renewals-due?withinDays=30', secondaryOpt).catch(() => null),
        hqRequest<{ vouchers: HqVoucher[]; ledger: HqLedgerEntry[] }>('/vouchers', secondaryOpt),
        hqRequest<{ teachers: HqSchoolTeacher[] }>('/teachers', secondaryOpt),
        hqRequest<{ packs: HqCoursePack[] }>('/packs', secondaryOpt),
        hqRequest<{ logs: HqAuditLog[] }>('/audit-logs', secondaryOpt),
        hqRequest<HqControlOverviewResp>('/control/overview', bgOpt),
        hqRequest<HqVaultStatusResp>('/vault/status', secondaryOpt).catch(() => null),
        hqRequest<{ public_key_pem: string }>('/public-key', { auth: false, priority: 'low' }),
      ]);
      if (!getHqToken()) return;
      startTransition(() => {
        setWorkspace(wsRes);
        setActiveTenantIdState(wsRes.global_view ? 'all' : wsRes.active_tenant_id);
        if (!wsRes.platform_scope) {
          setTab((cur) => (cur === 'vault' ? 'overview' : cur));
        }
        setOverview(ov);
        setOrgs(oRes.organizations);
        setLicenses(lRes.licenses);
        setLicenseApplications(appRes.applications ?? []);
        setRenewalsDue(renRes);
        setVouchers(vRes.vouchers);
        setLedger(vRes.ledger);
        setTeachers(tRes.teachers);
        setPacks(pRes.packs);
        setAuditLogs(aRes.logs);
        setControlData(cRes);
        setVaultData(vaultRes);
        setPubKeyPem(kRes.public_key_pem);
      });
    } catch (err) {
      if (!handleAuthErr(err) && !opts?.silent) {
        notify(err instanceof Error ? err.message : '加载平台数据失败', 'warn');
      }
    }
  }, [handleAuthErr, mustChangePassword, notify]);

  const handleSwitchTenant = useCallback(async (nextTenantId: string) => {
    if (!workspace?.platform_scope) return;
    const normalized = nextTenantId === 'all' ? 'all' : nextTenantId;
    setActiveTenantId(normalized);
    setActiveTenantIdState(normalized);
    setLicOrgFilter('all');
    setTeacherOrgFilter('all');
    setLogOrgFilter('all');
    await refreshAll();
    if (normalized === 'all') {
      notify('已切换至「全部租户（平台全局视角）」', 'info');
    } else {
      const match = workspace.available_tenants.find((t) => t.tenant_id === normalized);
      notify(`已切换至租户工作空间：${match?.tenant_name ?? normalized}`, 'info');
    }
  }, [workspace, refreshAll, notify]);

  useEffect(() => {
    if (authed && !mustChangePassword) {
      void refreshAll();
    }
  }, [authed, mustChangePassword, refreshAll]);

  useEffect(() => {
    if (!authed || mustChangePassword) return;
    if (tab !== 'overview' && tab !== 'orgs' && tab !== 'control' && tab !== 'licenses') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshAll({ silent: true });
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [authed, mustChangePassword, tab, refreshAll]);

  if (desktopBlockReason) {
    return <DesktopOnlyGate reason={desktopBlockReason} />;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    setLoginNotice(null);
    setLoggingIn(true);
    try {
      const resp = await hqRequest<{
        token: string;
        refresh_token?: string;
        user: HqStoredUser;
      }>('/auth/login', {
        method: 'POST',
        auth: false,
        body: {
          username: loginUser.trim(),
          password: loginPass,
          ...(loginTotp.trim() ? { totp_code: loginTotp.trim() } : {}),
        },
      });
      setHqSession(resp.token, resp.user, resp.refresh_token ?? null);
      setActiveTenantId(null);
      setActiveTenantIdState(resp.user.tenant_id || 'tenant_platform');
      setAdminUser(resp.user);
      const mustChange = Boolean(resp.user?.must_change_password);
      setMustChangePassword(mustChange);
      setLoginPass('');
      setShowPass(false);
      if (mustChange) {
        setForcedOldPwd('');
        setForcedNewPwd('');
        setForcedConfirmPwd('');
        setForcedPwdErr(null);
      }
      setMfaChallenge(false);
      setLoginTotp('');
      setAuthed(true);
    } catch (err) {
      if (err instanceof HqApiError && err.code === 'MFA_REQUIRED') {
        setMfaChallenge(true);
      }
      setLoginErr(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleForcedPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (forcedPwdBusy) return;
    setForcedPwdErr(null);
    if (!forcedOldPwd) {
      setForcedPwdErr('请输入当前初始密码');
      return;
    }
    if (forcedNewPwd.length < 12) {
      setForcedPwdErr('生产环境初始改密要求新密码至少 12 位字符');
      return;
    }
    if (forcedNewPwd === forcedOldPwd) {
      setForcedPwdErr('新密码不能与初始密码相同');
      return;
    }
    if (forcedNewPwd !== forcedConfirmPwd) {
      setForcedPwdErr('两次输入的新密码不一致');
      return;
    }
    setForcedPwdBusy(true);
    try {
      await hqRequest('/auth/change-password', {
        method: 'POST',
        body: {
          old_password: forcedOldPwd,
          new_password: forcedNewPwd,
        },
      });
      handlePasswordChangeCompleted();
    } catch (err) {
      const isWrongPassword =
        err instanceof HqApiError &&
        (err.code === 'INVALID_CURRENT_PASSWORD' || err.status === 400);
      if (isWrongPassword || !handleAuthErr(err)) {
        setForcedPwdErr(err instanceof Error ? err.message : '修改密码失败，请检查输入后重试');
      }
    } finally {
      setForcedPwdBusy(false);
    }
  };

  const handleRotateDeviceSecret = (target: { org_id: string; school_name: string; server_serial: string }) => {
    setConfirmState({
      title: `轮换「${target.school_name}」的设备防伪密钥？`,
      description: `序列号 ${target.server_serial}。轮换后将立即生成新的 HMAC 设备密钥并使旧密钥失效，请将新密钥复制并粘贴到该校管理后台「授权与云端配置」中。`,
      confirmLabel: '确认轮换密钥',
      tone: 'primary',
      onConfirm: async () => {
        try {
          const res = await hqRequest<{
            org_id?: string;
            server_serial?: string;
            device_secret?: string;
          }>(`/orgs/${target.org_id}/rotate-device-secret`, { method: 'POST' });
          setConfirmState(null);
          await refreshAll();
          if (res.device_secret) {
            setDeviceSecretModal({
              school_name: target.school_name,
              server_serial: res.server_serial || target.server_serial,
              device_secret: res.device_secret,
              title: '已轮换设备防伪密钥（仅展示一次）',
            });
          } else {
            notify(`已轮换「${target.school_name}」的设备防伪密钥`);
          }
        } catch (err) {
          setConfirmState(null);
          if (!handleAuthErr(err)) {
            notify(err instanceof Error ? err.message : '轮换设备密钥失败', 'warn');
          }
        }
      },
    });
  };

  if (!authed) {
    return (
      <HqLoginView
        loginUser={loginUser}
        setLoginUser={setLoginUser}
        loginPass={loginPass}
        setLoginPass={setLoginPass}
        loginTotp={loginTotp}
        setLoginTotp={setLoginTotp}
        mfaChallenge={mfaChallenge}
        showPass={showPass}
        setShowPass={setShowPass}
        loginErr={loginErr}
        loginNotice={loginNotice}
        loggingIn={loggingIn}
        onSubmit={(e) => void handleLogin(e)}
      />
    );
  }

  if (mustChangePassword) {
    const lenOk = forcedNewPwd.length >= 12;
    const diffOk = Boolean(forcedNewPwd) && forcedNewPwd !== forcedOldPwd;
    const matchOk = Boolean(forcedNewPwd) && forcedNewPwd === forcedConfirmPwd;
    const canSubmitForced = Boolean(forcedOldPwd) && lenOk && diffOk && matchOk && !forcedPwdBusy;

    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel="总管理端 · 安全初始化"
          subtitle={adminUser.display_name || adminUser.username}
          connected
          connectedLabel="服务在线"
          showLanguageSwitcher={false}
          rightSlot={
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569] ring-1 ring-[#E2E8F0] transition hover:bg-[#FFF3EC] hover:text-[#EA5B18] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </button>
          }
        />

        <div className="flex flex-1 items-center justify-center px-4 py-8">
          <div className="w-full max-w-lg rounded-[28px] border border-[#E2E8F0] bg-white p-7 shadow-xl sm:p-9">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#FFF3EC] text-[#EA5B18] ring-1 ring-[#F4C4AC]">
                <Lock className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-xl font-black text-[#0F172A]">首次登录强制修改管理员密码</h1>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  账号 <span className="font-mono font-bold text-[#0F172A]">{adminUser.username}</span> 正在使用首次引导密码，请立即设置高强度新密码后方可进入总部控制台。
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleForcedPasswordSubmit(e)} className="mt-6 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155]">当前初始密码 *</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    type={forcedShowPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={forcedOldPwd}
                    onChange={(e) => {
                      setForcedOldPwd(e.target.value);
                      setForcedPwdErr(null);
                    }}
                    placeholder="请输入当前初始密码"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-10 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setForcedShowPass((v) => !v)}
                    aria-label={forcedShowPass ? '隐藏密码' : '显示密码'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#EFF3F8] hover:text-[#475569] cursor-pointer"
                  >
                    {forcedShowPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155]">新管理员密码（至少 12 位）*</label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    type={forcedShowPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={forcedNewPwd}
                    onChange={(e) => {
                      setForcedNewPwd(e.target.value);
                      setForcedPwdErr(null);
                    }}
                    placeholder="请输入至少 12 位高强度新密码"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-3.5 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#334155]">确认新密码 *</label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    type={forcedShowPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={forcedConfirmPwd}
                    onChange={(e) => {
                      setForcedConfirmPwd(e.target.value);
                      setForcedPwdErr(null);
                    }}
                    placeholder="请再次输入新密码"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-3.5 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                    required
                  />
                </div>
              </div>

              <div className="grid gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs sm:grid-cols-3">
                <div className={`flex items-center gap-1.5 font-semibold ${lenOk ? 'text-[#1D5C3B]' : 'text-[#64748B]'}`}>
                  <CheckCircle2 className={`h-3.5 w-3.5 ${lenOk ? 'text-[#16A34A]' : 'text-[#CBD5E1]'}`} />
                  长度 ≥ 12 位
                </div>
                <div className={`flex items-center gap-1.5 font-semibold ${diffOk ? 'text-[#1D5C3B]' : 'text-[#64748B]'}`}>
                  <CheckCircle2 className={`h-3.5 w-3.5 ${diffOk ? 'text-[#16A34A]' : 'text-[#CBD5E1]'}`} />
                  不同于初始密码
                </div>
                <div className={`flex items-center gap-1.5 font-semibold ${matchOk ? 'text-[#1D5C3B]' : 'text-[#64748B]'}`}>
                  <CheckCircle2 className={`h-3.5 w-3.5 ${matchOk ? 'text-[#16A34A]' : 'text-[#CBD5E1]'}`} />
                  两次输入一致
                </div>
              </div>

              {forcedPwdErr && (
                <div role="alert" className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-xs font-bold text-[#B91C1C]">
                  {forcedPwdErr}
                </div>
              )}

              <button
                type="submit"
                disabled={!canSubmitForced}
                className="yq-btn-primary h-11 w-full text-sm font-bold disabled:opacity-50 cursor-pointer"
              >
                {forcedPwdBusy ? '正在保存新密码…' : '确认修改密码并重新登录'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const isPlatformScope = Boolean(workspace?.platform_scope ?? adminUser.platform_scope);
  const activeTenant = workspace?.active_tenant;
  const brandRoleLabel = workspace?.global_view
    ? '平台全局视角 · 全部租户'
    : (activeTenant?.brand_name || adminUser.tenant?.brand_name || '总管理端');
  const brandPrimaryColor = (!workspace?.global_view && activeTenant?.brand_primary_color)
    ? activeTenant.brand_primary_color
    : '#0E3386';

  const pendingAppCount = licenseApplications.filter((a) => a.status === 'pending').length;
  const navItems: Array<{ id: HqTab; label: string; Icon: React.ElementType; badge?: number }> = [
    { id: 'overview', label: '授权总览', Icon: LayoutDashboard },
    { id: 'monitor', label: '监控大屏', Icon: Monitor },
    { id: 'analytics', label: '统计报表', Icon: BarChart3 },
    { id: 'orgs', label: '单位管理', Icon: Building2, badge: orgs.length || undefined },
    { id: 'licenses', label: '授权管理', Icon: KeyRound, badge: pendingAppCount || undefined },
    { id: 'billing', label: '财务与渠道', Icon: Wallet },
    {
      id: 'tenants',
      label: isPlatformScope ? '多租户管理' : '工作空间',
      Icon: Layers,
      badge: isPlatformScope && workspace ? workspace.available_tenants.length : undefined,
    },
    { id: 'control', label: '远程控制', Icon: Radio, badge: controlData?.stats.pending_commands || undefined },
    { id: 'vouchers', label: '点卡计次', Icon: Coins },
    { id: 'teachers', label: '教师账号', Icon: Users },
    { id: 'packs', label: '课程包管理', Icon: Package },
    ...(isPlatformScope ? [{ id: 'vault' as HqTab, label: '存储与缓存', Icon: Database }] : []),
    { id: 'logs', label: '审计日志', Icon: Activity },
  ];

  const todayStr = new Date().toISOString().slice(0, 10);
  const nextYearStr = new Date(Date.now() + 365 * 86400 * 1000).toISOString().slice(0, 10);

  return (
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel={brandRoleLabel}
        subtitle={
          adminUser.role_label && !adminUser.display_name.includes(adminUser.role_label)
            ? `${adminUser.display_name} · ${adminUser.role_label}`
            : adminUser.display_name
        }
        connected={Boolean(overview)}
        connectedLabel="服务在线"
        showLanguageSwitcher={false}
        disconnectedLabel="连接中"
        rightSlot={
          <div className="flex items-center gap-2">
            {isPlatformScope && workspace ? (
              <div className="flex items-center gap-1.5 rounded-lg bg-[#EAEFFA] px-2 py-0.5 ring-1 ring-[#C5D6F5]">
                <Layers className="h-3.5 w-3.5 shrink-0 text-[#0E3386]" aria-hidden="true" />
                <label htmlFor={tenantSwitcherId} className="sr-only">
                  切换多租户工作空间视角
                </label>
                <select
                  id={tenantSwitcherId}
                  name="active_tenant_id"
                  value={activeTenantId}
                  onChange={(e) => void handleSwitchTenant(e.target.value)}
                  className="max-w-[210px] bg-transparent py-0.5 pr-1 text-xs font-bold text-[#0E3386] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0E3386] cursor-pointer"
                >
                  <option value="all">全部租户（平台全局视角）</option>
                  {workspace.available_tenants.map((t) => (
                    <option key={t.tenant_id} value={t.tenant_id}>
                      {t.tenant_name} ({t.tenant_code}){t.status !== 'active' ? ' [已暂停]' : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : activeTenant ? (
              <div
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F8FAFC] px-2.5 py-1 text-xs font-bold text-[#0F172A] ring-1 ring-[#E2E8F0]"
                title={`当前租户工作空间：${activeTenant.tenant_name} (${activeTenant.tenant_code})`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: brandPrimaryColor }}
                  aria-hidden="true"
                />
                <Layers className="h-3.5 w-3.5 shrink-0 text-[#475569]" aria-hidden="true" />
                <span className="max-w-[160px] truncate">{activeTenant.tenant_name}</span>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => setTab('monitor')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold ring-1 transition cursor-pointer ${
                tab === 'monitor'
                  ? 'bg-[#0E3386] text-white ring-[#0E3386]'
                  : 'bg-[#E9F5EE] text-[#1D5C3B] ring-[#B6DFC7] hover:bg-[#d8efe1]'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              监控大屏
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const me = await hqRequest<{ user: HqStoredUser }>('/auth/me');
                  setAdminUser(me.user);
                  updateHqStoredUser(me.user);
                  if (me.user.must_change_password) {
                    setMustChangePassword(true);
                    return;
                  }
                  setMfaModal({
                    mfaEnabled: Boolean(me.user.mfa_enabled),
                    code: '',
                    password: '',
                    busy: false,
                  });
                } catch (err) {
                  if (!handleAuthErr(err)) {
                    notify(err instanceof Error ? err.message : '加载安全状态失败', 'warn');
                  }
                }
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold ring-1 transition cursor-pointer ${
                adminUser.mfa_enabled
                  ? 'bg-[#E9F5EE] text-[#1D5C3B] ring-[#B6DFC7] hover:bg-[#d8efe1]'
                  : 'bg-[#FEF6E7] text-[#9A5B13] ring-[#F4D9A6] hover:bg-[#fdecc9]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              {adminUser.mfa_enabled ? 'MFA 已保护' : '双因素认证'}
            </button>
            <button
              type="button"
              onClick={() =>
                setPasswordModal({
                  oldPassword: '',
                  newPassword: '',
                  confirmPassword: '',
                  busy: false,
                  error: null,
                })
              }
              className="inline-flex items-center gap-1 rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-bold text-[#334155] ring-1 ring-[#E2E8F0] transition hover:bg-[#EAEFFA] hover:text-[#0E3386] cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              修改密码
            </button>
            <button
              type="button"
              onClick={() => setShowKeyModal(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#EAEFFA] px-2.5 py-1 text-xs font-bold text-[#0E3386] ring-1 ring-[#C5D6F5] transition hover:bg-[#dce7fa] cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              验签公钥
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569] ring-1 ring-[#E2E8F0] transition hover:bg-[#FFF3EC] hover:text-[#EA5B18] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出
            </button>
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左侧竖排导航（继承原管理员界面布局与风格） */}
        <aside className="flex w-[196px] shrink-0 flex-col gap-1 border-r border-[#E2E8F0]/70 bg-white/60 p-3 backdrop-blur-xl">
          {navItems.map(({ id, label, Icon, badge }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(id)}
                className={`yq-nav-item flex items-center justify-between rounded-xl px-3.5 py-2.5 text-[14.5px] font-bold cursor-pointer ${
                  active ? 'yq-nav-item-active' : 'text-[#475569] hover:bg-white/80 hover:text-[#0F172A]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {label}
                </span>
                {badge ? (
                  <span className="rounded-full bg-[#EFF3F8] px-2 py-0.5 font-mono text-[11px] font-bold text-[#475569]">
                    {badge}
                  </span>
                ) : null}
              </button>
            );
          })}

          <div className="mt-auto pt-2">
            <div className="rounded-xl border border-[#E2E8F0] bg-white/80 px-3 py-2.5 text-[11px] text-[#64748B]">
              <div className="truncate font-bold text-[#334155]" title={activeTenant?.brand_name || 'YQ Arena v3.0'}>
                {activeTenant?.brand_name || 'YQ Arena v3.0'}
              </div>
              <div className="mt-0.5 truncate">
                {activeTenant?.brand_subtitle || '珠海元企科技有限公司'}
              </div>
              {workspace?.isolation && (
                <div className="mt-1.5 flex items-center gap-1 border-t border-[#E2E8F0] pt-1.5 font-mono text-[10px] font-bold text-[#1D5C3B]">
                  <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    {workspace.isolation.postgresql_rls_active
                      ? `PG RLS ${workspace.isolation.rls_protected_tables} 表强隔离`
                      : '多租户隔离已开启'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto px-6 py-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1440px]">
            <Suspense fallback={<div className="py-12 text-center text-sm text-[#64748B]">正在载入控制台模块…</div>}>
            {(tab === 'overview' || tab === 'orgs' || tab === 'licenses') && (
            <HqTabsPrimary
              tab={tab}
              overview={overview}
              orgs={orgs}
              licenses={licenses}
              licenseApplications={licenseApplications}
              renewalsDue={renewalsDue}
              isPlatformScope={isPlatformScope}
              availableTenants={workspace?.available_tenants ?? []}
              onAssignOrgToTenant={(org, targetTenantId) => {
                const target = workspace?.available_tenants.find((t) => t.tenant_id === targetTenantId);
                setConfirmState({
                  title: `将「${org.school_name}」划转至「${target?.tenant_name ?? targetTenantId}」？`,
                  description: '划转后，该校关联的授权、教师账号、点卡余额与云控记录将原子迁移至目标租户并计入其配额。',
                  confirmLabel: '确认划转归属',
                  tone: 'primary',
                  onConfirm: async () => {
                    try {
                      const res = await hqRequest<{ message?: string }>(
                        `/tenants/${targetTenantId}/assign-org/${org.org_id}`,
                        { method: 'POST' },
                      );
                      setConfirmState(null);
                      await refreshAll();
                      notify(res.message || `已将「${org.school_name}」划转至目标租户`);
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '划转学校失败', 'warn');
                      }
                    }
                  },
                });
              }}
              onAssignAppToTenant={(app, targetTenantId) => {
                const target = workspace?.available_tenants.find((t) => t.tenant_id === targetTenantId);
                setConfirmState({
                  title: `将申请单 ${app.application_id} 改派给「${target?.tenant_name ?? targetTenantId}」审批？`,
                  description: `学校：${app.school_name}（序列号 ${app.server_serial}）。改派后将由目标租户管理员负责审核签发。`,
                  confirmLabel: '确认转派',
                  tone: 'primary',
                  onConfirm: async () => {
                    try {
                      const res = await hqRequest<{ message?: string }>(
                        `/tenants/${targetTenantId}/assign-application/${app.application_id}`,
                        { method: 'POST' },
                      );
                      setConfirmState(null);
                      await refreshAll();
                      notify(res.message || `已将申请单 ${app.application_id} 转派给目标租户`);
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '转派申请失败', 'warn');
                      }
                    }
                  },
                });
              }}
              onCreateRenewalOrder={(item) => {
                setPendingRenewalTarget(item);
                setTab('billing');
              }}
              orgSearch={orgSearch}
              setOrgSearch={setOrgSearch}
              orgStatusFilter={orgStatusFilter}
              setOrgStatusFilter={setOrgStatusFilter}
              licTypeFilter={licTypeFilter}
              setLicTypeFilter={setLicTypeFilter}
              licOrgFilter={licOrgFilter}
              setLicOrgFilter={setLicOrgFilter}
              showLicHistory={showLicHistory}
              setShowLicHistory={setShowLicHistory}
              onRefresh={() => void refreshAll()}
              onSwitchTab={setTab}
              onOpenNewOrg={() =>
                setOrgModal({
                  mode: 'create',
                  school_name: '',
                  org_type: 'primary_school',
                  region: '广东省珠海市香洲区',
                  venue_name: '信息科技教室 1',
                  server_serial: '',
                  contact_name: '',
                  contact_phone: '',
                  notes: '',
                })
              }
              onEditOrg={(org) =>
                setOrgModal({
                  mode: 'edit',
                  orgId: org.org_id,
                  school_name: org.school_name,
                  org_type: org.org_type,
                  region: org.region,
                  venue_name: org.venue_name,
                  server_serial: org.server_serial,
                  contact_name: org.contact_name || '',
                  contact_phone: org.contact_phone || '',
                  notes: org.notes || '',
                })
              }
              onToggleOrgStatus={(org) => {
                const next = org.status === 'suspended' ? 'active' : 'suspended';
                setConfirmState({
                  title: next === 'suspended' ? `暂停「${org.school_name}」授权服务？` : `恢复「${org.school_name}」服务？`,
                  description:
                    next === 'suspended'
                      ? '暂停后，该学校校端联网同步将收到停服通知，但不会删除任何历史数据。'
                      : '恢复后，该学校校端可立即恢复正常联网校验与授课。',
                  confirmLabel: next === 'suspended' ? '确认暂停' : '确认恢复',
                  tone: next === 'suspended' ? 'danger' : 'primary',
                  onConfirm: async () => {
                    try {
                      await hqRequest(`/orgs/${org.org_id}/status`, { method: 'PATCH', body: { status: next } });
                      setConfirmState(null);
                      await refreshAll();
                      notify(`已${next === 'suspended' ? '暂停' : '恢复'}「${org.school_name}」服务`);
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '操作失败', 'warn');
                      }
                    }
                  },
                });
              }}
              onOpenIssueLicense={(orgId) =>
                setLicModal({
                  mode: 'issue',
                  org_id: orgId ?? orgs[0]?.org_id ?? '',
                  license_type: 'perpetual',
                  student_seats: 45,
                  teacher_accounts: 5,
                  pack_ids: ['base_v2', 'arm_expansion'],
                  service_start_date: todayStr,
                  service_end_date: nextYearStr,
                  expire_at: '',
                  watermark_text: '',
                })
              }
              onOpenRenewLicense={(lic) =>
                setLicModal({
                  mode: 'renew',
                  license_id: lic.license_id,
                  org_id: lic.org_id,
                  license_type: lic.license_type,
                  student_seats: lic.student_seats,
                  teacher_accounts: lic.teacher_accounts,
                  pack_ids: lic.packs.map((p) => p.pack_id),
                  service_start_date: lic.service_start_date,
                  service_end_date: lic.service_end_date,
                  expire_at: lic.expire_at ?? '',
                  watermark_text: lic.watermark_text ?? '',
                })
              }
              onRevokeLicense={(lic) =>
                setConfirmState({
                  title: `吊销「${lic.school_name}」的授权 ${lic.license_id}？`,
                  description: '吊销后，该校节点在线校验时将立即失效，可随时在列表中一键恢复。',
                  confirmLabel: '确认吊销',
                  tone: 'danger',
                  onConfirm: async () => {
                    try {
                      await hqRequest(`/licenses/${lic.license_id}/revoke`, {
                        method: 'POST',
                        body: { reason: '总部管理员手动吊销' },
                      });
                      setConfirmState(null);
                      await refreshAll();
                      notify(`已吊销授权 ${lic.license_id}`, 'warn');
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '吊销授权失败', 'warn');
                      }
                    }
                  },
                })
              }
              onRestoreLicense={async (lic) => {
                try {
                  await hqRequest(`/licenses/${lic.license_id}/restore`, { method: 'POST' });
                  await refreshAll();
                  notify(`已恢复授权 ${lic.license_id}`);
                } catch (err) {
                  if (!handleAuthErr(err)) {
                    notify(err instanceof Error ? err.message : '恢复授权失败', 'warn');
                  }
                }
              }}
              onApproveApplication={(app) =>
                setConfirmState({
                  title: `批准「${app.school_name}」的序列号许可申请？`,
                  description: `序列号 ${app.server_serial} · 申请 ${app.requested_sku} / ${app.requested_seats} 席 / ${app.requested_teachers} 教师号。批准后将自动建档、签发授权并入队自动推送至校端。`,
                  confirmLabel: '批准签发并推送',
                  tone: 'primary',
                  onConfirm: async () => {
                    try {
                      const res = await hqRequest<{
                        message?: string;
                        device_secret?: string;
                        organization?: { school_name?: string; server_serial?: string };
                      }>(
                        `/license-applications/${app.application_id}/approve`,
                        {
                          method: 'POST',
                          body: {
                            license_type: app.requested_license_type,
                            student_seats: app.requested_seats,
                            teacher_accounts: app.requested_teachers,
                            pack_ids: app.requested_packs?.length ? app.requested_packs : ['base_v2'],
                            auto_push: true,
                          },
                        },
                      );
                      setConfirmState(null);
                      await refreshAll();
                      notify(res.message || `已批准申请 ${app.application_id} 并推送授权`);
                      if (res.device_secret) {
                        setDeviceSecretModal({
                          school_name: res.organization?.school_name || app.school_name,
                          server_serial: res.organization?.server_serial || app.server_serial,
                          device_secret: res.device_secret,
                          title: '审批建档成功 · 设备防伪密钥（仅展示一次）',
                        });
                      }
                      // Follow-up refresh after the school desktop's 5s poll checks in and activates
                      if (postApproveTimerRef.current !== null) {
                        window.clearTimeout(postApproveTimerRef.current);
                      }
                      postApproveTimerRef.current = window.setTimeout(() => {
                        postApproveTimerRef.current = null;
                        if (!getHqToken()) return;
                        void refreshAll({ silent: true });
                      }, 6000);
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '审批失败', 'warn');
                      }
                    }
                  },
                })
              }
              onRejectApplication={(app) =>
                setConfirmState({
                  title: `驳回「${app.school_name}」的许可申请？`,
                  description: `单号 ${app.application_id}（序列号 ${app.server_serial}）`,
                  confirmLabel: '确认驳回',
                  tone: 'danger',
                  inputConfig: { label: '驳回原因备注', placeholder: '例如：请核对学校名称或联系销售确认席位数' },
                  onConfirm: async (val) => {
                    try {
                      await hqRequest(`/license-applications/${app.application_id}/reject`, {
                        method: 'POST',
                        body: { review_note: val || '资料待补充，请联系元企科技客服' },
                      });
                      setConfirmState(null);
                      await refreshAll();
                      notify(`已驳回申请 ${app.application_id}`, 'warn');
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '驳回失败', 'warn');
                      }
                    }
                  },
                })
              }
              onJumpTeachers={(orgId) => {
                setTeacherOrgFilter(orgId);
                setTab('teachers');
              }}
              onOpenIssueVoucher={(orgId) =>
                setVoucherModal({
                  org_id: orgId ?? orgs[0]?.org_id ?? '',
                  points: 200,
                  tier_label: 'EDU-Y1 计次点卡',
                  note: '',
                })
              }
              onRotateDeviceSecret={(org) => handleRotateDeviceSecret(org)}
              onNotify={notify}
              onAuthErr={handleAuthErr}
            />
            )}

            {(tab === 'vouchers' || tab === 'teachers' || tab === 'packs' || tab === 'logs') && (
            <HqTabsSecondary
              tab={tab}
              orgs={orgs}
              vouchers={vouchers}
              ledger={ledger}
              teachers={teachers}
              packs={packs}
              auditLogs={auditLogs}
              teacherOrgFilter={teacherOrgFilter}
              setTeacherOrgFilter={setTeacherOrgFilter}
              logSearch={logSearch}
              setLogSearch={setLogSearch}
              logOrgFilter={logOrgFilter}
              setLogOrgFilter={setLogOrgFilter}
              onOpenIssueVoucher={(orgId) =>
                setVoucherModal({
                  org_id: orgId ?? orgs[0]?.org_id ?? '',
                  points: 200,
                  tier_label: 'EDU-Y1 计次点卡',
                  note: '',
                })
              }
              onOpenNewTeacher={(orgId) =>
                setTeacherModal({
                  org_id: orgId ?? orgs[0]?.org_id ?? '',
                  username: '',
                  display_name: '',
                  subject: '信息科技 / 科创',
                  phone: '',
                  password: '',
                })
              }
              onToggleTeacher={async (t) => {
                try {
                  await hqRequest(`/teachers/${t.uid}`, { method: 'PATCH', body: { active: !t.active } });
                  await refreshAll();
                  notify(`已${t.active ? '停用' : '启用'}教师账号 ${t.username}`);
                } catch (err) {
                  if (!handleAuthErr(err)) {
                    notify(err instanceof Error ? err.message : '操作失败', 'warn');
                  }
                }
              }}
              onResetTeacherPwd={(t) =>
                setConfirmState({
                  title: `重置教师「${t.display_name}」登录密码`,
                  description: `所属单位：${t.school_name}（账号 ${t.username}）`,
                  confirmLabel: '确认重置',
                  tone: 'primary',
                  inputConfig: { label: '新登录密码（至少 6 位）', placeholder: '请输入至少 6 位新密码', type: 'password' },
                  onConfirm: async (val) => {
                    if (!val || val.length < 6) {
                      notify('密码至少需要 6 位', 'warn');
                      return;
                    }
                    try {
                      await hqRequest(`/teachers/${t.uid}`, { method: 'PATCH', body: { reset_password: val } });
                      setConfirmState(null);
                      notify(`已重置教师 ${t.username} 密码`);
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '重置密码失败', 'warn');
                      }
                    }
                  },
                })
              }
              onDeleteTeacher={(t) =>
                setConfirmState({
                  title: `删除教师账号「${t.display_name} (${t.username})」？`,
                  description: `删除后该教师将无法登录「${t.school_name}」教师端，且释放 1 个教师授权配额。`,
                  confirmLabel: '确认删除',
                  tone: 'danger',
                  onConfirm: async () => {
                    try {
                      await hqRequest(`/teachers/${t.uid}`, { method: 'DELETE' });
                      setConfirmState(null);
                      await refreshAll();
                      notify(`已删除教师账号 ${t.username}`);
                    } catch (err) {
                      setConfirmState(null);
                      if (!handleAuthErr(err)) {
                        notify(err instanceof Error ? err.message : '删除失败', 'warn');
                      }
                    }
                  },
                })
              }
              onOpenGrantPack={(pack) =>
                setGrantPackModal({
                  pack,
                  selectedOrgIds: orgs
                    .filter((o) => !pack.granted_org_ids.includes(o.org_id))
                    .map((o) => o.org_id),
                })
              }
              onOpenNewPack={() =>
                setNewPackModal({
                  pack_id: '',
                  name: '',
                  pack_type: 'expansion',
                  version: '2.0.0',
                  unit_count: 8,
                  grade_band: '小学高段 / 初中',
                  description: '',
                })
              }
              canCreatePack={isPlatformScope}
              onRefresh={() => void refreshAll()}
              onNotify={notify}
              onAuthErr={handleAuthErr}
            />
            )}

            {(tab === 'control' || tab === 'vault') && (
            <HqCloudControlVaultTab
              key={activeTenantId}
              tab={tab}
              controlData={controlData}
              vaultData={vaultData}
              onRefresh={refreshAll}
              onNotify={notify}
              onAuthErr={handleAuthErr}
              onRotateDeviceSecret={(node) => handleRotateDeviceSecret(node)}
            />
            )}

            {tab === 'monitor' && (
            <HqMonitorDashboardTab
              key={activeTenantId}
              active={tab === 'monitor'}
              initialFullscreen={initialMonitorFullscreen}
              onSwitchTab={setTab}
              onAuthErr={handleAuthErr}
            />
            )}

            {tab === 'analytics' && (
            <HqAnalyticsTab
              key={activeTenantId}
              active={tab === 'analytics'}
              onNotify={notify}
              onAuthErr={handleAuthErr}
            />
            )}

            {tab === 'billing' && (
            <HqBillingTab
              key={activeTenantId}
              active={tab === 'billing'}
              adminRole={adminUser.role}
              orgs={orgs}
              pendingRenewalTarget={pendingRenewalTarget}
              onConsumePendingRenewal={() => setPendingRenewalTarget(null)}
              onRefreshParent={() => refreshAll({ silent: true })}
              onNotify={notify}
              onAuthErr={handleAuthErr}
              onShowDeviceSecret={(info) => setDeviceSecretModal(info)}
            />
            )}

            {tab === 'tenants' && (
            <HqTenantsTab
              key={activeTenantId}
              active={tab === 'tenants'}
              workspace={workspace}
              adminRole={adminUser.role}
              onSwitchTenant={handleSwitchTenant}
              onWorkspaceMutated={() => refreshAll()}
              onNotify={notify}
              onAuthErr={handleAuthErr}
            />
            )}
            </Suspense>
          </div>
        </main>
      </div>

      {Boolean(orgModal || licModal || voucherModal || teacherModal || grantPackModal || newPackModal || mfaModal || deviceSecretModal || passwordModal || showKeyModal) && (
      <Suspense fallback={null}>
      <HqModals
        orgs={orgs}
        packs={packs}
        orgModal={orgModal}
        setOrgModal={setOrgModal}
        licModal={licModal}
        setLicModal={setLicModal}
        voucherModal={voucherModal}
        setVoucherModal={setVoucherModal}
        teacherModal={teacherModal}
        setTeacherModal={setTeacherModal}
        grantPackModal={grantPackModal}
        setGrantPackModal={setGrantPackModal}
        newPackModal={newPackModal}
        setNewPackModal={setNewPackModal}
        mfaModal={mfaModal}
        setMfaModal={setMfaModal}
        deviceSecretModal={deviceSecretModal}
        setDeviceSecretModal={setDeviceSecretModal}
        passwordModal={passwordModal}
        setPasswordModal={setPasswordModal}
        onPasswordChanged={handlePasswordChangeCompleted}
        showKeyModal={showKeyModal}
        setShowKeyModal={setShowKeyModal}
        pubKeyPem={pubKeyPem}
        setAdminUser={setAdminUser}
        refreshAll={refreshAll}
        notify={notify}
        onAuthErr={handleAuthErr}
      />
      </Suspense>
      )}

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

      {toast && <ToastBanner text={toast.text} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
};