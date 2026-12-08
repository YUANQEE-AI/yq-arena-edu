import React, { useEffect, useState } from 'react';
import {
  GraduationCap,
  Users,
  ShieldCheck,
  Wifi,
  WifiOff,
  Server,
  RefreshCw,
  Settings2,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { APP_VERSION, formatErrorMessage } from '@yq-edu/shared';
import { apiRequest, getServerBaseUrl, setServerBaseUrl } from '../api/client';

export interface DiscoveryInfo {
  server_serial: string;
  school_name: string;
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

export const LandingPage: React.FC<{
  onSelectRole: (role: 'student' | 'teacher' | 'admin' | 'wizard', discovery: DiscoveryInfo | null) => void;
}> = ({ onSelectRole }) => {
  const [info, setInfo] = useState<DiscoveryInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAddrModal, setShowAddrModal] = useState(false);
  const [addrInput, setAddrInput] = useState(getServerBaseUrl());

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
      setErrorMsg(`E101：${formatErrorMessage('E101', 'staff')}`);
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

  const needsSetup = info && (!info.setup_completed || !info.has_valid_license);

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F4F0] text-[#1B222A]">
      {/* 顶部深炭灰窗体栏 */}
      <header className="flex h-12 items-center justify-between bg-[#252C34] px-5 text-white">
        <div className="flex items-center gap-2.5 text-sm font-semibold">
          <span className="h-2.5 w-2.5 rounded-full bg-[#E65A1C]" />
          <span>YQ Arena OS 教育版 · 统一客户端 v{APP_VERSION}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setAddrInput(getServerBaseUrl());
            setShowAddrModal(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
        >
          <Settings2 className="h-3.5 w-3.5" />
          服务器地址设置
        </button>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-10">
        {/* 品牌主视觉区 */}
        <div className="mb-8 flex flex-col items-start justify-between gap-6 md:flex-row md:items-end">
          <div>
            <div className="mb-4 inline-flex items-center gap-3 rounded-2xl border border-[#DCD9CF] bg-white px-4 py-2.5 shadow-2xs">
              <img src={`${import.meta.env.BASE_URL}logo.png`} alt="YuanQee.AI 元企科技" className="h-8 w-auto object-contain" />
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight text-[#1B222A] md:text-4xl">
              YQ Arena OS 教育版
            </h1>
            <p className="mt-2 max-w-xl text-base text-[#52606D]">
              科创教室 · 引导模式（一期 V1.0）。无需外网与独立显卡，校内预装服务器本地存储全部学生数据。
            </p>
            <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="rounded-full border border-[#DCD9CF] bg-white px-3 py-1 text-[#0E3386]">
                6 大 3D 场景 · 48 个单元
              </span>
              <span className="rounded-full border border-[#DCD9CF] bg-white px-3 py-1 text-[#334155]">
                Go2 四足 · SO-101 机械臂 · MicroDuck · 风火轮
              </span>
              <span className="rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-3 py-1 text-[#1D5C3B]">
                100% 离线局域网可用
              </span>
            </div>
          </div>

          {/* 局域网服务发现状态卡（IF-01 / SV-03） */}
          <div className="w-full max-w-xs rounded-2xl border border-[#DCD9CF] bg-white p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#52606D]">
                <Server className="h-3.5 w-3.5 text-[#0E3386]" />
                校内服务器
              </span>
              <button
                type="button"
                onClick={() => void discover()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E3386] hover:underline cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                重新发现
              </button>
            </div>
            {loading ? (
              <p className="mt-2 text-sm text-[#52606D]">正在局域网自动发现服务器…</p>
            ) : info ? (
              <div className="mt-2 space-y-1">
                <div className="flex items-center gap-1.5 text-sm font-bold text-[#1D5C3B]">
                  <Wifi className="h-4 w-4" />
                  <span>{info.school_name}</span>
                </div>
                <div className="text-xs text-[#52606D]">
                  {info.venue_name} · 序列号 {info.server_serial}
                </div>
                <div className="flex items-center gap-2 pt-1 text-[11px] text-[#616E7C]">
                  <span className="rounded bg-[#EFECE5] px-1.5 py-0.5 font-mono">
                    v{info.server_version}
                  </span>
                  <span>{info.curriculum_version_label}</span>
                </div>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <div className="flex items-center gap-1.5 text-sm font-bold text-[#B83E0A]">
                  <WifiOff className="h-4 w-4" />
                  <span>未连接到服务器</span>
                </div>
                <p className="text-xs text-[#52606D]">{errorMsg}</p>
                <button
                  type="button"
                  onClick={() => {
                    setAddrInput(getServerBaseUrl());
                    setShowAddrModal(true);
                  }}
                  className="text-xs font-semibold text-[#0E3386] underline cursor-pointer"
                >
                  手工填写服务器地址
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 首次设置向导提示（SV-02 / E109） */}
        {needsSetup && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border-2 border-[#E65A1C] bg-[#FDF0E9] px-5 py-4">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-6 w-6 shrink-0 text-[#C2450E]" />
              <div>
                <div className="font-bold text-[#9A3412]">服务器尚未完成首次设置或导入授权（E109）</div>
                <div className="text-sm text-[#7C2D12]">
                  请实验室管理员使用随箱一次性初始密码完成配置向导并导入 Ed25519 离线授权文件后开课。
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSelectRole('wizard', info)}
              className="rounded-xl bg-[#E65A1C] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#C2450E] cursor-pointer"
            >
              启动首次设置向导
            </button>
          </div>
        )}

        {/* 三大身份入口卡片（统一客户端设计） */}
        <div className="grid gap-5 md:grid-cols-3">
          {/* 学生端 */}
          <button
            type="button"
            onClick={() => onSelectRole('student', info)}
            className="group flex flex-col justify-between rounded-2xl border-2 border-[#DCD9CF] bg-white p-6 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-[#0E3386] hover:shadow-md cursor-pointer"
          >
            <div>
              <div className="mb-4 flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EAF0FB] text-[#0E3386]">
                  <GraduationCap className="h-7 w-7" />
                </span>
                {info?.active_session ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E9F5EE] px-2.5 py-1 text-xs font-bold text-[#1D5C3B]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    正在上课 · 码 {info.active_session.class_code}
                  </span>
                ) : (
                  <span className="rounded-full bg-[#EFECE5] px-2.5 py-1 text-xs font-semibold text-[#52606D]">
                    等待开课
                  </span>
                )}
              </div>
              <h2 className="text-xl font-extrabold text-[#1B222A] group-hover:text-[#0E3386]">
                学生端（引导模式）
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#52606D]">
                面向三年级至高中。无需打字，按机位或 4 位班级码入座，用积木编排机器人任务并在 3D 仿真中运行与对比三次结果。
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-[#EFECE5] pt-4 text-sm font-bold text-[#0E3386]">
              <span>进入学生端</span>
              <span className="transition group-hover:translate-x-1">→</span>
            </div>
          </button>

          {/* 教师端 */}
          <button
            type="button"
            onClick={() => onSelectRole('teacher', info)}
            className="group flex flex-col justify-between rounded-2xl border-2 border-[#DCD9CF] bg-white p-6 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-[#0E3386] hover:shadow-md cursor-pointer"
          >
            <div>
              <div className="mb-4 flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#FDF0E9] text-[#C2450E]">
                  <Users className="h-7 w-7" />
                </span>
                <span className="rounded-full bg-[#EFECE5] px-2.5 py-1 text-xs font-semibold text-[#52606D]">
                  演示：teacher / teacher123
                </span>
              </div>
              <h2 className="text-xl font-extrabold text-[#1B222A] group-hover:text-[#0E3386]">
                教师端（科创档）
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#52606D]">
                班级花名册与拖拽座次表、48 单元课程库、10 分钟快速备课、实时课堂看板与无视频流 3D 投屏重放、量规评价与档案导出。
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-[#EFECE5] pt-4 text-sm font-bold text-[#0E3386]">
              <span>教师身份登录</span>
              <span className="transition group-hover:translate-x-1">→</span>
            </div>
          </button>

          {/* 实验室管理员 */}
          <button
            type="button"
            onClick={() => onSelectRole('admin', info)}
            className="group flex flex-col justify-between rounded-2xl border-2 border-[#DCD9CF] bg-white p-6 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-[#252C34] hover:shadow-md cursor-pointer"
          >
            <div>
              <div className="mb-4 flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EFECE5] text-[#252C34]">
                  <ShieldCheck className="h-7 w-7" />
                </span>
                <span className="rounded-full bg-[#EFECE5] px-2.5 py-1 text-xs font-semibold text-[#52606D]">
                  演示：admin / admin123
                </span>
              </div>
              <h2 className="text-xl font-extrabold text-[#1B222A]">
                实验室管理员
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#52606D]">
                Ed25519 离线授权与课程包导入、更新回滚、机位 MAC 登记、AES-256 加密备份恢复、按学号彻底删除与脱敏诊断包导出。
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-[#EFECE5] pt-4 text-sm font-bold text-[#252C34]">
              <span>管理员登录</span>
              <span className="transition group-hover:translate-x-1">→</span>
            </div>
          </button>
        </div>

        {/* 底部合规与能力摘要条 */}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2DFD5] bg-[#EFECE5]/70 px-4 py-3 text-xs text-[#52606D]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1 font-semibold text-[#1B222A]">
              <Sparkles className="h-3.5 w-3.5 text-[#0E3386]" />
              核心组件
            </span>
            <span>Google Blockly（Apache-2.0）</span>
            <span>Three.js 3D 轻量渲染（MIT）</span>
            <span>50Hz 确定性仿真内核（预留 MuJoCo 抽象层）</span>
            <span>本地离线语音点读</span>
            <span>学生机零姓名缓存</span>
          </div>
          <span className="font-medium">珠海元企科技有限公司 © 2026</span>
        </div>
      </main>

      {/* 手工填写服务器地址弹窗（SV-03 / E101） */}
      {showAddrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#DCD9CF] bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#1B222A]">手工设置校内服务器地址</h3>
            <p className="mt-1 text-sm text-[#52606D]">
              同网段自动发现失败（E101）时，可填写预装服务器局域网地址（留空表示使用当前同源服务）。
            </p>
            <input
              type="text"
              value={addrInput}
              onChange={(e) => setAddrInput(e.target.value)}
              placeholder="例如 http://192.168.1.100:8780"
              className="mt-4 w-full rounded-xl border border-[#DCD9CF] px-3.5 py-2.5 text-sm outline-none focus:border-[#0E3386]"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddrModal(false)}
                className="rounded-xl border border-[#DCD9CF] px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#EFECE5] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveAddress}
                className="rounded-xl bg-[#0E3386] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0A2666] cursor-pointer"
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
