import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Network,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { AppTopBar } from '../../components/AppChrome';
import { ChinaRegionSelect } from '../../components/ChinaRegionSelect';
import { ApiError, apiRequest, isDesktopClient, setAuthToken } from '../../api/client';
import type { AdminBanner } from './admin-types';
import { SetupWizardLicenseStep } from './SetupWizardLicenseStep';
import { SetupWizardCompleteStep } from './SetupWizardCompleteStep';

export type WizardStep = 1 | 2 | 3 | 4;

export interface AdminSetupWizardProps {
  onGoHome: () => void;
  onGoTeacher?: () => void;
  demoMode: boolean;
  discoveredSerial: string;
  lanIps?: string[];
  setupCompleted?: boolean;
  hasValidLicense?: boolean;
  authed?: boolean;
  initialStep?: WizardStep;
  localFirstRunOtp: string | null;
  wizOtp: string;
  setWizOtp: (v: string) => void;
  wizNewPass: string;
  setWizNewPass: (v: string) => void;
  wizSchool: string;
  setWizSchool: (v: string) => void;
  wizVenue: string;
  setWizVenue: (v: string) => void;
  wizNet: string;
  setWizNet: (v: string) => void;
  wizLicText: string;
  setWizLicText: (v: string) => void;
  banner: AdminBanner | null;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
  setWizardMode: (v: boolean) => void;
  setAuthed: (v: boolean) => void;
  onSetupStateChange?: (patch: { setupCompleted?: boolean; hasValidLicense?: boolean }) => void;
  onAuthExpired: (error: unknown) => boolean;
}

const STEPS: Array<{
  num: WizardStep;
  title: string;
  shortDesc: string;
  guideTitle: string;
  guideBody: string;
  tip: string;
}> = [
  {
    num: 1,
    title: '身份校验与密码',
    shortDesc: '核验出厂初始口令并重设管理员密码',
    guideTitle: '先完成管理员安全交接',
    guideBody: '为保护机房数据与学生作品安全，首次初始化必须验证一次性出厂密码，并设置专属管理员新密码。',
    tip: '完成建档后，硬盘上的 FIRST_RUN_SETUP_PASSWORD.txt 明文凭据文件将自动销毁，请妥善记住新密码。',
  },
  {
    num: 2,
    title: '学校与机房建档',
    shortDesc: '登记学校名称、机房场地与局域网地址',
    guideTitle: '告诉平台这台主机部署在哪里',
    guideBody: '填写的信息会同步带入后续的许可申请单与授权证书，局域网地址用于同机房学生端快速连接。',
    tip: '教师主机默认监听 8780 端口，并通过 UDP 41234 广播，同网段学生端桌面版可免配置自动发现。',
  },
  {
    num: 3,
    title: '序列号申请授权',
    shortDesc: '填写设备序列号，向总部申请或离线导入',
    guideTitle: '亲自核对序列号并完成正版激活',
    guideBody: '正式授权与本机硬件唯一绑定。提交序列号后，总管理后台批准即可自动推送并完成验签，无需人工搬运文件。',
    tip: '等待总部审批期间页面每 5 秒自动检测，批准后自动跳转完成页；无外网机房可切换至离线文件导入模式。',
  },
  {
    num: 4,
    title: '激活完成与启航',
    shortDesc: '查看授权证书并创建首位任课教师',
    guideTitle: '机房主机已就绪，可以开课了',
    guideBody: '确认授权席位与已解锁课程包，顺手创建首位任课教师账号后即可前往教师控制台组织 45 席课堂实训。',
    tip: '后续如需扩容席位、追加课程包或管理机位绑定，可随时从主页右上角进入「学校管理端」操作。',
  },
];

export const AdminSetupWizard: React.FC<AdminSetupWizardProps> = ({
  onGoHome,
  onGoTeacher,
  demoMode,
  discoveredSerial,
  lanIps = [],
  setupCompleted = false,
  hasValidLicense = false,
  authed = false,
  initialStep,
  localFirstRunOtp,
  wizOtp,
  setWizOtp,
  wizNewPass,
  setWizNewPass,
  wizSchool,
  setWizSchool,
  wizVenue,
  setWizVenue,
  wizNet,
  setWizNet,
  banner,
  flash,
  setWizardMode,
  setAuthed,
  onSetupStateChange,
  onAuthExpired,
}) => {
  const resolveStartStep = (): WizardStep => {
    if (initialStep) return initialStep;
    if (setupCompleted && authed && !hasValidLicense) return 3;
    if (setupCompleted && authed && hasValidLicense) return 4;
    return 1;
  };

  const [step, setStep] = useState<WizardStep>(resolveStartStep);
  const [confirmPass, setConfirmPass] = useState(() => (demoMode ? wizNewPass : ''));
  const [showPass, setShowPass] = useState(false);
  const [region, setRegion] = useState('广东省 · 深圳市 · 南山区');
  const [orgType, setOrgType] = useState('primary_school');
  const [savingSetup, setSavingSetup] = useState(false);
  const [localDoneSetup, setLocalDoneSetup] = useState(setupCompleted);
  const savedStep2SnapshotRef = useRef({
    school: wizSchool.trim(),
    venue: wizVenue.trim(),
    net: wizNet.trim(),
  });
  const desktopMode = isDesktopClient();

  useEffect(() => {
    setLocalDoneSetup(setupCompleted);
    if (setupCompleted && authed) {
      setWizOtp('');
    }
  }, [setupCompleted, authed, setWizOtp]);

  useEffect(() => {
    if (initialStep) setStep(initialStep);
  }, [initialStep]);

  const step2Dirty =
    wizSchool.trim() !== savedStep2SnapshotRef.current.school ||
    wizVenue.trim() !== savedStep2SnapshotRef.current.venue ||
    wizNet.trim() !== savedStep2SnapshotRef.current.net;

  const handleActivated = useCallback(() => {
    onSetupStateChange?.({ hasValidLicense: true });
    setStep(4);
  }, [onSetupStateChange]);

  const minLen = demoMode ? 6 : 8;
  const checkLen = wizNewPass.length >= minLen;
  const checkDiff = Boolean(wizNewPass) && wizNewPass !== wizOtp;
  const checkMatch = Boolean(wizNewPass) && wizNewPass === confirmPass;
  const step1Valid = Boolean(wizOtp.trim()) && checkLen && (demoMode || checkDiff) && checkMatch;

  const activeMeta = STEPS[step - 1];

  const handleDismissToHome = () => {
    try {
      sessionStorage.setItem('yq_wizard_dismissed', '1');
    } catch {
      // ignore storage errors
    }
    onGoHome();
  };

  const handleStep2Submit = async () => {
    if (!wizSchool.trim() || !wizVenue.trim()) {
      flash('请填写学校名称和教学场地名称', 'warn');
      return;
    }
    // If setup already completed & admin already authenticated:
    // - when Step 2 fields were NOT modified (and no password entered), proceed directly to Step 3
    // - when Step 2 fields WERE modified, persist them via authenticated POST /api/v1/admin/setup-wizard (with role: 'admin')
    if (localDoneSetup && authed) {
      if (!step2Dirty && !wizOtp.trim()) {
        setStep(3);
        return;
      }
      if (!wizOtp.trim()) {
        flash('检测到学校或机房配置已修改，请填写下方当前管理员密码以保存修改', 'warn');
        return;
      }
      setSavingSetup(true);
      try {
        const r = await apiRequest<{ token: string; master_key_fingerprint: string }>('/api/v1/admin/setup-wizard', {
          method: 'POST',
          role: 'admin',
          body: {
            initial_password: wizOtp.trim(),
            school_name: wizSchool.trim(),
            venue_name: wizVenue.trim(),
            network_address: wizNet.trim() || 'http://127.0.0.1:8780',
          },
        });
        setAuthToken('admin', r.token);
        setAuthed(true);
        savedStep2SnapshotRef.current = {
          school: wizSchool.trim(),
          venue: wizVenue.trim(),
          net: wizNet.trim(),
        };
        setWizOtp('');
        flash('学校与机房建档修改已保存生效！', 'ok');
        setStep(3);
      } catch (err) {
        const isWrongPassword =
          err instanceof ApiError &&
          (err.code === 'INVALID_CURRENT_PASSWORD' || err.status === 400);
        if (isWrongPassword || !onAuthExpired(err)) {
          flash(err instanceof Error ? err.message : '保存机房配置失败，请检查当前管理员密码是否正确', 'err');
        }
      } finally {
        setSavingSetup(false);
      }
      return;
    }
    if (!step1Valid) {
      flash('请先完成第 1 步的初始密码与新密码设置', 'warn');
      setStep(1);
      return;
    }
    setSavingSetup(true);
    try {
      const r = await apiRequest<{ token: string; master_key_fingerprint: string }>('/api/v1/admin/setup-wizard', {
        method: 'POST',
        ...(authed ? { role: 'admin' as const } : {}),
        body: {
          initial_password: wizOtp.trim(),
          new_admin_password: wizNewPass,
          school_name: wizSchool.trim(),
          venue_name: wizVenue.trim(),
          network_address: wizNet.trim() || 'http://127.0.0.1:8780',
        },
      });
      setAuthToken('admin', r.token);
      setAuthed(true);
      setLocalDoneSetup(true);
      savedStep2SnapshotRef.current = {
        school: wizSchool.trim(),
        venue: wizVenue.trim(),
        net: wizNet.trim(),
      };
      setWizOtp('');
      setWizNewPass('');
      setConfirmPass('');
      onSetupStateChange?.({ setupCompleted: true });
      flash('机房基础建档已完成，一次性初始密码文件已自动销毁。请在第 3 步填写序列号申请授权！', 'ok');
      setStep(3);
    } catch (err) {
      const isWrongPassword =
        err instanceof ApiError &&
        (err.code === 'INVALID_CURRENT_PASSWORD' || err.status === 400);
      if (isWrongPassword || !authed || !onAuthExpired(err)) {
        flash(err instanceof Error ? err.message : '保存初始化配置失败，请检查初始密码是否正确', 'err');
      }
    } finally {
      setSavingSetup(false);
    }
  };

  return (
    <div
      className={
        desktopMode
          ? 'flex h-full flex-col overflow-hidden bg-white'
          : 'flex min-h-screen flex-col yq-page-canvas'
      }
    >
      {!desktopMode && (
        <AppTopBar
          roleLabel={`学校管理端 · 初始化引导（第 ${step}/4 步）`}
          showLanguageSwitcher={false}
          onGoHome={handleDismissToHome}
        />
      )}
      <div
        className={
          desktopMode
            ? 'flex min-h-0 flex-1 overflow-hidden'
            : 'flex flex-1 items-center justify-center px-4 py-6 sm:px-8'
        }
      >
        <div
          className={
            desktopMode
              ? 'grid h-full w-full min-h-0 overflow-hidden bg-white lg:grid-cols-[310px_1fr]'
              : 'grid w-full max-w-6xl overflow-hidden rounded-[32px] border border-[#E2E8F0] bg-white yq-auth-shell lg:min-h-[640px] lg:grid-cols-[0.82fr_1.35fr]'
          }
        >
          {/* 左侧：品牌 + 4 步进度条 + 当前步骤引导与贴士 */}
          <div
            className={
              desktopMode
                ? 'flex h-full flex-col justify-between overflow-y-auto border-r border-[#E2E8F0] bg-[#F5F8FC] p-6'
                : 'yq-login-vista relative flex flex-col justify-between overflow-hidden border-b border-[#E2E8F0]/60 p-7 lg:border-r lg:border-b-0 lg:p-9'
            }
          >
            <div>
              <img
                src={`${import.meta.env.BASE_URL}logo.png`}
                alt="元企科技"
                width={1892}
                height={546}
                decoding="async"
                className="h-7 w-fit object-contain"
              />

              <h1 className="mt-5 text-2xl font-black leading-tight text-[#0F172A]">
                教师主机初始化引导
              </h1>
              <p className="mt-1 text-xs text-[#475569]">
                跟着 4 个清晰步骤，完成机房安全建档与序列号正版激活。
              </p>

              {/* 4 步进度指示器 */}
              <ol className="mt-6 space-y-2.5">
                {STEPS.map((s) => {
                  const done = s.num < step || (s.num === 4 && step === 4);
                  const current = s.num === step && step !== 4;
                  const clickable =
                    (s.num === 1 && !localDoneSetup) ||
                    (s.num === 2 && (localDoneSetup || step1Valid)) ||
                    (s.num === 3 && localDoneSetup && authed);
                  return (
                    <li key={s.num} aria-current={s.num === step ? 'step' : undefined}>
                      <button
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && setStep(s.num)}
                        className={`flex w-full items-start gap-3 rounded-2xl border p-2.5 text-left transition ${
                          current
                            ? 'border-[#0E3386]/30 bg-white/95 shadow-xs'
                            : done
                              ? 'border-[#B6DFC7]/70 bg-[#E9F5EE]/55'
                              : 'border-transparent bg-white/40 opacity-75'
                        } ${clickable ? 'cursor-pointer hover:bg-white' : 'cursor-default'}`}
                      >
                        <span
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-black ${
                            done
                              ? 'bg-[#1D5C3B] text-white'
                              : current
                                ? 'bg-[#0E3386] text-white ring-4 ring-[#EAEFFA]'
                                : 'bg-[#E2E8F0] text-[#64748B]'
                          }`}
                        >
                          {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : s.num}
                        </span>
                        <div className="min-w-0">
                          <div className={`text-xs font-black ${current ? 'text-[#0E3386]' : done ? 'text-[#1D5C3B]' : 'text-[#334155]'}`}>
                            {s.title}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#64748B]">{s.shortDesc}</div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>

            {/* 当前步骤贴士卡 */}
            <div className="mt-6 space-y-2 rounded-2xl border border-white/80 bg-white/75 p-4 backdrop-blur-md">
              <div className="flex items-center gap-1.5 text-xs font-black text-[#0E3386]">
                <Sparkles className="h-3.5 w-3.5 text-[#EA5B18]" />
                <span>{activeMeta.guideTitle}</span>
              </div>
              <p className="text-[11.5px] leading-relaxed text-[#334155]">{activeMeta.guideBody}</p>
              <div className="rounded-xl bg-[#F8FAFC] px-3 py-2 text-[11px] leading-relaxed text-[#475569] ring-1 ring-[#E2E8F0]">
                <span className="font-bold text-[#EA5B18]">提示：</span>
                {activeMeta.tip}
              </div>
            </div>
          </div>

          {/* 右侧：当前步骤交互区 */}
          <div
            className={
              desktopMode
                ? 'flex h-full flex-col justify-between overflow-y-auto bg-white px-8 py-6 xl:px-12'
                : 'flex flex-col justify-between p-6 sm:p-8 lg:p-10'
            }
          >
            <div className={desktopMode ? 'mx-auto w-full max-w-3xl space-y-4' : 'space-y-4'}>
              {banner && (
                <div
                  role={banner.tone === 'err' ? 'alert' : 'status'}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
                    banner.tone === 'err'
                      ? 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
                      : banner.tone === 'warn'
                        ? 'border-[#F4C4AC] bg-[#FFF3EC] text-[#9A3412]'
                        : 'border-[#B6DFC7] bg-[#E9F5EE] text-[#1D5C3B]'
                  }`}
                >
                  {banner.text}
                </div>
              )}

              {/* ==================== STEP 1 ==================== */}
              {step === 1 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-xl font-black text-[#0F172A]">第 1 步 · 身份校验与管理员安全密码</h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                      先输入出厂生成的一次性初始密码证明本机控制权，再为管理员账号 <span className="font-mono font-bold text-[#0F172A]">admin</span> 设置新的安全密码。
                    </p>
                  </div>

                  {/* 本机凭据检测卡 */}
                  <div className={`rounded-2xl border p-4 ${localFirstRunOtp ? 'border-[#C5D6F5] bg-[#F5F8FF]' : 'border-[#E2E8F0] bg-[#F8FAFC]'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Lock className={`h-4 w-4 ${localFirstRunOtp ? 'text-[#0E3386]' : 'text-[#64748B]'}`} />
                        <span className="text-xs font-black text-[#0F172A]">
                          {localFirstRunOtp ? '已检测到本机一次性初始化密码文件' : '请从本机凭据文件获取一次性初始密码'}
                        </span>
                      </div>
                      {localFirstRunOtp && (
                        <button
                          type="button"
                          onClick={() => {
                            setWizOtp(localFirstRunOtp);
                            flash('已填入本机一次性初始化密码，完成建档后该文件将自动销毁', 'ok');
                          }}
                          className="yq-btn-primary yq-btn-sm cursor-pointer"
                        >
                          一键读取本机初始密码
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#475569]">
                      {localFirstRunOtp
                        ? '本机已自动定位到首次初始化凭据，可点击右上角按钮直接填入，或手动查看下方路径核对。'
                        : '路径：%APPDATA%\\ai.yuanqee.arena.edu\\server-data\\FIRST_RUN_SETUP_PASSWORD.txt（若已完成首次初始化，请输入当前管理员密码）。'}
                    </p>
                  </div>

                  <div className="space-y-3 text-sm">
                    <label className="block space-y-1">
                      <span className="text-xs font-bold text-[#334155]">一次性初始密码（或当前管理员密码）</span>
                      <input
                        name="initial_password"
                        value={wizOtp}
                        onChange={(e) => setWizOtp(e.target.value)}
                        autoComplete="one-time-code"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        placeholder="请输入例如 YQ-XXXX-XXXX"
                        className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 font-mono text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                      />
                    </label>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-xs font-bold text-[#334155]">设置新管理员密码</span>
                        <div className="relative">
                          <input
                            name="new_admin_password"
                            type={showPass ? 'text' : 'password'}
                            value={wizNewPass}
                            onChange={(e) => setWizNewPass(e.target.value)}
                            autoComplete="new-password"
                            enterKeyHint="next"
                            placeholder={`至少 ${minLen} 位字符`}
                            className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 pr-9 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass((v) => !v)}
                            aria-pressed={showPass}
                            aria-label={showPass ? '隐藏密码' : '显示密码'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                            title={showPass ? '隐藏密码' : '显示密码'}
                          >
                            {showPass ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                          </button>
                        </div>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-bold text-[#334155]">再次确认新密码</span>
                        <input
                          name="confirm_admin_password"
                          type={showPass ? 'text' : 'password'}
                          value={confirmPass}
                          onChange={(e) => setConfirmPass(e.target.value)}
                          autoComplete="new-password"
                          enterKeyHint="done"
                          placeholder="请再输入一次新密码"
                          className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                        />
                      </label>
                    </div>

                    {/* 实时校验清单 */}
                    <div className="grid gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs sm:grid-cols-3">
                      <div className={`flex items-center gap-1.5 font-semibold ${checkLen ? 'text-[#1D5C3B]' : 'text-[#64748B]'}`}>
                        <CheckCircle2 className={`h-3.5 w-3.5 ${checkLen ? 'text-[#16A34A]' : 'text-[#CBD5E1]'}`} />
                        至少 {minLen} 位长度
                      </div>
                      <div className={`flex items-center gap-1.5 font-semibold ${demoMode || checkDiff ? 'text-[#1D5C3B]' : 'text-[#64748B]'}`}>
                        <CheckCircle2 className={`h-3.5 w-3.5 ${demoMode || checkDiff ? 'text-[#16A34A]' : 'text-[#CBD5E1]'}`} />
                        不同于初始密码
                      </div>
                      <div className={`flex items-center gap-1.5 font-semibold ${checkMatch ? 'text-[#1D5C3B]' : 'text-[#64748B]'}`}>
                        <CheckCircle2 className={`h-3.5 w-3.5 ${checkMatch ? 'text-[#16A34A]' : 'text-[#CBD5E1]'}`} />
                        两次输入一致
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleDismissToHome}
                      className="yq-btn-secondary rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer"
                    >
                      稍后再说，先看主页
                    </button>
                    <button
                      type="button"
                      disabled={!step1Valid}
                      onClick={() => setStep(2)}
                      className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      下一步：配置学校与机房信息
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* ==================== STEP 2 ==================== */}
              {step === 2 && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-xl font-black text-[#0F172A]">第 2 步 · 学校档案与局域网机房配置</h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                      保存后将正式完成本机安全建档（销毁一次性初始密码），并自动带入下一步的序列号许可申请单。
                    </p>
                  </div>

                  <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex items-center gap-1.5 text-xs font-black text-[#0F172A]">
                      <Building2 className="h-4 w-4 text-[#0E3386]" />
                      <span>学校与机房信息</span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>学校 / 单位全称 *</span>
                        <input
                          value={wizSchool}
                          onChange={(e) => setWizSchool(e.target.value)}
                          placeholder="例如：珠海市香洲区实验小学"
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-normal outline-none focus:border-[#0E3386]"
                        />
                      </label>
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>教学场地 / 机房名称 *</span>
                        <input
                          value={wizVenue}
                          onChange={(e) => setWizVenue(e.target.value)}
                          placeholder="例如：信息科技 1 号机房"
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-normal outline-none focus:border-[#0E3386]"
                        />
                      </label>
                      <label className="space-y-1 text-xs font-bold text-[#334155]">
                        <span>单位类型</span>
                        <select
                          value={orgType}
                          onChange={(e) => setOrgType(e.target.value)}
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-semibold text-[#0F172A] outline-none focus:border-[#0E3386]"
                        >
                          <option value="primary_school">小学</option>
                          <option value="secondary_school">初高中</option>
                          <option value="vocational">职教 / 技校</option>
                          <option value="study_center">研学 / 科创中心</option>
                          <option value="bureau">区县教育局</option>
                        </select>
                      </label>
                      <div className="space-y-1 text-xs font-bold text-[#334155] sm:col-span-2">
                        <span>所属地区（省 / 市 / 区县）</span>
                        <ChinaRegionSelect value={region} onChange={setRegion} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-4">
                    <div className="flex items-center gap-1.5 text-xs font-black text-[#0E3386]">
                      <Network className="h-4 w-4" />
                      <span>局域网访问地址（供同机房学生端连接）</span>
                    </div>
                    <input
                      value={wizNet}
                      onChange={(e) => setWizNet(e.target.value)}
                      className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 font-mono text-sm outline-none focus:border-[#0E3386]"
                    />
                    {lanIps.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-[#475569]">检测到本机网卡地址：</span>
                        {lanIps.slice(0, 4).map((ip) => {
                          const candidate = `http://${ip}:8780`;
                          const active = wizNet === candidate;
                          return (
                            <button
                              key={ip}
                              type="button"
                              onClick={() => setWizNet(candidate)}
                              className={`rounded-lg border px-2 py-0.5 font-mono font-semibold transition cursor-pointer ${
                                active
                                  ? 'border-[#0E3386] bg-[#0E3386] text-white'
                                  : 'border-[#C5D6F5] bg-white text-[#0E3386] hover:bg-[#EAEFFA]'
                              }`}
                            >
                              {ip}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="text-[11px] text-[#475569]">
                      教师主机（端口 <span className="font-mono font-bold">8780</span>）⇄ 局域网学生端自动发现（UDP <span className="font-mono font-bold">41234</span>）
                    </div>
                  </div>

                  {localDoneSetup && authed && (
                    <div className="space-y-2 rounded-2xl border border-[#E2E8F0] bg-[#FFFBF7] p-4">
                      <label className="block space-y-1 text-xs font-bold text-[#334155]">
                        <span>
                          当前管理员密码{step2Dirty ? '（已修改学校/机房配置，保存时必填）*' : '（如修改了上方信息，保存时需校验）'}
                        </span>
                        <input
                          type="password"
                          autoComplete="current-password"
                          value={wizOtp}
                          onChange={(e) => setWizOtp(e.target.value)}
                          placeholder="未修改上方信息可留空直接前往下一步"
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-normal outline-none focus:border-[#0E3386]"
                        />
                      </label>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    {!localDoneSetup ? (
                      <button
                        type="button"
                        onClick={() => setStep(1)}
                        className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        上一步
                      </button>
                    ) : (
                      <div />
                    )}
                    <button
                      type="button"
                      disabled={savingSetup || !wizSchool.trim() || !wizVenue.trim()}
                      onClick={() => void handleStep2Submit()}
                      className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <KeyRound className="h-4 w-4" />
                      {savingSetup ? '正在保存机房建档…' : '保存机房配置，前往序列号授权'}
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* ==================== STEP 3 ==================== */}
              {step === 3 && (
                <SetupWizardLicenseStep
                  discoveredSerial={discoveredSerial}
                  schoolName={wizSchool}
                  venueName={wizVenue}
                  region={region}
                  orgType={orgType}
                  onBack={() => setStep(2)}
                  onSkipToAdmin={() => setWizardMode(false)}
                  onActivated={handleActivated}
                  onAuthExpired={onAuthExpired}
                  flash={flash}
                />
              )}

              {/* ==================== STEP 4 ==================== */}
              {step === 4 && (
                <SetupWizardCompleteStep
                  lanAddress={wizNet || 'http://127.0.0.1:8780'}
                  onGoTeacher={onGoTeacher}
                  onGoAdmin={() => setWizardMode(false)}
                  onGoHome={onGoHome}
                  flash={flash}
                />
              )}
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-[#EFF3F8] pt-3 text-[11px] text-[#64748B]">
              <span>
                本机硬件序列号：<span className="font-mono font-bold text-[#0F172A]">{discoveredSerial || '检测中…'}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1D5C3B]" />
                {demoMode ? '演示体验模式' : '正式商业授权通道'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
