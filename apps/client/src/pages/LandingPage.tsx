import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  MonitorPlay,
  Presentation,
  RefreshCw,
  Server,
  Settings2,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { APP_VERSION, tLicenseType, type Locale } from '@yq-edu/shared';
import { useI18n } from '../i18n';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import {
  apiRequest,
  getDesktopBridge,
  getRawConfiguredServerUrl,
  getServerBaseUrl,
  isDesktopClient,
  setRuntimeMode,
  setServerBaseUrl,
  type DesktopHostStatus,
} from '../api/client';
import heroHandsPlate from '../assets/hero-hands-child-v11.webp';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface DiscoveryInfo {
  runtime_mode?: 'production' | 'demo';
  server_serial: string;
  school_name: string;
  demo_schools?: string[];
  venue_name: string;
  network_address: string;
  lan_ips: string[];
  server_version: string;
  runtime_version: string;
  client_version: string;
  curriculum_version_label: string;
  setup_completed: boolean;
  has_valid_license: boolean;
  seat_capacity?: number;
  license_type?: 'perpetual' | 'subscription' | 'metered' | 'demo';
  sku?: string;
  license_expired?: boolean;
  days_until_expiry?: number | null;
  expiring_soon?: boolean;
  watermark_text?: string | null;
  locale?: Locale;
  active_session: {
    session_id: string;
    class_id: string;
    class_code?: string;
    has_class_code?: boolean;
  } | null;
  cloud_policy?: {
    hq_connected?: boolean;
    locked?: boolean;
    lock_reason?: string | null;
    announcement?: string | null;
    synced_at?: string | null;
  };
}

const spotlightPending = new WeakMap<HTMLElement, { raf: number; x: number; y: number }>();

function updateSpotlight(ev: React.PointerEvent<HTMLElement>) {
  if (ev.pointerType === 'touch') return;
  const el = ev.currentTarget;
  const state = spotlightPending.get(el);
  if (state) {
    state.x = ev.clientX;
    state.y = ev.clientY;
    return;
  }
  const next = { raf: 0, x: ev.clientX, y: ev.clientY };
  next.raf = window.requestAnimationFrame(() => {
    spotlightPending.delete(el);
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${(next.x - rect.left).toFixed(1)}px`);
    el.style.setProperty('--my', `${(next.y - rect.top).toFixed(1)}px`);
  });
  spotlightPending.set(el, next);
}

export const LandingPage: React.FC<{
  onSelectRole: (role: 'student' | 'teacher' | 'admin' | 'wizard' | 'showcase', discovery: DiscoveryInfo | null) => void;
}> = ({ onSelectRole }) => {
  const [info, setInfo] = useState<DiscoveryInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [switchingSchool, setSwitchingSchool] = useState(false);
  const [showAddrModal, setShowAddrModal] = useState(false);
  const [addrInput, setAddrInput] = useState(getRawConfiguredServerUrl());
  const [cacheDir, setCacheDir] = useState<string | null>(null);
  const [autoLaunch, setAutoLaunch] = useState<{ supported: boolean; openAtLogin: boolean; launchedAtLogin: boolean } | null>(null);
  const [savingAutoLaunch, setSavingAutoLaunch] = useState(false);
  const [hostStatus, setHostStatus] = useState<DesktopHostStatus | null>(null);
  const desktopMode = isDesktopClient();
  const teacherDesktop = getDesktopBridge()?.edition === 'teacher';
  const { locale, messages, tx, tErr, tDyn } = useI18n();
  const heroStageRef = useRef<HTMLDivElement>(null);
  const heroPointerRafRef = useRef<number>(0);
  const heroPointerPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    return () => {
      if (heroPointerRafRef.current) {
        window.cancelAnimationFrame(heroPointerRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    void desktop.getCacheDir().then((dir) => setCacheDir(dir)).catch(() => {});
    if (desktop.getAutoLaunch) {
      void desktop
        .getAutoLaunch()
        .then((st) => setAutoLaunch({ supported: st.supported, openAtLogin: st.openAtLogin, launchedAtLogin: st.launchedAtLogin }))
        .catch(() => {});
    }
    if (desktop.getHostStatus) {
      void desktop
        .getHostStatus()
        .then((hs) => setHostStatus(hs))
        .catch(() => {});
    }
  }, []);

  const handleToggleAutoLaunch = async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.setAutoLaunch || !autoLaunch || savingAutoLaunch) return;
    setSavingAutoLaunch(true);
    try {
      const next = await desktop.setAutoLaunch(!autoLaunch.openAtLogin);
      setAutoLaunch({
        supported: next.supported,
        openAtLogin: next.openAtLogin,
        launchedAtLogin: next.launchedAtLogin,
      });
    } finally {
      setSavingAutoLaunch(false);
    }
  };

  const handleHeroPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === 'touch' || !heroStageRef.current) return;
    heroPointerPosRef.current.x = ev.clientX;
    heroPointerPosRef.current.y = ev.clientY;
    if (heroPointerRafRef.current) return;
    heroPointerRafRef.current = window.requestAnimationFrame(() => {
      heroPointerRafRef.current = 0;
      const el = heroStageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const nx = ((heroPointerPosRef.current.x - rect.left) / rect.width) * 2 - 1;
      const ny = ((heroPointerPosRef.current.y - rect.top) / rect.height) * 2 - 1;
      el.style.setProperty('--px', nx.toFixed(3));
      el.style.setProperty('--py', ny.toFixed(3));
    });
  };

  const handleHeroPointerLeave = () => {
    if (heroPointerRafRef.current) {
      window.cancelAnimationFrame(heroPointerRafRef.current);
      heroPointerRafRef.current = 0;
    }
    if (!heroStageRef.current) return;
    heroStageRef.current.style.setProperty('--px', '0');
    heroStageRef.current.style.setProperty('--py', '0');
  };

  const discover = async (forceRediscover = false) => {
    setLoading(true);
    setErrorMsg(null);
    const desktop = getDesktopBridge();
    try {
      if (desktop && !teacherDesktop && (forceRediscover || !getRawConfiguredServerUrl())) {
        const found = await desktop.discoverServer();
        if (found?.url) setServerBaseUrl(found.url);
      }
      const res = await apiRequest<DiscoveryInfo & { ok: boolean }>('/api/v1/discovery', {
        allowWhenSimOffline: true,
      });
      setRuntimeMode(res.runtime_mode === 'demo' ? 'demo' : 'production');
      setInfo(res);
      if (desktop && res.runtime_mode === 'production' && !res.setup_completed) {
        let dismissed = false;
        try {
          dismissed = sessionStorage.getItem('yq_wizard_dismissed') === '1';
        } catch {
          dismissed = false;
        }
        if (!dismissed) {
          onSelectRole('wizard', res);
        }
      }
    } catch {
      if (desktop && !teacherDesktop && !forceRediscover && getRawConfiguredServerUrl()) {
        try {
          const found = await desktop.discoverServer();
          if (found?.url) {
            setServerBaseUrl(found.url);
            const retryRes = await apiRequest<DiscoveryInfo & { ok: boolean }>('/api/v1/discovery', {
              allowWhenSimOffline: true,
            });
            setRuntimeMode(retryRes.runtime_mode === 'demo' ? 'demo' : 'production');
            setInfo(retryRes);
            return;
          }
        } catch {
          // fall through to error state below
        }
      }
      setInfo(null);
      setErrorMsg(tErr('E101', 'staff'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void discover();
  }, []);

  const handleSaveAddress = () => {
    setServerBaseUrl(addrInput);
    setShowAddrModal(false);
    void discover();
  };

  const handleSwitchSchool = async (schoolName: string) => {
    if (!info || schoolName === info.school_name || switchingSchool) return;
    setSwitchingSchool(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<DiscoveryInfo & { ok: boolean }>('/api/v1/demo/school', {
        method: 'POST',
        body: { school_name: schoolName },
        allowWhenSimOffline: true,
      });
      setInfo(res);
    } catch {
      setErrorMsg(tx('切换学校失败，请检查网络连接后重试', 'Falha ao mudar de escola. Verifica a rede e tenta novamente.', 'Failed to switch school. Check network and retry.'));
    } finally {
      setSwitchingSchool(false);
    }
  };

  const isDemo = info?.runtime_mode === 'demo';
  const schoolOptions = React.useMemo(() => {
    if (!isDemo || !info?.demo_schools?.length) return [];
    if (info.school_name && !info.demo_schools.includes(info.school_name)) {
      return [info.school_name, ...info.demo_schools];
    }
    return info.demo_schools;
  }, [info, isDemo]);

  const needsSetup = info && (!info.setup_completed || !info.has_valid_license);
  const seatsCount = info?.seat_capacity ?? 45;

  return (
    <div
      className={
        desktopMode
          ? 'yq-landing-atmosphere relative flex h-full flex-col overflow-y-auto overflow-x-hidden text-[#0F172A]'
          : 'yq-landing-atmosphere relative flex min-h-screen flex-col overflow-x-hidden text-[#0F172A]'
      }
    >
      <header
        className={`yq-reveal-1 relative z-20 flex w-full shrink-0 items-center justify-between gap-3 px-5 sm:px-8 xl:px-10 ${
          desktopMode ? 'h-11' : 'h-14 2xl:grid 2xl:grid-cols-[1fr_auto_1fr] 2xl:px-12'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3 2xl:justify-self-start">
          {desktopMode ? (
            <span className="truncate text-xs font-semibold text-[#475569]">
              {info?.setup_completed
                ? `${tDyn(info.school_name)} · ${tDyn(info.venue_name)}`
                : tx('欢迎使用 · 请选择工作区或完成初始化', 'Bem-vindo · Escolhe um espaço ou conclui a configuração', 'Welcome · Select a workspace or complete setup')}
            </span>
          ) : (
            <>
              <img
                src={`${import.meta.env.BASE_URL}logo-school.png`}
                alt={messages.brand.name}
                width={1892}
                height={546}
                decoding="async"
                className="h-6 w-auto shrink-0 object-contain sm:h-7"
              />
              <span className="hidden h-3.5 w-px shrink-0 bg-[#0F172A]/18 sm:inline-block" />
              <span className="truncate text-xs font-semibold text-[#475569] sm:text-[13px]">
                {messages.brand.name} · {tx('网页版', 'Web', 'Web')}{' '}
                <span className="yq-font-archivo font-bold tabular-nums text-[#0F172A]">v{APP_VERSION}</span>
              </span>
            </>
          )}
        </div>

        <div className="hidden items-center gap-2.5 rounded-full bg-white/50 px-4 py-1.5 text-[11.5px] font-medium text-[#475569] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(255,255,255,0.5),0_8px_20px_-14px_rgba(15,23,42,0.14)] backdrop-blur-md xl:flex 2xl:justify-self-center 2xl:gap-3 2xl:text-xs">
          <span className="font-semibold text-[#0F172A] tabular-nums">
            {tx(`${seatsCount} 席 · 48 个单元`, `${seatsCount} Lugares · 48 Unidades`, `${seatsCount} Seats · 48 Units`)}
          </span>
          <span className="h-3 w-px bg-[#0F172A]/16" aria-hidden="true" />
          <span>Go2 · SO-101 · MicroDuck · {tx('风火轮', 'FengHuoLun', 'FengHuoLun')}</span>
          <span className="h-3 w-px bg-[#0F172A]/16" aria-hidden="true" />
          <span className="rounded-full bg-[#E9F5EE]/85 px-2 py-0.5 text-[11px] font-semibold text-[#1D5C3B] shadow-[inset_0_0_0_1px_rgba(29,92,59,0.14)] tabular-nums">
            {tx('校内局域网', 'Rede Local Escolar', 'Campus LAN')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2 2xl:justify-self-end">
          <button
            type="button"
            onClick={() => onSelectRole('admin', info)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/65 px-3 py-1.5 text-xs font-bold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),inset_0_0_0_1px_rgba(15,23,42,0.1)] backdrop-blur-md transition hover:bg-white hover:text-[#0E3386] cursor-pointer"
          >
            <span>{tx('学校管理端', 'Admin Escolar', 'School Admin')}</span>
          </button>
          <LanguageSwitcher variant="pill" />
          <button
            type="button"
            onClick={() => {
              setAddrInput(getRawConfiguredServerUrl());
              setShowAddrModal(true);
            }}
            className="group inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/65 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),inset_0_0_0_1px_rgba(15,23,42,0.1),0_6px_16px_-8px_rgba(15,23,42,0.14)] backdrop-blur-md transition duration-200 hover:bg-[#EA5B18] hover:text-white hover:shadow-[0_8px_18px_-6px_rgba(234,91,24,0.42)] active:scale-[0.98] cursor-pointer"
          >
            <Settings2 className="size-3.5 text-[#EA5B18] transition-colors group-hover:text-white" />
            <span>
              {teacherDesktop
                ? tx('教师主机设置', 'Definições do Servidor', 'Host Settings')
                : tx('服务器地址设置', 'Endereço do Servidor', 'Server Settings')}
            </span>
          </button>
        </div>
      </header>

      <main className="relative z-10 flex w-full flex-1 flex-col">
        <div
          ref={heroStageRef}
          onPointerMove={handleHeroPointerMove}
          onPointerLeave={handleHeroPointerLeave}
          className={`relative flex flex-col ${
            desktopMode ? 'min-h-0 flex-1 justify-center pb-2' : 'md:min-h-[calc(100dvh-3.5rem)] md:justify-evenly md:pb-2'
          }`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-2 z-0 mx-auto h-[280px] w-full max-w-6xl select-none"
          >
            <div className="yq-orb-parallax-a absolute -left-12 -bottom-10 aspect-square size-96 rounded-full bg-[radial-gradient(circle_at_38%_42%,rgba(255,255,255,0.65)_0%,rgba(147,197,253,0.34)_38%,rgba(59,130,246,0.12)_66%,transparent_100%)] blur-3xl" />
            <div className="yq-orb-parallax-b absolute left-[1.5%] -top-2 hidden aspect-square size-36 rounded-full bg-[radial-gradient(circle_at_32%_28%,rgba(255,255,255,0.72),rgba(147,197,253,0.28)_52%,rgba(59,130,246,0.08)_78%,transparent)] shadow-[inset_0_2px_12px_rgba(255,255,255,0.75)] blur-[7px] md:block" />
            <div className="absolute left-1/2 top-1/2 aspect-square size-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(147,197,253,0.22)_0%,rgba(253,186,116,0.2)_50%,transparent_76%)] blur-3xl" />
            <div className="yq-orb-parallax-b absolute -right-12 -bottom-10 aspect-square size-96 rounded-full bg-[radial-gradient(circle_at_62%_55%,rgba(255,255,255,0.62)_0%,rgba(253,186,116,0.36)_38%,rgba(234,91,24,0.14)_66%,transparent_100%)] blur-3xl" />
            <div className="yq-orb-parallax-a absolute right-[1.5%] bottom-0 hidden aspect-square size-32 rounded-full bg-[radial-gradient(circle_at_36%_30%,rgba(255,255,255,0.72),rgba(253,186,116,0.28)_54%,rgba(234,91,24,0.1)_80%,transparent)] shadow-[inset_0_2px_12px_rgba(255,255,255,0.75)] blur-[7px] md:block" />
          </div>

          <section className="yq-reveal-2 relative z-10 flex flex-1 flex-col items-center justify-center pt-3 text-center sm:pt-4 lg:pt-5">
            <div className="relative z-20 mx-auto max-w-4xl px-5 md:px-10">
              <h1 className="yq-display-headline text-[clamp(28px,3.5vw,52px)] font-extrabold leading-[1.08] text-[#0F172A]">
                <span>YQ Arena</span>{' '}
                <span className="text-[#EA5B18]">{messages.brand.subtitle}</span>
              </h1>
              <p className="mx-auto mt-2 max-w-2xl text-balance text-[13px] font-medium leading-relaxed text-[#475569] sm:text-sm">
                {tx(
                  '面向中小学教室的机器人三维仿真与编程实训平台',
                  'Plataforma de simulação robótica 3D e programação visual para salas de aula em rede local.',
                  'Browser-based 3D robotics training platform for school classrooms, running on the local campus network.',
                )}
              </p>

              <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs font-medium text-[#475569] xl:hidden">
                <span className="font-semibold text-[#0F172A] tabular-nums">
                  {tx('6 大 3D 场景 · 48 个单元', '6 Cenários 3D · 48 Unidades', '6 3D Scenes · 48 Units')}
                </span>
                <span className="text-[#94A3B8]" aria-hidden="true">|</span>
                <span>
                  Go2 · SO-101 · MicroDuck · {tx('风火轮', 'FengHuoLun', 'FengHuoLun')}
                </span>
                <span className="text-[#94A3B8]" aria-hidden="true">|</span>
                <span className="rounded-full bg-white/85 px-2 py-0.5 font-semibold text-[#1D5C3B] shadow-[inset_0_0_0_1px_rgba(29,92,59,0.14)] tabular-nums">
                  {tx('校内局域网运行', 'Rede Local Escolar', 'Campus LAN Ready')}
                </span>
              </div>
            </div>

            <div className="relative z-10 -mt-3 w-full select-none sm:-mt-8 lg:-mt-14 xl:-mt-[72px] 2xl:-mt-[96px]">
              <div className="yq-hands-mask relative w-full">
                <img
                  src={heroHandsPlate}
                  alt=""
                  aria-hidden="true"
                  width={1344}
                  height={415}
                  fetchPriority="high"
                  decoding="async"
                  className="block w-full h-auto"
                />
              </div>
            </div>
          </section>

          <div className="relative z-20 mx-auto -mt-4 w-full max-w-6xl shrink-0 px-5 pb-4 sm:-mt-8 lg:-mt-10 xl:-mt-12 2xl:-mt-16 md:px-10">
            {info?.cloud_policy?.locked && (
              <div className="mb-3 flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB]/95 px-4 py-2.5 text-xs font-bold text-[#B91C1C] backdrop-blur-xs">
                <AlertTriangle className="size-4 shrink-0" />
                <span>
                  {tx('总部远程服务通知：', 'Aviso da Sede: ', 'HQ Service Notice: ')}
                  {tDyn(info.cloud_policy.lock_reason) ||
                    tx('本校新开课服务已暂时暂停，请联系管理员核实', 'A abertura de novas aulas está temporariamente suspensa. Contacta o administrador.', 'Starting new classes is temporarily paused. Please contact your administrator.')}
                </span>
              </div>
            )}
            {info?.cloud_policy?.announcement && (
              <div className="mb-3 flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA]/92 px-4 py-2.5 text-xs font-bold text-[#0E3386] backdrop-blur-xs">
                <Sparkles className="size-4 shrink-0 text-[#0E3386]" />
                <span>
                  {tx('总部通知：', 'Comunicado: ', 'Announcement: ')}
                  {tDyn(info.cloud_policy.announcement)}
                </span>
              </div>
            )}

            {needsSetup && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#F4C4AC] bg-[#FFF6F0]/95 px-5 py-3.5 shadow-xs backdrop-blur-xs">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle className="size-4.5 shrink-0 text-[#EA5B18]" />
                    <span className="text-sm font-black text-[#9A3412]">
                      {info.setup_completed
                        ? tx(
                            `机房已建档，尚待填写序列号激活授权（${info.server_serial}）`,
                            `Sala registada; falta ativar a licença com o n.º de série (${info.server_serial})`,
                            `Lab profile saved; license activation pending (${info.server_serial})`,
                          )
                        : tx(
                            `全新教师主机尚未初始化（本机序列号：${info.server_serial}）`,
                            `Servidor docente ainda não inicializado (N.º de série: ${info.server_serial})`,
                            `New teacher host not yet initialized (Serial: ${info.server_serial})`,
                          )}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${info.setup_completed ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#EA5B18] text-white'}`}>
                      {info.setup_completed ? <CheckCircle2 className="size-3" /> : '1'} {tx('机房建档', 'Registo da Sala', 'Lab Profile')}
                    </span>
                    <span className="text-[#CBD5E1]">→</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${info.has_valid_license ? 'bg-[#E9F5EE] text-[#1D5C3B]' : info.setup_completed ? 'bg-[#EA5B18] text-white' : 'bg-white text-[#64748B] ring-1 ring-[#E2E8F0]'}`}>
                      {info.has_valid_license ? <CheckCircle2 className="size-3" /> : '2'} {tx('填写序列号申请与激活', 'Ativar Licença', 'Activate License')}
                    </span>
                    <span className="text-[#CBD5E1]">→</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[#64748B] ring-1 ring-[#E2E8F0]">
                      3 {tx('教师开课', 'Iniciar Aula', 'Start Teaching')}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectRole('wizard', info)}
                  className="yq-btn-action rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  {info.setup_completed
                    ? tx('继续填写序列号申请授权 →', 'Continuar ativação de licença →', 'Continue License Activation →')
                    : tx('开始 4 步初始化引导 →', 'Iniciar configuração (4 passos) →', 'Start 4-Step Setup Wizard →')}
                </button>
              </div>
            )}

            <section className={`yq-reveal-3 relative grid gap-4 md:gap-5 ${teacherDesktop ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
              {(
                [
                  {
                    num: '01',
                    role: 'student' as const,
                    Icon: Bot,
                    iconCls: 'bg-[#FFF3EC] text-[#EA5B18] ring-[#F4C4AC]/70',
                    accentBar: 'from-[#F57232] to-[#EA5B18]',
                    title: tx('学生实训端', 'Portal do Aluno', 'Student Portal', '學生實訓端'),
                    desc: tx(
                      '按机位或 4 位班级码免键入座，通过积木编排与 3D 仿真完成对比实验与原理测验。',
                      'Entrada rápida por posto ou código de 4 dígitos, com programação por blocos, simulação 3D e questionários.',
                      'Seat-bound or 4-digit class code entry with visual blocks, 3D simulation, comparison labs, and quizzes.',
                    ),
                    tags: [
                      tx('积木编排', 'Blocos Visuais', 'Visual Blocks'),
                      tx('3D 实景仿真', 'Simulação 3D', '3D Simulation'),
                      tx('双屏回放', 'Comparação 3D', 'Split Replay'),
                    ],
                    action: tx('进入学生端', 'Entrar como Aluno', 'Open Student Portal'),
                    badge: info?.active_session ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9F5EE]/90 px-2.5 py-1 text-[11px] font-bold text-[#1D5C3B] shadow-[inset_0_0_0_1px_rgba(29,92,59,0.18)] backdrop-blur-md tabular-nums">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#16A34A]" />
                        {info.active_session.class_code
                          ? tx(
                              `正在上课 · 码 ${info.active_session.class_code}`,
                              `Aula ativa · Cód. ${info.active_session.class_code}`,
                              `Live Class · Code ${info.active_session.class_code}`,
                            )
                          : tx('正在上课', 'Aula ativa', 'Live Class')}
                      </span>
                    ) : (
                      <span className="rounded-full bg-white/60 px-2.5 py-1 text-[11px] font-semibold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(15,23,42,0.08)] backdrop-blur-md">
                        {tx('等待开课', 'A aguardar aula', 'Waiting for Class')}
                      </span>
                    ),
                  },
                  {
                    num: '02',
                    role: 'teacher' as const,
                    Icon: Presentation,
                    iconCls: 'bg-[#EAEFFA] text-[#0E3386] ring-[#C5D6F5]/80',
                    accentBar: 'from-[#1D4ED8] to-[#0E3386]',
                    title: tx('教师端（科创档）', 'Portal do Professor', 'Teacher Portal'),
                    desc: tx(
                      '花名册排座、48 节配套课程备课、45 席实时管控看板、大屏讲评与机房运维管理。',
                      'Gestão de turmas e lugares, 48 unidades curriculares, painel de controlo em tempo real e gestão da sala.',
                      'Roster & seating, 48-unit lesson prep, live 45-seat classroom control, big-screen reviews, and lab ops.',
                    ),
                    tags: [
                      tx('45 席管控', 'Controlo 45 Lugares', '45-Seat Control'),
                      tx('课程导学', 'Currículo Guiado', 'Guided Lessons'),
                      tx('机房运维', 'Gestão da Sala', 'Lab Ops'),
                    ],
                    action: tx('教师身份登录', 'Entrar como Professor', 'Teacher Sign In'),
                    badge: (
                      <span className="rounded-full bg-white/60 px-2.5 py-1 text-[11px] font-semibold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(15,23,42,0.08)] backdrop-blur-md">
                        {tx('教师控制台 · 账号登录', 'Consola · Início de sessão', 'Console · Account Login')}
                      </span>
                    ),
                  },
                  {
                    num: '03',
                    role: 'showcase' as const,
                    Icon: MonitorPlay,
                    iconCls: 'bg-[#ECFDF5] text-[#0F766E] ring-[#A7F3D0]/80',
                    accentBar: 'from-[#0D9488] to-[#0E3386]',
                    title: tx('大屏展演看板', 'Ecrã de Exposição', 'Classroom Showcase'),
                    desc: tx(
                      '面向教室大屏与科技节视察的 45 席实时展演看板，自动轮播学生 3D 成果与进度数据。',
                      'Painel em tempo real para o ecrã da sala com rotação automática dos resultados 3D e progresso dos alunos.',
                      'Live 45-seat showcase display for classroom projectors with auto-rotating student 3D demos and progress.',
                    ),
                    tags: [
                      tx('45 席大屏', 'Ecrã 45 Lugares', '45-Seat Display'),
                      tx('成果轮播', 'Rotação 3D', '3D Highlights'),
                      tx('课堂展演', 'Apresentação', 'Live Showcase'),
                    ],
                    action: tx('打开大屏看板', 'Abrir Ecrã da Sala', 'Open Showcase Display'),
                    badge: (
                      <span className="rounded-full bg-white/60 px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(15,118,110,0.14)] backdrop-blur-md">
                        {tx('教师登录 · 大屏模式', 'Docente · Modo Ecrã', 'Teacher Login · Display Mode')}
                      </span>
                    ),
                  },
                ] as const
              ).filter((card) => !teacherDesktop || card.role !== 'student').map((card) => {
                const CardIcon = card.Icon;
                return (
                  <button
                    key={card.num}
                    type="button"
                    onPointerMove={updateSpotlight}
                    onClick={() => onSelectRole(card.role, info)}
                    className="yq-role-card yq-spotlight-surface group relative flex flex-col justify-between overflow-hidden p-5 text-left lg:p-6 cursor-pointer"
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r opacity-75 transition-opacity group-hover:opacity-100 ${card.accentBar}`}
                    />
                    <div className="relative z-10">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 transition-transform duration-300 group-hover:scale-105 ${card.iconCls}`}>
                            <CardIcon className="size-4.5" strokeWidth={2.2} />
                          </span>
                          <span className="yq-font-archivo text-[22px] font-bold leading-none tracking-tight text-[#0F172A]/85 tabular-nums transition-colors duration-300 group-hover:text-[#EA5B18] group-focus-visible:text-[#EA5B18]">
                            {card.num}
                          </span>
                        </div>
                        {card.badge}
                      </div>
                      <h2 className="mt-3 text-[16.5px] font-extrabold text-[#0F172A] transition-colors duration-300 group-hover:text-[#EA5B18] group-focus-visible:text-[#EA5B18] lg:text-[17.5px]">
                        {card.title}
                      </h2>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#334155] lg:text-[13px]">
                        {card.desc}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {card.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-white/70 px-2 py-0.5 text-[10.5px] font-bold text-[#475569] shadow-[inset_0_0_0_1px_rgba(15,23,42,0.08)]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="relative z-10 mt-4 flex items-center justify-between border-t border-[#0F172A]/8 pt-3">
                      <span className="text-xs font-extrabold text-[#1E293B] transition-colors duration-300 group-hover:text-[#EA5B18] group-focus-visible:text-[#EA5B18]">
                        {card.action}
                      </span>
                      <span className="yq-go-btn-wrap mr-1 mb-0.5 shrink-0" aria-hidden="true">
                        <span className="yq-go-btn">GO</span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </section>
          </div>
        </div>

      <div className="relative z-20 mx-auto w-full max-w-6xl px-5 pb-7 pt-2 md:px-10">
        <section className="yq-reveal-4">
          <div
            onPointerMove={updateSpotlight}
            className="yq-editorial-strip yq-spotlight-surface flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
          >
            <div className="relative z-10 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold tracking-wider text-[#334155]">
                <Server className="size-3.5 text-[#0F172A]" />
                {tx('校内服务器', 'Servidor Escolar', 'Campus Server')}
              </span>
              <span className="hidden h-3 w-px bg-[#0F172A]/15 sm:inline-block" aria-hidden="true" />

              {loading ? (
                <span className="text-[#475569]">
                  {tx('正在局域网自动发现服务器…', 'A detetar servidor na rede local…', 'Discovering campus server on LAN…')}
                </span>
              ) : info ? (
                <>
                  <div className="inline-flex items-center gap-1.5">
                    <Wifi className="size-3.5 shrink-0 text-[#1D5C3B]" />
                    {isDemo && schoolOptions.length > 0 ? (
                      <>
                        <Select
                          value={info.school_name}
                          disabled={switchingSchool}
                          onValueChange={(val) => void handleSwitchSchool(val)}
                        >
                          <SelectTrigger
                            aria-label={tx('切换学校', 'Mudar escola', 'Switch school')}
                            size="sm"
                            className="rounded-full border border-[#CFE6D8] bg-[#E9F5EE]/90 px-2.5 py-0.5 text-xs font-bold text-[#1D5C3B] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {schoolOptions.map((name) => (
                              <SelectItem key={name} value={name}>
                                {tDyn(name)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {switchingSchool && (
                          <span className="rounded-full bg-[#EAEFFA] px-2 py-0.5 text-[10px] font-semibold text-[#0E3386]">
                            {tx('切换中…', 'A mudar…', 'Switching…')}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="rounded-full border border-[#CFE6D8] bg-[#E9F5EE]/90 px-2.5 py-0.5 text-xs font-bold text-[#1D5C3B]">
                        {info.setup_completed
                          ? tDyn(info.school_name)
                          : tx('待激活 · 请完成首次设置', 'Por ativar · Conclui a configuração', 'Pending · Complete Setup')}
                      </span>
                    )}
                  </div>
                  <span className="text-[#475569] tabular-nums">
                    {tDyn(info.venue_name)} · {tx('序列号', 'Série', 'Serial')} {info.server_serial}
                  </span>
                  <span className="rounded-md bg-white/65 px-2 py-0.5 font-mono font-semibold text-[#0F172A] tabular-nums">
                    v{info.server_version}
                  </span>
                  {info.license_type && (
                    <span className="rounded-full bg-[#EAEFFA] px-2.5 py-0.5 text-[11px] font-bold text-[#0E3386]">
                      {tLicenseType(info.license_type, locale)}
                    </span>
                  )}
                  <span className="text-[#475569]">{tDyn(info.curriculum_version_label)}</span>
                  {errorMsg && <span className="font-medium text-[#EA5B18]">{errorMsg}</span>}
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#EA5B18]">
                    <WifiOff className="size-3.5 shrink-0" />
                    <span>{tx('未连接到服务器', 'Sem ligação ao servidor', 'Server Disconnected')}</span>
                  </span>
                  <span className="text-[#475569]">{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAddrInput(getRawConfiguredServerUrl());
                      setShowAddrModal(true);
                    }}
                    className="font-bold text-[#0F172A] underline underline-offset-4 hover:text-[#EA5B18] cursor-pointer"
                  >
                    {tx('手工填写服务器地址', 'Introduzir endereço manualmente', 'Enter server URL manually')}
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => void discover(true)}
              className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full bg-white/60 px-3 py-1 text-xs font-bold text-[#1E293B] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(15,23,42,0.1)] backdrop-blur-md transition hover:bg-[#EA5B18] hover:text-white active:scale-95 cursor-pointer"
            >
              <RefreshCw className={`size-3 transition-transform ${loading ? 'animate-spin' : ''}`} />
              {tx('重新发现', 'Redetetar', 'Rediscover')}
            </button>
          </div>
        </section>

        <section className="yq-reveal-4 mt-5 space-y-2.5">
          <div className="flex items-center gap-3 px-2">
            <span className="h-px flex-1 bg-[#0F172A]/12" aria-hidden="true" />
            <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-[#334155]">
              <Sparkles className="size-3.5 text-[#EA5B18]" />
              <span>{tx('系统亮点', 'Destaques do Sistema', 'Platform Highlights')}</span>
            </div>
            <span className="h-px flex-1 bg-[#0F172A]/12" aria-hidden="true" />
          </div>

          <footer className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5 px-2 text-xs text-[#475569]">
            <span>{tx('图形积木零门槛编程', 'Blocos visuais acessíveis', 'Zero-barrier block coding')}</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>{tx('普通电脑流畅 3D 仿真', 'Simulação 3D fluida em PCs escolares', 'Smooth 3D sim on school PCs')}</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>{tx('离线自然人声点读', 'Leitura por voz offline', 'Offline voice read-aloud')}</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>{tx('大屏即时 3D 投屏讲评', 'Revisão instantânea 3D no ecrã', 'Live 3D big-screen review')}</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>{tx('数据不出校隐私保护', 'Dados locais com privacidade', 'Local-first campus privacy')}</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span className="font-semibold text-[#0F172A]">{messages.brand.company} © 2026</span>
          </footer>
        </section>
      </div>
      </main>

      {showAddrModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-black/5">
            <h3 className="text-lg font-black text-[#0F172A]">
              {teacherDesktop
                ? tx('教师主机设置', 'Definições do Servidor Docente', 'Teacher Host Settings')
                : tx('服务器地址设置', 'Endereço do Servidor', 'Server Address Settings')}
            </h3>
            <p className="mt-1 text-sm text-[#475569]">
              {teacherDesktop
                ? tx('学生端通过下方的局域网地址连接这台教师主机。', 'Os postos de aluno ligam-se a este servidor docente usando o endereço LAN abaixo.', 'Student terminals connect to this teacher host using the LAN address below.')
                : tx('可指定校内服务器局域网地址，留空则使用默认地址。', 'Especifica o endereço LAN do servidor escolar, ou deixa vazio para usar o predefinido.', 'Specify the campus server LAN URL, or leave blank to use default.')}
            </p>
            <div className="mt-3 space-y-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]">
              <div>
                {tx('客户端形态：', 'Modo de cliente: ', 'Client mode: ')}
                <span className="font-bold text-[#0F172A]">
                  {desktopMode ? tx('桌面客户端', 'Aplicação Desktop', 'Desktop App') : tx('桌面浏览器', 'Navegador Web', 'Web Browser')}
                </span>
              </div>
              <div className="truncate">
                {tx('当前连接目标：', 'Servidor atual: ', 'Current target: ')}
                <span className="font-mono font-semibold text-[#0F172A]">{getServerBaseUrl() || window.location.origin}</span>
              </div>
              {cacheDir && (
                <div className="truncate" title={cacheDir}>
                  {tx('离线缓存目录：', 'Diretório de cache: ', 'Offline cache dir: ')}
                  <span className="font-mono text-[#334155]">{cacheDir}</span>
                </div>
              )}
            </div>
            {desktopMode && hostStatus?.bundledServerAvailable && (
              <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                {hostStatus.mode === 'host' && (
                  <div className="mt-2 space-y-1 text-[11px] text-[#475569]">
                    <div>
                      {tx('内置服务状态：', 'Serviço integrado: ', 'Bundled server: ')}
                      <span className={hostStatus.running ? 'font-bold text-[#1D5C3B]' : 'font-bold text-[#EA5B18]'}>
                        {hostStatus.running
                          ? tx('运行中（同局域网浏览器与客户端均可连接）', 'Ativo (acessível na rede local)', 'Running (reachable on LAN)')
                          : tx('未运行', 'Parado', 'Stopped')}
                      </span>
                    </div>
                    <div className="truncate">
                      {tx('局域网网页/机位访问：', 'Acesso LAN: ', 'LAN access URL: ')}
                      <span className="font-mono font-semibold text-[#0F172A]">{hostStatus.lanUrl}</span>
                    </div>
                    {hostStatus.firstRunOtp && (
                      <div className="mt-1.5 rounded-lg border border-[#F4C4AC] bg-[#FFF3EC] px-2.5 py-1.5 text-[#9A3412]">
                        {tx('本机首次初始化一次性密码：', 'Código inicial único: ', 'First-run setup OTP: ')}
                        <span className="font-mono font-extrabold select-all">{hostStatus.firstRunOtp}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {desktopMode && autoLaunch?.supported && (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#0F172A]">
                    {tx('开机自动启动', 'Arranque automático', 'Launch at Login')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#475569]">
                    {autoLaunch.openAtLogin
                      ? tx('已开启：Windows 登录后自动打开客户端（免管理员权限）', 'Ativo: inicia automaticamente ao entrar no Windows', 'Enabled: opens automatically on Windows sign-in')
                      : tx('已关闭：仅手动通过桌面图标启动', 'Inativo: iniciar manualmente a partir do ambiente de trabalho', 'Disabled: launch manually from desktop shortcut')}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoLaunch.openAtLogin}
                  disabled={savingAutoLaunch}
                  onClick={() => void handleToggleAutoLaunch()}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition cursor-pointer disabled:opacity-50 ${
                    autoLaunch.openAtLogin ? 'bg-[#1D5C3B]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition ${
                      autoLaunch.openAtLogin ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            )}
            {!teacherDesktop && (
              <input
                type="text"
                value={addrInput}
                onChange={(e) => setAddrInput(e.target.value)}
                placeholder={tx('例如 http://192.168.1.100:8780', 'Ex.: http://192.168.1.100:8780', 'e.g. http://192.168.1.100:8780')}
                className="mt-3 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm outline-none focus:border-[#0E3183] focus:bg-white"
              />
            )}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              {!teacherDesktop && (
                <button
                  type="button"
                  onClick={() => {
                    setAddrInput('');
                    setServerBaseUrl('');
                    setShowAddrModal(false);
                    void discover(true);
                  }}
                  className="rounded-xl border border-[#CBD5E1] px-3.5 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                >
                  {tx('恢复自动发现', 'Deteção automática', 'Auto-discover')}
                </button>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddrModal(false)}
                  className="rounded-xl border border-[#CBD5E1] px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                >
                  {teacherDesktop ? tx('完成', 'Concluído', 'Done') : tx('取消', 'Cancelar', 'Cancel')}
                </button>
                {!teacherDesktop && (
                  <button
                    type="button"
                    onClick={handleSaveAddress}
                    className="yq-btn-action rounded-xl px-4 py-2 text-sm font-bold cursor-pointer"
                  >
                    {tx('保存并连接', 'Guardar e Ligar', 'Save & Connect')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
