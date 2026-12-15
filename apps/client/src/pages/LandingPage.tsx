import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Server,
  Settings2,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { APP_VERSION, formatErrorMessage } from '@yq-edu/shared';
import { apiRequest, getServerBaseUrl, setServerBaseUrl } from '../api/client';
import heroHandsPlate from '../assets/hero-hands-child-v10.png';
import { HeroFloatingCharms, HeroSparkEffect } from '../components/HeroPlayfulAccents';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface DiscoveryInfo {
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
  active_session: {
    session_id: string;
    class_id: string;
    class_code: string;
  } | null;
}

function updateSpotlight(ev: React.PointerEvent<HTMLElement>) {
  if (ev.pointerType === 'touch') return;
  const el = ev.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${(ev.clientX - rect.left).toFixed(1)}px`);
  el.style.setProperty('--my', `${(ev.clientY - rect.top).toFixed(1)}px`);
}

export const LandingPage: React.FC<{
  onSelectRole: (role: 'student' | 'teacher' | 'admin' | 'wizard', discovery: DiscoveryInfo | null) => void;
}> = ({ onSelectRole }) => {
  const [info, setInfo] = useState<DiscoveryInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [switchingSchool, setSwitchingSchool] = useState(false);
  const [showAddrModal, setShowAddrModal] = useState(false);
  const [addrInput, setAddrInput] = useState(getServerBaseUrl());
  const [sparkBurstKey, setSparkBurstKey] = useState(0);
  const heroStageRef = useRef<HTMLDivElement>(null);

  const handleHeroPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === 'touch' || !heroStageRef.current) return;
    const rect = heroStageRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
    heroStageRef.current.style.setProperty('--px', nx.toFixed(3));
    heroStageRef.current.style.setProperty('--py', ny.toFixed(3));
    const dist = Math.hypot(nx, ny);
    heroStageRef.current.style.setProperty('--spark-glow', Math.max(0, 1 - dist * 1.15).toFixed(3));
  };

  const handleHeroPointerLeave = () => {
    if (!heroStageRef.current) return;
    heroStageRef.current.style.setProperty('--px', '0');
    heroStageRef.current.style.setProperty('--py', '0');
    heroStageRef.current.style.setProperty('--spark-glow', '0');
  };

  const handleHeroPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button, a, input')) return;
    setSparkBurstKey((prev) => prev + 1);
  };

  const discover = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      // 若在 Electron 桌面端，先尝试 UDP 局域网广播发现（SV-03）
      const desktop = (window as unknown as { yqDesktop?: { discoverServer: () => Promise<{ url?: string } | null> } }).yqDesktop;
      if (desktop && !getServerBaseUrl()) {
        const found = await desktop.discoverServer();
        if (found?.url) setServerBaseUrl(found.url);
      }
      const res = await apiRequest<DiscoveryInfo & { ok: boolean }>('/api/v1/discovery', {
        allowWhenSimOffline: true,
      });
      setInfo(res);
    } catch {
      setInfo(null);
      setErrorMsg(formatErrorMessage('E101', 'staff'));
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
      setErrorMsg('切换测试学校失败，请检查网络连接后重试');
    } finally {
      setSwitchingSchool(false);
    }
  };

  const schoolOptions = React.useMemo(() => {
    const base = info?.demo_schools?.length ? info.demo_schools : ['香洲区暨大未来小学', '金钟小学'];
    if (info?.school_name && !base.includes(info.school_name)) {
      return [info.school_name, ...base];
    }
    return base;
  }, [info]);

  const needsSetup = info && (!info.setup_completed || !info.has_valid_license);

  return (
    <div className="yq-landing-atmosphere relative flex min-h-screen flex-col overflow-x-hidden text-[#0F172A]">
      {/* 顶部通透液态玻璃导航条：全幅自适应间距并在 2xl 大屏下严格居中对齐主标题 */}
      <header className="yq-reveal-1 relative z-20 flex h-14 w-full shrink-0 items-center justify-between gap-3 px-5 sm:px-8 xl:px-10 2xl:grid 2xl:grid-cols-[1fr_auto_1fr] 2xl:px-12">
        <div className="flex min-w-0 items-center gap-3 2xl:justify-self-start">
          <img
            src={`${import.meta.env.BASE_URL}logo-school.png`}
            alt="YuanQee.AI 元企科技 | 机器人学校"
            className="h-6 w-auto shrink-0 object-contain sm:h-7"
          />
          <span className="hidden h-3.5 w-px shrink-0 bg-[#0F172A]/18 sm:inline-block" />
          <span className="truncate text-xs font-semibold text-[#475569] sm:text-[13px]">
            YQ Arena OS 教育版 · 统一客户端{' '}
            <span className="yq-font-archivo font-bold tabular-nums text-[#0F172A]">v{APP_VERSION}</span>
          </span>
        </div>

        {/* 中央磨砂胶囊能力摘要栏 */}
        <div className="hidden items-center gap-2.5 rounded-full bg-white/50 px-4 py-1.5 text-[11.5px] font-medium text-[#475569] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(255,255,255,0.5),0_8px_20px_-14px_rgba(15,23,42,0.14)] backdrop-blur-md xl:flex 2xl:justify-self-center 2xl:gap-3 2xl:text-xs">
          <span className="font-semibold text-[#0F172A] tabular-nums">6 大 3D 场景 · 48 个单元</span>
          <span className="h-3 w-px bg-[#0F172A]/16" aria-hidden="true" />
          <span>Go2 四足 · SO-101 机械臂 · MicroDuck · 风火轮</span>
          <span className="h-3 w-px bg-[#0F172A]/16" aria-hidden="true" />
          <span className="rounded-full bg-[#E9F5EE]/85 px-2 py-0.5 text-[11px] font-semibold text-[#1D5C3B] shadow-[inset_0_0_0_1px_rgba(29,92,59,0.14)] tabular-nums">
            100% 离线局域网可用
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setAddrInput(getServerBaseUrl());
            setShowAddrModal(true);
          }}
          className="group inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/65 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),inset_0_0_0_1px_rgba(15,23,42,0.1),0_6px_16px_-8px_rgba(15,23,42,0.14)] backdrop-blur-md transition duration-200 hover:bg-[#EA5B18] hover:text-white hover:shadow-[0_8px_18px_-6px_rgba(234,91,24,0.42)] active:scale-[0.98] cursor-pointer 2xl:justify-self-end"
        >
          <Settings2 className="size-3.5 text-[#EA5B18] transition-colors group-hover:text-white" />
          <span>服务器地址设置</span>
        </button>
      </header>

      <main className="relative z-10 flex w-full flex-1 flex-col">
        {/* 首屏核心弹性展示区：严格分层（z-0 最底层光球与轻量微件 -> z-10 标题与无裁切双手 -> z-20 液态玻璃卡片） */}
        <div
          ref={heroStageRef}
          onPointerMove={handleHeroPointerMove}
          onPointerLeave={handleHeroPointerLeave}
          onPointerDown={handleHeroPointerDown}
          className="relative flex flex-col md:min-h-[calc(100dvh-3.5rem)] md:justify-evenly md:pb-2"
        >
          {/* z-0 漂浮科创微件与底层玻璃球视差场 */}
          <HeroFloatingCharms />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-4 z-0 mx-auto h-[265px] w-full max-w-6xl select-none"
          >
            <div className="yq-orb-parallax-a absolute -left-8 -bottom-6 aspect-square size-80 rounded-full bg-[radial-gradient(circle_at_35%_40%,rgba(255,255,255,0.85)_0%,rgba(96,165,250,0.48)_42%,rgba(37,99,235,0.22)_72%,transparent_100%)] blur-2xl" />
            <div className="yq-orb-parallax-b absolute left-[1.5%] -top-3 hidden aspect-square size-36 rounded-full bg-[radial-gradient(circle_at_32%_28%,rgba(255,255,255,0.88),rgba(147,197,253,0.42)_54%,rgba(59,130,246,0.16)_80%,transparent)] shadow-[inset_0_3px_14px_rgba(255,255,255,0.9)] blur-[4px] md:block" />
            <div className="absolute left-1/2 top-1/2 aspect-square size-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(147,197,253,0.38)_0%,rgba(253,186,116,0.34)_52%,transparent_76%)] blur-2xl" />
            <div className="yq-orb-parallax-b absolute -right-8 -bottom-6 aspect-square size-80 rounded-full bg-[radial-gradient(circle_at_60%_55%,rgba(255,255,255,0.78)_0%,rgba(251,146,60,0.54)_42%,rgba(234,91,24,0.32)_72%,transparent_100%)] blur-2xl" />
            <div className="yq-orb-parallax-a absolute right-[1.5%] -bottom-1 hidden aspect-square size-32 rounded-full bg-[radial-gradient(circle_at_36%_30%,rgba(255,255,255,0.85),rgba(253,186,116,0.44)_56%,rgba(234,91,24,0.2)_82%,transparent)] shadow-[inset_0_3px_14px_rgba(255,255,255,0.9)] blur-[4px] md:block" />
          </div>

          {/* ================= 1. 居中主视觉（z-10）：大标题 + 无裁切超宽全幅双臂 ================= */}
          <section className="yq-reveal-2 relative z-10 flex flex-1 flex-col items-center justify-center pt-3 text-center sm:pt-4 lg:pt-5">
            <div className="relative z-20 mx-auto max-w-4xl px-5 md:px-10">
              <h1 className="yq-display-headline text-[clamp(32px,3.8vw,56px)] font-extrabold leading-[1.06] text-[#0F172A]">
                <span>YQ Arena OS</span>{' '}
                <span className="text-[#EA5B18]">教育版</span>
              </h1>
              <p className="mx-auto mt-2 max-w-2xl text-balance text-[13px] font-medium leading-relaxed text-[#475569] sm:text-sm">
                面向中小学科创教室的离线具身智能实训平台。无需外网与独立显卡，全校教学数据安心留在校内。
              </p>

              {/* < xl 视口下在副标题下方展示能力摘要 */}
              <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs font-medium text-[#475569] xl:hidden">
                <span className="font-semibold text-[#0F172A] tabular-nums">6 大 3D 场景 · 48 个单元</span>
                <span className="text-[#94A3B8]" aria-hidden="true">|</span>
                <span>Go2 四足 · SO-101 机械臂 · MicroDuck · 风火轮</span>
                <span className="text-[#94A3B8]" aria-hidden="true">|</span>
                <span className="rounded-full bg-white/85 px-2 py-0.5 font-semibold text-[#1D5C3B] shadow-[inset_0_0_0_1px_rgba(29,92,59,0.14)] tabular-nums">
                  100% 离线局域网可用
                </span>
              </div>
            </div>

            {/* 中心超宽幅双臂视觉舞台：保持完整原比例 w-full h-auto，不裁切任何手指或手腕 */}
            <div className="relative z-10 -mt-3 w-full select-none sm:-mt-8 lg:-mt-14 xl:-mt-[72px] 2xl:-mt-[96px]">
              <div className="yq-hands-mask relative w-full">
                <img
                  src={heroHandsPlate}
                  alt=""
                  aria-hidden="true"
                  className="block w-full h-auto"
                />

                {/* 指尖间隙交互能量脉冲环与暖橙微光 */}
                <HeroSparkEffect sparkBurstKey={sparkBurstKey} />

                {/* 中心纵向星芒刻度线 */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-[49.65%] top-[16%] bottom-[12%] flex -translate-x-1/2 flex-col items-center justify-between"
                >
                  <svg viewBox="0 0 24 24" className="size-3.5 text-[#64748B]/45" fill="currentColor">
                    <path d="M12 0L14.2 9.8L24 12L14.2 14.2L12 24L9.8 14.2L0 12L9.8 9.8Z" />
                  </svg>
                  <span className="my-1 w-px flex-1 bg-gradient-to-b from-[#64748B]/22 via-transparent to-[#64748B]/22" />
                  <svg viewBox="0 0 24 24" className="size-3.5 text-[#64748B]/45" fill="currentColor">
                    <path d="M12 0L14.2 9.8L24 12L14.2 14.2L12 24L9.8 14.2L0 12L9.8 9.8Z" />
                  </svg>
                </div>
              </div>
            </div>
          </section>

          {/* ================= 2. 紧随双臂下方的三张液态磨砂玻璃卡片（z-20 位于最顶层） ================= */}
          <div className="relative z-20 mx-auto -mt-4 w-full max-w-6xl shrink-0 px-5 pb-4 sm:-mt-8 lg:-mt-10 xl:-mt-12 2xl:-mt-16 md:px-10">
            {/* 首次设置向导提示（SV-02 / E109） */}
            {needsSetup && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC]/92 px-5 py-3 backdrop-blur-xs">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="size-5 shrink-0 text-[#EA5B18]" />
                  <div>
                    <div className="text-sm font-bold text-[#9A3412]">服务器尚未完成初始化配置</div>
                    <div className="text-xs text-[#7C2D12]">
                      请实验室管理员使用随箱初始密码完成设置向导，并导入学校授权文件后即可开课。
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectRole('wizard', info)}
                  className="yq-btn-action rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  启动首次设置向导
                </button>
              </div>
            )}

            <section className="yq-reveal-3 relative grid gap-4 md:grid-cols-3 md:gap-5">
              {(
                [
                  {
                    num: '01',
                    role: 'student' as const,
                    title: '学生端（引导模式）',
                    desc: '面向三年级至高中。无需打字，按机位或 4 位班级码入座，用积木编排机器人任务并在 3D 仿真中运行与对比三次结果。',
                    action: '进入学生端',
                    badge: info?.active_session ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/65 px-2.5 py-1 text-[11px] font-bold text-[#1D5C3B] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(29,92,59,0.14)] backdrop-blur-md tabular-nums">
                        <CheckCircle2 className="size-3.5" />
                        正在上课 · 码 {info.active_session.class_code}
                      </span>
                    ) : (
                      <span className="rounded-full bg-white/55 px-2.5 py-1 text-[11px] font-semibold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(255,255,255,0.5)] backdrop-blur-md">
                        等待开课
                      </span>
                    ),
                  },
                  {
                    num: '02',
                    role: 'teacher' as const,
                    title: '教师端（科创档）',
                    desc: '班级花名册与拖拽排座、48 节配套课程与教案、10 分钟轻松备课、实时课堂看板与大屏 3D 投屏讲评、量规评价及档案导出。',
                    action: '教师身份登录',
                    badge: (
                      <span className="rounded-full bg-white/55 px-2.5 py-1 text-[11px] font-semibold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(255,255,255,0.5)] backdrop-blur-md">
                        测试：teacher / teacher123
                      </span>
                    ),
                  },
                  {
                    num: '03',
                    role: 'admin' as const,
                    title: '实验室管理员',
                    desc: '离线授权与课程包管理、系统升级与回滚、机房机位登记、全校数据加密备份与恢复、合规数据清理及一键排障导出。',
                    action: '管理员登录',
                    badge: (
                      <span className="rounded-full bg-white/55 px-2.5 py-1 text-[11px] font-semibold text-[#334155] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(255,255,255,0.5)] backdrop-blur-md">
                        测试：admin / admin123
                      </span>
                    ),
                  },
                ] as const
              ).map((card) => (
                <button
                  key={card.num}
                  type="button"
                  onPointerMove={updateSpotlight}
                  onClick={() => onSelectRole(card.role, info)}
                  className="yq-role-card yq-spotlight-surface group flex flex-col justify-between p-5 text-left lg:p-6 cursor-pointer"
                >
                  <div className="relative z-10">
                    <div className="flex items-start justify-between gap-2">
                      <span className="yq-font-archivo text-[26px] font-bold leading-none tracking-tight text-[#0F172A] tabular-nums transition-colors duration-300 group-hover:text-[#EA5B18] group-focus-visible:text-[#EA5B18]">
                        {card.num}
                      </span>
                      {card.badge}
                    </div>
                    <h2 className="mt-2.5 text-[16px] font-extrabold text-[#0F172A] transition-colors duration-300 group-hover:text-[#EA5B18] group-focus-visible:text-[#EA5B18] lg:text-[17px]">
                      {card.title}
                    </h2>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#334155] lg:text-[13px]">
                      {card.desc}
                    </p>
                  </div>
                  <div className="relative z-10 mt-3.5 flex items-center justify-between pt-1">
                    <span className="text-xs font-bold text-[#1E293B] transition-colors duration-300 group-hover:text-[#EA5B18] group-focus-visible:text-[#EA5B18]">
                      {card.action}
                    </span>
                    <span className="yq-go-btn-wrap mr-1.5 mb-0.5 shrink-0" aria-hidden="true">
                      <span className="yq-go-btn">GO</span>
                    </span>
                  </div>
                </button>
              ))}
            </section>
          </div>
        </div>

      {/* ================= 3. 首屏下方的校内服务器状态栏与核心组件通栏 ================= */}
      <div className="relative z-20 mx-auto w-full max-w-6xl px-5 pb-7 pt-2 md:px-10">
        {/* 校内服务器实时状态条（IF-01 / SV-03） */}
        <section className="yq-reveal-4">
          <div
            onPointerMove={updateSpotlight}
            className="yq-editorial-strip yq-spotlight-surface flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
          >
            <div className="relative z-10 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold tracking-wider text-[#334155]">
                <Server className="size-3.5 text-[#0F172A]" />
                校内服务器
              </span>
              <span className="hidden h-3 w-px bg-[#0F172A]/15 sm:inline-block" aria-hidden="true" />

              {loading ? (
                <span className="text-[#475569]">正在局域网自动发现服务器…</span>
              ) : info ? (
                <>
                  <div className="inline-flex items-center gap-1.5">
                    <Wifi className="size-3.5 shrink-0 text-[#1D5C3B]" />
                    <Select
                      value={info.school_name}
                      disabled={switchingSchool}
                      onValueChange={(val) => void handleSwitchSchool(val)}
                    >
                      <SelectTrigger
                        aria-label="选择测试学校"
                        size="sm"
                        className="rounded-full border border-[#CFE6D8] bg-[#E9F5EE]/90 px-2.5 py-0.5 text-xs font-bold text-[#1D5C3B] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {schoolOptions.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="rounded-full bg-[#EAEFFA] px-2 py-0.5 text-[10px] font-semibold text-[#0E3386]">
                      {switchingSchool ? '切换中…' : '测试可切换'}
                    </span>
                  </div>
                  <span className="text-[#475569] tabular-nums">
                    {info.venue_name} · 序列号 {info.server_serial}
                  </span>
                  <span className="rounded-md bg-white/65 px-2 py-0.5 font-mono font-semibold text-[#0F172A] tabular-nums">
                    v{info.server_version}
                  </span>
                  <span className="text-[#475569]">{info.curriculum_version_label}</span>
                  {errorMsg && <span className="font-medium text-[#EA5B18]">{errorMsg}</span>}
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#EA5B18]">
                    <WifiOff className="size-3.5 shrink-0" />
                    <span>未连接到服务器</span>
                  </span>
                  <span className="text-[#475569]">{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAddrInput(getServerBaseUrl());
                      setShowAddrModal(true);
                    }}
                    className="font-bold text-[#0F172A] underline underline-offset-4 hover:text-[#EA5B18] cursor-pointer"
                  >
                    手工填写服务器地址
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => void discover()}
              className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full bg-white/60 px-3 py-1 text-xs font-bold text-[#1E293B] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_0_0_1px_rgba(15,23,42,0.1)] backdrop-blur-md transition hover:bg-[#EA5B18] hover:text-white active:scale-95 cursor-pointer"
            >
              <RefreshCw className={`size-3 transition-transform ${loading ? 'animate-spin' : ''}`} />
              重新发现
            </button>
          </div>
        </section>

        {/* 底部系统亮点分隔栏 */}
        <section className="yq-reveal-4 mt-5 space-y-2.5">
          <div className="flex items-center gap-3 px-2">
            <span className="h-px flex-1 bg-[#0F172A]/12" aria-hidden="true" />
            <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-[#334155]">
              <Sparkles className="size-3.5 text-[#EA5B18]" />
              <span>系统亮点</span>
            </div>
            <span className="h-px flex-1 bg-[#0F172A]/12" aria-hidden="true" />
          </div>

          <footer className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5 px-2 text-xs text-[#475569]">
            <span>图形积木零门槛编程</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>普通电脑流畅 3D 仿真</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>离线自然人声点读</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>大屏即时 3D 投屏讲评</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span>数据不出校隐私保护</span>
            <span className="hidden text-[#94A3B8] sm:inline" aria-hidden="true">|</span>
            <span className="font-semibold text-[#0F172A]">珠海元企科技有限公司 © 2026</span>
          </footer>
        </section>
      </div>
      </main>

      {/* 手工填写服务器地址弹窗（SV-03 / E101） */}
      {showAddrModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-black/5">
            <h3 className="text-lg font-black text-[#0F172A]">手工设置校内服务器地址</h3>
            <p className="mt-1 text-sm text-[#475569]">
              未能自动连接到校内服务器时，可手动填写服务器局域网地址（留空则自动连接当前地址）。
            </p>
            <input
              type="text"
              value={addrInput}
              onChange={(e) => setAddrInput(e.target.value)}
              placeholder="例如 http://192.168.1.100:8780"
              className="mt-4 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm outline-none focus:border-[#0E3183] focus:bg-white"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddrModal(false)}
                className="rounded-xl border border-[#CBD5E1] px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveAddress}
                className="yq-btn-action rounded-xl px-4 py-2 text-sm font-bold cursor-pointer"
              >
                保存并连接
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
