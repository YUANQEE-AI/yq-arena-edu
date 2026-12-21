import React, { useCallback, useEffect, useState } from 'react';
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
  X,
} from 'lucide-react';
import { AppTopBar } from '../components/AppChrome';
import { ConfirmDialog, ToastBanner, type ConfirmDialogProps } from '../components/ConfirmModal';
import { DesktopOnlyGate } from '../components/DesktopOnlyGate';
import { checkCurrentDesktopAccess, type DesktopGuardReason } from '../utils/device-guard';
import { getHqRefreshToken, getHqStoredUser, getHqToken, HqApiError, hqRequest, setHqSession, type HqStoredUser } from './hq-api';
import { HqTabsPrimary } from './HqTabsPrimary';
import { HqTabsSecondary } from './HqTabsSecondary';
import { HqCloudControlVaultTab } from './HqCloudControlVaultTab';
import { HqMonitorDashboardTab } from './HqMonitorDashboardTab';
import { HqAnalyticsTab } from './HqAnalyticsTab';
import type {
  HqAuditLog,
  HqControlOverviewResp,
  HqCoursePack,
  HqLedgerEntry,
  HqLicense,
  HqOrganization,
  HqOverviewResp,
  HqSchoolTeacher,
  HqTab,
  HqVaultStatusResp,
  HqVoucher,
} from './hq-types';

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
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [mfaChallenge, setMfaChallenge] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [initialMonitorFullscreen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('fullscreen') === '1';
  });
  const [tab, setTab] = useState<HqTab>(() => {
    if (typeof window !== 'undefined') {
      const qTab = new URLSearchParams(window.location.search).get('tab');
      if (qTab === 'monitor') return 'monitor';
      if (qTab === 'analytics') return 'analytics';
    }
    return 'overview';
  });
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'warn' | 'info' } | null>(null);
  const [confirmState, setConfirmState] = useState<Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null>(null);

  // Core data states
  const [overview, setOverview] = useState<HqOverviewResp | null>(null);
  const [orgs, setOrgs] = useState<HqOrganization[]>([]);
  const [licenses, setLicenses] = useState<HqLicense[]>([]);
  const [vouchers, setVouchers] = useState<HqVoucher[]>([]);
  const [ledger, setLedger] = useState<HqLedgerEntry[]>([]);
  const [teachers, setTeachers] = useState<HqSchoolTeacher[]>([]);
  const [packs, setPacks] = useState<HqCoursePack[]>([]);
  const [auditLogs, setAuditLogs] = useState<HqAuditLog[]>([]);
  const [controlData, setControlData] = useState<HqControlOverviewResp | null>(null);
  const [vaultData, setVaultData] = useState<HqVaultStatusResp | null>(null);
  const [pubKeyPem, setPubKeyPem] = useState<string>('');
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [mfaModal, setMfaModal] = useState<{
    mfaEnabled: boolean;
    secret?: string;
    otpauthUri?: string;
    code: string;
    password: string;
    busy: boolean;
  } | null>(null);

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
  const [orgModal, setOrgModal] = useState<{
    mode: 'create' | 'edit';
    orgId?: string;
    school_name: string;
    org_type: string;
    region: string;
    venue_name: string;
    server_serial: string;
    contact_name: string;
    contact_phone: string;
    notes: string;
  } | null>(null);

  const [licModal, setLicModal] = useState<{
    mode: 'issue' | 'renew';
    license_id?: string;
    org_id: string;
    license_type: 'perpetual' | 'subscription' | 'metered' | 'demo';
    student_seats: number;
    teacher_accounts: number;
    pack_ids: string[];
    service_start_date: string;
    service_end_date: string;
    expire_at: string;
    watermark_text: string;
  } | null>(null);

  const [voucherModal, setVoucherModal] = useState<{
    org_id: string;
    points: number;
    tier_label: string;
    note: string;
  } | null>(null);

  const [teacherModal, setTeacherModal] = useState<{
    org_id: string;
    username: string;
    display_name: string;
    subject: string;
    phone: string;
    password: string;
  } | null>(null);

  const [grantPackModal, setGrantPackModal] = useState<{
    pack: HqCoursePack;
    selectedOrgIds: string[];
  } | null>(null);

  const [newPackModal, setNewPackModal] = useState<{
    pack_id: string;
    name: string;
    pack_type: string;
    version: string;
    unit_count: number;
    grade_band: string;
    description: string;
  } | null>(null);

  const notify = useCallback((text: string, tone: 'ok' | 'warn' | 'info' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3600);
  }, []);

  const handleAuthErr = useCallback((err: unknown): boolean => {
    if (err instanceof HqApiError && err.status === 401) {
      setHqSession(null);
      setAuthed(false);
      setLoginErr('登录状态已过期，请重新登录总部管理后台');
      return true;
    }
    return false;
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [ov, oRes, lRes, vRes, tRes, pRes, aRes, cRes, vaultRes, kRes] = await Promise.all([
        hqRequest<HqOverviewResp>('/dashboard/overview'),
        hqRequest<{ organizations: HqOrganization[] }>('/orgs'),
        hqRequest<{ licenses: HqLicense[] }>('/licenses?includeHistory=true'),
        hqRequest<{ vouchers: HqVoucher[]; ledger: HqLedgerEntry[] }>('/vouchers'),
        hqRequest<{ teachers: HqSchoolTeacher[] }>('/teachers'),
        hqRequest<{ packs: HqCoursePack[] }>('/packs'),
        hqRequest<{ logs: HqAuditLog[] }>('/audit-logs'),
        hqRequest<HqControlOverviewResp>('/control/overview'),
        hqRequest<HqVaultStatusResp>('/vault/status'),
        hqRequest<{ public_key_pem: string }>('/public-key', { auth: false }),
      ]);
      setOverview(ov);
      setOrgs(oRes.organizations);
      setLicenses(lRes.licenses);
      setVouchers(vRes.vouchers);
      setLedger(vRes.ledger);
      setTeachers(tRes.teachers);
      setPacks(pRes.packs);
      setAuditLogs(aRes.logs);
      setControlData(cRes);
      setVaultData(vaultRes);
      setPubKeyPem(kRes.public_key_pem);
    } catch (err) {
      if (!handleAuthErr(err)) {
        notify(err instanceof Error ? err.message : '加载平台数据失败', 'warn');
      }
    }
  }, [handleAuthErr, notify]);

  useEffect(() => {
    if (authed) {
      void refreshAll();
    }
  }, [authed, refreshAll]);

  if (desktopBlockReason) {
    return <DesktopOnlyGate reason={desktopBlockReason} />;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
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
      setAdminUser(resp.user);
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

  if (!authed) {
    return (
      <div className="relative flex min-h-screen flex-col overflow-hidden yq-page-canvas">
        <AppTopBar
          roleLabel="总管理端"
          connectedLabel="服务在线"
          disconnectedLabel="连接中"
        />
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <div className="absolute -left-24 bottom-[-80px] h-[440px] w-[440px] rounded-full bg-[radial-gradient(circle,rgba(96,165,250,0.14)_0%,transparent_72%)] blur-3xl" />
          <div className="absolute -right-24 top-8 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.12)_0%,transparent_72%)] blur-3xl" />
        </div>

        <div className="relative z-10 flex flex-1 items-center justify-center px-5 py-8 sm:px-8">
          <div className="yq-auth-shell grid w-full max-w-[960px] overflow-hidden rounded-[28px] border border-[#E2E8F0] bg-white md:min-h-[540px] md:grid-cols-[1.18fr_1fr]">
            {/* 左：总部多单位云端授权视窗 */}
            <div className="yq-login-vista relative hidden flex-col justify-between overflow-hidden p-8 md:flex md:border-r md:border-[#E2E8F0]/80 lg:p-10">
              <div className="relative z-10 flex items-center justify-between">
                <img src={`${import.meta.env.BASE_URL}logo.png`} alt="元企科技" className="h-8 w-auto object-contain" />
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9F5EE] px-3 py-1 text-xs font-bold text-[#1D5C3B] ring-1 ring-[#B6DFC7]">
                  <Globe className="h-3.5 w-3.5" />
                  授权与运维中心
                </span>
              </div>

              <div className="relative z-10 my-auto space-y-5 py-6">
                <div>
                  <h2 className="text-[30px] font-black leading-tight tracking-tight text-[#0F172A]">
                    多单位授权与运维
                    <br />
                    <span className="text-[#EA5B18]">统一管理平台</span>
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    { title: '多模式商业授权', desc: '买断 / 年租 / 计次点卡 / 评估' },
                    { title: '设备绑定签发', desc: '一机一码签发、续期与吊销' },
                    { title: '在线状态核验', desc: '校端心跳同步与到期提醒' },
                    { title: '集中运维管理', desc: '多校教师配额与课程包分发' },
                  ].map((f) => (
                    <div
                      key={f.title}
                      className="rounded-2xl border border-white/90 bg-white/75 p-3.5 shadow-2xs backdrop-blur-xs"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-black text-[#0F172A]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#0E3386]" />
                        {f.title}
                      </div>
                      <div className="mt-1 text-[11.5px] leading-snug text-[#475569]">{f.desc}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="relative z-10 flex items-center justify-between text-xs text-[#64748B]">
                <span>© 2026 珠海元企科技有限公司</span>
                <div className="h-1 w-10 rounded-full bg-[#EA5B18]" />
              </div>
            </div>

            {/* 右：登录表单 */}
            <form onSubmit={(e) => void handleLogin(e)} className="flex flex-col justify-center px-7 py-10 sm:px-10">
              <div className="mx-auto w-full max-w-[332px]">
                <h1 className="text-[26px] font-black tracking-tight text-[#0F172A]">管理员登录</h1>
                <p className="mt-1.5 text-[13px] text-[#64748B]">请输入总部管理员账号与密码</p>

                <div className="mt-7 space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#334155]">账号</label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                      <input
                        value={loginUser}
                        onChange={(e) => setLoginUser(e.target.value)}
                        placeholder="请输入管理员账号"
                        autoComplete="username"
                        className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-3.5 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#334155]">密码</label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                      <input
                        type={showPass ? 'text' : 'password'}
                        value={loginPass}
                        onChange={(e) => setLoginPass(e.target.value)}
                        placeholder="请输入登录密码"
                        autoComplete="current-password"
                        className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-10 pr-10 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/12"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? '隐藏密码' : '显示密码'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#EFF3F8] hover:text-[#475569] cursor-pointer"
                      >
                        {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {mfaChallenge && (
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#0E3386]">双因素动态口令（6 位数字）</label>
                      <div className="relative">
                        <Smartphone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#0E3386]" />
                        <input
                          value={loginTotp}
                          onChange={(e) => setLoginTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="请输入认证器中的 6 位数字"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          className="h-11 w-full rounded-xl border border-[#0E3386]/50 bg-[#F8FAFC] pl-10 pr-3.5 font-mono text-base tracking-[0.28em] font-bold text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/15"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {loginErr && (
                    <div className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2.5 text-sm font-semibold text-[#B91C1C]">
                      {loginErr}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loggingIn}
                    className="yq-btn-primary !mt-6 h-11 w-full text-[15px] font-bold"
                  >
                    {loggingIn ? '登录中…' : '登录'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: HqTab; label: string; Icon: React.ElementType; badge?: number }> = [
    { id: 'overview', label: '授权总览', Icon: LayoutDashboard },
    { id: 'monitor', label: '监控大屏', Icon: Monitor },
    { id: 'analytics', label: '统计报表', Icon: BarChart3 },
    { id: 'orgs', label: '单位管理', Icon: Building2, badge: orgs.length || undefined },
    { id: 'licenses', label: '授权管理', Icon: KeyRound },
    { id: 'control', label: '远程控制', Icon: Radio, badge: controlData?.stats.pending_commands || undefined },
    { id: 'vouchers', label: '点卡计次', Icon: Coins },
    { id: 'teachers', label: '教师账号', Icon: Users },
    { id: 'packs', label: '课程包管理', Icon: Package },
    { id: 'vault', label: '存储与缓存', Icon: Database },
    { id: 'logs', label: '审计日志', Icon: Activity },
  ];

  const todayStr = new Date().toISOString().slice(0, 10);
  const nextYearStr = new Date(Date.now() + 365 * 86400 * 1000).toISOString().slice(0, 10);

  return (
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel="总管理端"
        subtitle={
          adminUser.role_label && !adminUser.display_name.includes(adminUser.role_label)
            ? `${adminUser.display_name} · ${adminUser.role_label}`
            : adminUser.display_name
        }
        connected={Boolean(overview)}
        connectedLabel="服务在线"
        disconnectedLabel="连接中"
        rightSlot={
          <div className="flex items-center gap-2">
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
                  setMfaModal({
                    mfaEnabled: Boolean(me.user.mfa_enabled),
                    code: '',
                    password: '',
                    busy: false,
                  });
                } catch (err) {
                  notify(err instanceof Error ? err.message : '加载安全状态失败', 'warn');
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
              onClick={() => setShowKeyModal(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#EAEFFA] px-2.5 py-1 text-xs font-bold text-[#0E3386] ring-1 ring-[#C5D6F5] transition hover:bg-[#dce7fa] cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              验签公钥
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await hqRequest('/auth/logout', {
                    method: 'POST',
                    body: { refresh_token: getHqRefreshToken() },
                  });
                } catch {
                  // Clear local session regardless of transient network errors
                }
                setHqSession(null);
                setAuthed(false);
              }}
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
              <div className="font-bold text-[#334155]">YQ Arena v3.0</div>
              <div className="mt-0.5">珠海元企科技有限公司</div>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto px-6 py-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1440px]">
            <HqTabsPrimary
              tab={tab}
              overview={overview}
              orgs={orgs}
              licenses={licenses}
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
                    await hqRequest(`/orgs/${org.org_id}/status`, { method: 'PATCH', body: { status: next } });
                    setConfirmState(null);
                    await refreshAll();
                    notify(`已${next === 'suspended' ? '暂停' : '恢复'}「${org.school_name}」服务`);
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
                    await hqRequest(`/licenses/${lic.license_id}/revoke`, {
                      method: 'POST',
                      body: { reason: '总部管理员手动吊销' },
                    });
                    setConfirmState(null);
                    await refreshAll();
                    notify(`已吊销授权 ${lic.license_id}`, 'warn');
                  },
                })
              }
              onRestoreLicense={async (lic) => {
                await hqRequest(`/licenses/${lic.license_id}/restore`, { method: 'POST' });
                await refreshAll();
                notify(`已恢复授权 ${lic.license_id}`);
              }}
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
            />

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
                  notify(err instanceof Error ? err.message : '操作失败', 'warn');
                }
              }}
              onResetTeacherPwd={(t) =>
                setConfirmState({
                  title: `重置教师「${t.display_name}」登录密码`,
                  description: `所属单位：${t.school_name}（账号 ${t.username}）`,
                  confirmLabel: '确认重置',
                  tone: 'primary',
                  inputConfig: { label: '新登录密码（至少 6 位）', placeholder: '例如 teacher2026', type: 'password' },
                  onConfirm: async (val) => {
                    if (!val || val.length < 6) {
                      notify('密码至少需要 6 位', 'warn');
                      return;
                    }
                    await hqRequest(`/teachers/${t.uid}`, { method: 'PATCH', body: { reset_password: val } });
                    setConfirmState(null);
                    notify(`已重置教师 ${t.username} 密码`);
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
                    await hqRequest(`/teachers/${t.uid}`, { method: 'DELETE' });
                    setConfirmState(null);
                    await refreshAll();
                    notify(`已删除教师账号 ${t.username}`);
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
              onRefresh={() => void refreshAll()}
            />

            <HqCloudControlVaultTab
              tab={tab}
              controlData={controlData}
              vaultData={vaultData}
              onRefresh={refreshAll}
              onNotify={notify}
            />

            <HqMonitorDashboardTab
              active={tab === 'monitor'}
              initialFullscreen={initialMonitorFullscreen}
              onSwitchTab={setTab}
            />

            <HqAnalyticsTab
              active={tab === 'analytics'}
              onNotify={notify}
            />
          </div>
        </main>
      </div>

      {/* ================= 弹窗：新建/编辑合作单位 ================= */}
      {orgModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">
                {orgModal.mode === 'create' ? '新建合作单位 / 学校档案' : '编辑单位档案'}
              </h3>
              <button type="button" onClick={() => setOrgModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">学校 / 单位名称 *</label>
                <input
                  value={orgModal.school_name}
                  onChange={(e) => setOrgModal({ ...orgModal, school_name: e.target.value })}
                  placeholder="例如：珠海市香洲区第十小学"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">单位类型</label>
                <select
                  value={orgModal.org_type}
                  onChange={(e) => setOrgModal({ ...orgModal, org_type: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                >
                  <option value="primary_school">小学</option>
                  <option value="secondary_school">初高中</option>
                  <option value="vocational">职教 / 技校</option>
                  <option value="study_center">研学 / 科创中心</option>
                  <option value="bureau">区县教育局</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-[#334155]">所属地区 *</label>
                <input
                  value={orgModal.region}
                  onChange={(e) => setOrgModal({ ...orgModal, region: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">教学场地</label>
                <input
                  value={orgModal.venue_name}
                  onChange={(e) => setOrgModal({ ...orgModal, venue_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">服务器硬件序列号（留空自动生成）</label>
                <input
                  value={orgModal.server_serial}
                  onChange={(e) => setOrgModal({ ...orgModal, server_serial: e.target.value })}
                  placeholder="YQSRV-XXXX-XXXX"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">校方负责人</label>
                <input
                  value={orgModal.contact_name}
                  onChange={(e) => setOrgModal({ ...orgModal, contact_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">联系电话</label>
                <input
                  value={orgModal.contact_phone}
                  onChange={(e) => setOrgModal({ ...orgModal, contact_phone: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">备注说明</label>
                <input
                  value={orgModal.notes}
                  onChange={(e) => setOrgModal({ ...orgModal, notes: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setOrgModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (orgModal.mode === 'create') {
                      await hqRequest('/orgs', { method: 'POST', body: orgModal });
                      notify(`已创建单位「${orgModal.school_name}」`);
                    } else {
                      await hqRequest(`/orgs/${orgModal.orgId}`, { method: 'PUT', body: orgModal });
                      notify(`已更新单位「${orgModal.school_name}」`);
                    }
                    setOrgModal(null);
                    await refreshAll();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '保存失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                保存单位档案
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：签发 / 续期多单位授权 ================= */}
      {licModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">
                {licModal.mode === 'issue' ? '签发授权' : `续期 / 扩容授权 ${licModal.license_id}`}
              </h3>
              <button type="button" onClick={() => setLicModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">授权目标单位</label>
                <select
                  disabled={licModal.mode === 'renew'}
                  value={licModal.org_id}
                  onChange={(e) => setLicModal({ ...licModal, org_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-semibold outline-none disabled:opacity-60"
                >
                  {orgs.map((o) => (
                    <option key={o.org_id} value={o.org_id}>
                      {o.school_name}（{o.server_serial}）
                    </option>
                  ))}
                </select>
              </div>
              {licModal.mode === 'issue' && (
                <div className="sm:col-span-2">
                  <label className="font-bold text-[#334155]">商业授权模式</label>
                  <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        ['perpetual', 'EDU-H1 买断'],
                        ['subscription', 'EDU-S1 年租'],
                        ['metered', 'EDU-Y1 计次'],
                        ['demo', 'DEMO-KIT 试点'],
                      ] as const
                    ).map(([t, label]) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setLicModal({
                            ...licModal,
                            license_type: t,
                            expire_at: t === 'perpetual' ? '' : licModal.service_end_date,
                          })
                        }
                        className={`rounded-xl border px-2.5 py-2 text-xs font-bold cursor-pointer ${
                          licModal.license_type === t
                            ? 'border-[#0E3386] bg-[#0E3386] text-white'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <label className="font-bold text-[#334155]">学生席位并发上限</label>
                <input
                  type="number"
                  min={10}
                  max={120}
                  value={licModal.student_seats}
                  onChange={(e) => setLicModal({ ...licModal, student_seats: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">教师账号数上限</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={licModal.teacher_accounts}
                  onChange={(e) => setLicModal({ ...licModal, teacher_accounts: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">年度维保服务截止日</label>
                <input
                  type="date"
                  value={licModal.service_end_date}
                  onChange={(e) => setLicModal({ ...licModal, service_end_date: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">授权到期日（买断留空为永久）</label>
                <input
                  type="date"
                  value={licModal.expire_at}
                  onChange={(e) => setLicModal({ ...licModal, expire_at: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                />
              </div>
              {licModal.license_type === 'demo' && (
                <div className="sm:col-span-2">
                  <label className="font-bold text-[#334155]">试点防去水印文字</label>
                  <input
                    value={licModal.watermark_text}
                    onChange={(e) => setLicModal({ ...licModal, watermark_text: e.target.value })}
                    placeholder="例如：元企具身 · 试点专用"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="font-bold text-[#334155]">勾选开通课程包</label>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  {packs.map((p) => {
                    const checked = licModal.pack_ids.includes(p.pack_id);
                    return (
                      <label
                        key={p.pack_id}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer ${
                          checked ? 'border-[#0E3386] bg-[#EAEFFA]/60 text-[#0E3386]' : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? licModal.pack_ids.filter((id) => id !== p.pack_id)
                              : [...licModal.pack_ids, p.pack_id];
                            setLicModal({ ...licModal, pack_ids: next.length ? next : ['base_v2'] });
                          }}
                          className="accent-[#0E3386]"
                        />
                        <span className="truncate">{p.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setLicModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (licModal.mode === 'issue') {
                      await hqRequest('/licenses', { method: 'POST', body: licModal });
                      notify('新授权已通过数字签名签发并实时生效');
                    } else {
                      await hqRequest(`/licenses/${licModal.license_id}`, { method: 'PUT', body: licModal });
                      notify('授权已续期/调整并自动重新签名');
                    }
                    setLicModal(null);
                    await refreshAll();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '操作失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                {licModal.mode === 'issue' ? '确认签发授权' : '保存并重签'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：签发点卡 ================= */}
      {voucherModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">签发 / 充值计次点卡</h3>
              <button type="button" onClick={() => setVoucherModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <label className="font-bold text-[#334155]">目标学校 / 研学中心</label>
                <select
                  value={voucherModal.org_id}
                  onChange={(e) => setVoucherModal({ ...voucherModal, org_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-semibold outline-none"
                >
                  {orgs.map((o) => (
                    <option key={o.org_id} value={o.org_id}>{o.school_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-[#334155]">充值点数</label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={voucherModal.points}
                  onChange={(e) => setVoucherModal({ ...voucherModal, points: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono font-bold outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">点卡批次名称</label>
                <input
                  value={voucherModal.tier_label}
                  onChange={(e) => setVoucherModal({ ...voucherModal, tier_label: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-[#334155]">备注</label>
                <input
                  value={voucherModal.note}
                  onChange={(e) => setVoucherModal({ ...voucherModal, note: e.target.value })}
                  placeholder="例如：2027 春季 430 课后服务增购"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setVoucherModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await hqRequest('/vouchers/issue', { method: 'POST', body: voucherModal });
                    setVoucherModal(null);
                    await refreshAll();
                    notify(`已成功充值 +${voucherModal.points} 点并生成签名点卡`);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '签发失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                确认签发并入账
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：新建各校教师账号 ================= */}
      {teacherModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">为合作学校新建教师账号</h3>
              <button type="button" onClick={() => setTeacherModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <label className="font-bold text-[#334155]">所属学校</label>
                <select
                  value={teacherModal.org_id}
                  onChange={(e) => setTeacherModal({ ...teacherModal, org_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-semibold outline-none"
                >
                  {orgs.map((o) => (
                    <option key={o.org_id} value={o.org_id}>
                      {o.school_name}（已用 {o.active_teachers}/{o.current_license?.teacher_accounts ?? 5}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">登录账号 *</label>
                  <input
                    value={teacherModal.username}
                    onChange={(e) => setTeacherModal({ ...teacherModal, username: e.target.value })}
                    placeholder="如 zhang_t"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">教师姓名 *</label>
                  <input
                    value={teacherModal.display_name}
                    onChange={(e) => setTeacherModal({ ...teacherModal, display_name: e.target.value })}
                    placeholder="如 张老师"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">任教学科</label>
                  <input
                    value={teacherModal.subject}
                    onChange={(e) => setTeacherModal({ ...teacherModal, subject: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">初始密码（≥6位）*</label>
                  <input
                    type="password"
                    value={teacherModal.password}
                    onChange={(e) => setTeacherModal({ ...teacherModal, password: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  />
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setTeacherModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await hqRequest('/teachers', { method: 'POST', body: teacherModal });
                    setTeacherModal(null);
                    await refreshAll();
                    notify(`已创建教师账号 ${teacherModal.username}`);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '创建失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                确认开户
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：课程包批量授权给学校 ================= */}
      {grantPackModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">批量授权课程包</h3>
              <button type="button" onClick={() => setGrantPackModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#475569]">
              将「<strong>{grantPackModal.pack.name}</strong>」追加授权给选定学校，系统将自动重签各校授权凭证。
            </p>
            <div className="mt-4 max-h-[260px] space-y-2 overflow-y-auto">
              {orgs.map((o) => {
                const already = grantPackModal.pack.granted_org_ids.includes(o.org_id);
                const checked = grantPackModal.selectedOrgIds.includes(o.org_id);
                return (
                  <label
                    key={o.org_id}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold ${
                      already ? 'border-[#B6DFC7] bg-[#E9F5EE]/50 text-[#1D5C3B]' : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={already}
                        checked={already || checked}
                        onChange={() => {
                          const next = checked
                            ? grantPackModal.selectedOrgIds.filter((id) => id !== o.org_id)
                            : [...grantPackModal.selectedOrgIds, o.org_id];
                          setGrantPackModal({ ...grantPackModal, selectedOrgIds: next });
                        }}
                        className="accent-[#0E3386]"
                      />
                      {o.school_name}
                    </span>
                    <span className="text-[11px]">{already ? '已开通' : o.current_license?.sku ?? '未授权'}</span>
                  </label>
                );
              })}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setGrantPackModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                disabled={grantPackModal.selectedOrgIds.length === 0}
                onClick={async () => {
                  try {
                    const r = await hqRequest<{ message: string }>(`/packs/${grantPackModal.pack.pack_id}/grant`, {
                      method: 'POST',
                      body: { org_ids: grantPackModal.selectedOrgIds },
                    });
                    setGrantPackModal(null);
                    await refreshAll();
                    notify(r.message);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '授权失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                确认下发授权 ({grantPackModal.selectedOrgIds.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：发布新课程包 ================= */}
      {newPackModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">发布新课程包</h3>
              <button type="button" onClick={() => setNewPackModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">课程包编号 *</label>
                  <input
                    value={newPackModal.pack_id}
                    onChange={(e) => setNewPackModal({ ...newPackModal, pack_id: e.target.value })}
                    placeholder="如 competition_2027"
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">版本号 *</label>
                  <input
                    value={newPackModal.version}
                    onChange={(e) => setNewPackModal({ ...newPackModal, version: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-[#334155]">课程包名称 *</label>
                <input
                  value={newPackModal.name}
                  onChange={(e) => setNewPackModal({ ...newPackModal, name: e.target.value })}
                  placeholder="例如：2027 省赛具身智能集训专题包"
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#334155]">类别</label>
                  <select
                    value={newPackModal.pack_type}
                    onChange={(e) => setNewPackModal({ ...newPackModal, pack_type: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 outline-none"
                  >
                    <option value="expansion">拓展包</option>
                    <option value="virtual_lab">中学虚拟实验</option>
                    <option value="custom">校本定制</option>
                    <option value="base">基础包</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-[#334155]">单元数量</label>
                  <input
                    type="number"
                    min={1}
                    value={newPackModal.unit_count}
                    onChange={(e) => setNewPackModal({ ...newPackModal, unit_count: Number(e.target.value) })}
                    className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-[#334155]">课程包说明</label>
                <textarea
                  rows={2}
                  value={newPackModal.description}
                  onChange={(e) => setNewPackModal({ ...newPackModal, description: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setNewPackModal(null)} className="yq-btn-secondary">取消</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await hqRequest('/packs', { method: 'POST', body: newPackModal });
                    setNewPackModal(null);
                    await refreshAll();
                    notify(`已发布课程包「${newPackModal.name}」`);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '发布失败', 'warn');
                  }
                }}
                className="yq-btn-primary"
              >
                发布课程包
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 弹窗：TOTP 双因素认证设置 ================= */}
      {mfaModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">账号安全 · TOTP 双因素认证</h3>
              <button type="button" onClick={() => setMfaModal(null)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs">
              <span className="font-bold text-[#475569]">当前状态：</span>
              <span className={mfaModal.mfaEnabled ? 'font-black text-[#1D5C3B]' : 'font-black text-[#9A5B13]'}>
                {mfaModal.mfaEnabled ? '已启用双因素动态口令保护' : '未启用（建议超级管理员开启）'}
              </span>
            </div>

            {!mfaModal.mfaEnabled ? (
              <div className="mt-4 space-y-3 text-xs">
                {!mfaModal.secret ? (
                  <button
                    type="button"
                    disabled={mfaModal.busy}
                    onClick={async () => {
                      setMfaModal((s) => (s ? { ...s, busy: true } : s));
                      try {
                        const res = await hqRequest<{ secret: string; otpauth_uri: string }>('/auth/mfa/setup', { method: 'POST' });
                        setMfaModal((s) => (s ? { ...s, secret: res.secret, otpauthUri: res.otpauth_uri, busy: false } : s));
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '初始化密钥失败', 'warn');
                        setMfaModal((s) => (s ? { ...s, busy: false } : s));
                      }
                    }}
                    className="yq-btn-primary w-full"
                  >
                    生成绑定密钥（兼容 Google / 微软 / 钉钉认证器）
                  </button>
                ) : (
                  <>
                    <div className="rounded-xl border border-[#C5D6F5] bg-[#EAEFFA]/60 p-3">
                      <div className="font-bold text-[#0E3386]">1. 在手机认证器中手动添加以下 Base32 密钥</div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-2 font-mono text-xs font-black text-[#0F172A] ring-1 ring-[#E2E8F0]">
                        <span className="break-all select-all">{mfaModal.secret}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(mfaModal.secret ?? '');
                            notify('已复制 MFA 绑定密钥');
                          }}
                          className="shrink-0 rounded-md p-1 text-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="font-bold text-[#334155]">2. 输入认证器显示的 6 位动态口令确认绑定</label>
                      <input
                        value={mfaModal.code}
                        onChange={(e) => setMfaModal((s) => (s ? { ...s, code: e.target.value.replace(/\D/g, '').slice(0, 6) } : s))}
                        placeholder="请输入 6 位数字"
                        inputMode="numeric"
                        className="mt-1.5 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-base tracking-[0.25em] font-bold outline-none focus:border-[#0E3386] focus:bg-white"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={mfaModal.busy || mfaModal.code.length !== 6}
                      onClick={async () => {
                        setMfaModal((s) => (s ? { ...s, busy: true } : s));
                        try {
                          await hqRequest('/auth/mfa/enable', {
                            method: 'POST',
                            body: { secret: mfaModal.secret, code: mfaModal.code },
                          });
                          setAdminUser((u) => ({ ...u, mfa_enabled: true }));
                          setMfaModal(null);
                          notify('双因素认证已正式开启');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : '口令核验失败', 'warn');
                          setMfaModal((s) => (s ? { ...s, busy: false } : s));
                        }
                      }}
                      className="yq-btn-primary w-full disabled:opacity-50"
                    >
                      校验并开启双因素认证
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="font-bold text-[#334155]">当前登录密码</label>
                  <input
                    type="password"
                    value={mfaModal.password}
                    onChange={(e) => setMfaModal((s) => (s ? { ...s, password: e.target.value } : s))}
                    placeholder="请输入当前账号密码"
                    className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#334155]">6 位动态口令</label>
                  <input
                    value={mfaModal.code}
                    onChange={(e) => setMfaModal((s) => (s ? { ...s, code: e.target.value.replace(/\D/g, '').slice(0, 6) } : s))}
                    placeholder="请输入认证器 6 位数字"
                    inputMode="numeric"
                    className="mt-1 h-10 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-base tracking-[0.25em] font-bold outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={mfaModal.busy || !mfaModal.password || mfaModal.code.length !== 6}
                  onClick={async () => {
                    setMfaModal((s) => (s ? { ...s, busy: true } : s));
                    try {
                      await hqRequest('/auth/mfa/disable', {
                        method: 'POST',
                        body: { password: mfaModal.password, code: mfaModal.code },
                      });
                      setAdminUser((u) => ({ ...u, mfa_enabled: false }));
                      setMfaModal(null);
                      notify('已关闭当前账号双因素认证', 'info');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : '关闭失败', 'warn');
                      setMfaModal((s) => (s ? { ...s, busy: false } : s));
                    }
                  }}
                  className="yq-btn-danger w-full disabled:opacity-50"
                >
                  验证并关闭双因素认证
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= 弹窗：总部安全验签公钥 ================= */}
      {showKeyModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">验签公钥</h3>
              <button type="button" onClick={() => setShowKeyModal(false)} className="rounded-lg p-1 text-[#64748B] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="mt-3 overflow-x-auto rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] select-all">
              {pubKeyPem}
            </pre>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(pubKeyPem);
                  notify('已复制总部验签公钥');
                }}
                className="yq-btn-primary"
              >
                <Copy className="h-4 w-4" />
                复制公钥
              </button>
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
        inputConfig={confirmState?.inputConfig}
        onConfirm={(v) => confirmState?.onConfirm(v)}
        onCancel={() => setConfirmState(null)}
      />

      {toast && <ToastBanner text={toast.text} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
};
