import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION,
  programToPythonLines,
  type Program,
  type SeatDashboardItem,
  type TaskDescription,
} from '@yq-edu/shared';
import { LightweightKinematicBackend, type SceneDefinition } from '@yq-edu/sim-engine';
import {
  Activity,
  Award,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  Hand,
  LogOut,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Rocket,
  Sparkles,
  Trophy,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  apiRequest,
  getAuthToken,
  openClassroomWebSocket,
  setAuthToken,
} from '../api/client';
import { SimViewport3D, type CameraMode } from '../sim3d/SimViewport3D';

interface FeaturedRun {
  run_id: string;
  seat_no: number;
  display_names: string[];
  duration_s: number;
  auto_score: number;
  started_at: string;
  program: Program;
  params: Record<string, number>;
  seed: number;
}

interface ShowcaseLiveResponse {
  ok: boolean;
  school_name: string;
  venue_name: string;
  seat_capacity: number;
  watermark_text?: string | null;
  license_type?: string;
  session: {
    session_id: string;
    class_name: string;
    grade: string;
    plan_title: string;
    class_code: string;
    unit_id: string;
    unit_title: string;
    curriculum_standards: string[];
    gd_2plus1_grade: string;
    competition_tags: string[];
    paused: boolean;
  } | null;
  task?: TaskDescription;
  scene?: SceneDefinition;
  seats: SeatDashboardItem[];
  kpis: {
    online_count: number;
    active_count: number;
    seat_capacity: number;
    completed_count: number;
    completion_rate_pct: number;
    avg_duration_s: number | null;
    fastest_duration_s: number | null;
    fastest_seat_no: number | null;
    help_count: number;
  };
  featured_runs: FeaturedRun[];
}

interface SeatReplayResponse {
  ok: boolean;
  seat_no: number;
  display_names: string[];
  task: TaskDescription;
  scene: SceneDefinition;
  selected_run: {
    run_id: string;
    duration_s: number;
    auto_score: number;
    started_at: string;
    outcome: string;
    program: Program;
    params: Record<string, number>;
    seed: number;
  } | null;
  work: {
    program: Program;
    params: Record<string, number>;
    status: string;
  } | null;
}

interface CelebrationEvent {
  id: string;
  seat_no: number;
  display_names: string[];
  duration_s: number;
  auto_score: number;
  unit_title: string;
  at: number;
}

const SHOWCASE_TOKEN_KEY = 'yq_showcase_token';

function extractShowcaseToken(): string | null {
  try {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const params = new URLSearchParams(hash.slice(qIdx + 1));
      const st = params.get('st') || params.get('token');
      if (st) {
        sessionStorage.setItem(SHOWCASE_TOKEN_KEY, st);
        // Strip token from visible URL on the 86" classroom screen
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/showcase`);
        return st;
      }
    }
  } catch {
    // ignore
  }
  return (
    sessionStorage.getItem(SHOWCASE_TOKEN_KEY) ||
    getAuthToken('teacher') ||
    getAuthToken('admin') ||
    null
  );
}

type HeatVisual = 'idle' | 'coding' | 'running' | 'completed' | 'help';

function classifySeatHeat(seat: SeatDashboardItem): HeatVisual {
  if (seat.help_active) return 'help';
  if (seat.status === 'running') return 'running';
  if (seat.best_outcome === 'completed' || seat.status === 'completed' || seat.status === 'submitted') {
    return 'completed';
  }
  if (seat.online || seat.status === 'editing' || seat.status === 'returned' || seat.run_count > 0) {
    return 'coding';
  }
  return 'idle';
}

const HEAT_STYLE: Record<HeatVisual, { tile: string; dot: string; label: string; badge: string }> = {
  idle: {
    tile: 'border-[#1E2C33] bg-[#111A1F] text-slate-400 hover:border-slate-500/70',
    dot: 'bg-slate-600',
    label: '未开始',
    badge: 'text-slate-500',
  },
  coding: {
    tile: 'border-sky-500/45 bg-sky-950/35 text-sky-100 hover:border-sky-400',
    dot: 'bg-sky-400',
    label: '编程调试',
    badge: 'text-sky-300',
  },
  running: {
    tile: 'border-[#EA5B18] bg-[#EA5B18]/20 text-orange-50 shadow-[0_0_16px_rgba(234,91,24,0.28)]',
    dot: 'bg-[#EA5B18] animate-pulse',
    label: '3D 运行中',
    badge: 'text-[#FF8C55]',
  },
  completed: {
    tile: 'border-emerald-500/60 bg-emerald-950/40 text-emerald-50 hover:border-emerald-400',
    dot: 'bg-emerald-400',
    label: '挑战成功',
    badge: 'text-emerald-300',
  },
  help: {
    tile: 'border-red-500 bg-red-950/60 text-red-50 animate-pulse shadow-[0_0_18px_rgba(239,68,68,0.45)]',
    dot: 'bg-red-500 animate-ping',
    label: '举手求助',
    badge: 'text-red-300',
  },
};

export const ShowcaseDashboard: React.FC<{ onGoHome: () => void }> = ({ onGoHome }) => {
  const [token, setToken] = useState<string | null>(() => extractShowcaseToken());
  const [loginUser, setLoginUser] = useState('teacher');
  const [loginPass, setLoginPass] = useState('YqEdu2026!');
  const [loginErr, setLoginErr] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [data, setData] = useState<ShowcaseLiveResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [clockText, setClockText] = useState(() => new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Auto-rotation & pinned seat replay state
  const [autoRotateIdx, setAutoRotateIdx] = useState(0);
  const [pinnedSeatNo, setPinnedSeatNo] = useState<number | null>(null);
  const [pinnedReplay, setPinnedReplay] = useState<SeatReplayResponse | null>(null);
  const [pinnedLoading, setPinnedLoading] = useState(false);

  // 3D Playback controls
  const [replayPlaying, setReplayPlaying] = useState(true);
  const [replaySpeed, setReplaySpeed] = useState<number>(2.5);
  const [replayT, setReplayT] = useState(0);
  const [cameraMode, setCameraMode] = useState<CameraMode>('follow');

  // Celebrations ticker
  const [celebrations, setCelebrations] = useState<CelebrationEvent[]>([]);
  const [glowSeats, setGlowSeats] = useState<Record<number, number>>({});

  const sessionIdRef = useRef<string | null>(null);
  sessionIdRef.current = data?.session?.session_id ?? null;

  useEffect(() => {
    const t = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      const now = Date.now();
      setGlowSeats((prev) => {
        const next: Record<number, number> = {};
        let changed = false;
        for (const [k, exp] of Object.entries(prev)) {
          if (exp > now) next[Number(k)] = exp;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const fetchLive = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiRequest<ShowcaseLiveResponse>('/api/v1/showcase/live', {
        tokenOverride: token,
      });
      setData(res);
      setLoadError('');
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        sessionStorage.removeItem(SHOWCASE_TOKEN_KEY);
        setToken(null);
        setLoadError('展示授权已失效，请重新验证教师或管理员身份。');
      } else {
        setLoadError(err instanceof Error ? err.message : '无法获取大屏实时数据');
      }
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void fetchLive();
    const timer = window.setInterval(() => void fetchLive(), 10000);
    return () => window.clearInterval(timer);
  }, [token, fetchLive]);

  // Connect live WebSocket for instant heatmap & celebration updates
  useEffect(() => {
    if (!token) return;
    const conn = openClassroomWebSocket({
      role: 'showcase',
      tokenOverride: token,
      sessionId: data?.session?.session_id,
      onStatusChange: setWsConnected,
      onMessage: (msg) => {
        const ev = String(msg.event ?? '');
        if (ev === 'dashboard_refresh' || ev === 'session_ended' || ev === 'session_paused' || ev === 'unit_changed') {
          void fetchLive();
        } else if (ev === 'showcase_celebration') {
          const seatNo = Number(msg.seat_no ?? 0);
          const item: CelebrationEvent = {
            id: `cel_${Date.now()}_${seatNo}`,
            seat_no: seatNo,
            display_names: Array.isArray(msg.display_names) ? msg.display_names.map(String) : [`${String(seatNo).padStart(2, '0')} 号座`],
            duration_s: Number(msg.duration_s ?? 0),
            auto_score: Number(msg.auto_score ?? 100),
            unit_title: String(msg.unit_title ?? ''),
            at: Date.now(),
          };
          setCelebrations((prev) => [item, ...prev].slice(0, 6));
          if (seatNo > 0) {
            setGlowSeats((prev) => ({ ...prev, [seatNo]: Date.now() + 9000 }));
          }
          void fetchLive();
        }
      },
    });
    return () => conn.close();
  }, [token, data?.session?.session_id, fetchLive]);

  // Auto-rotate featured completed runs every 12 seconds when no seat is pinned
  useEffect(() => {
    const count = data?.featured_runs?.length ?? 0;
    if (pinnedSeatNo !== null || count <= 1) return;
    const timer = window.setInterval(() => {
      setAutoRotateIdx((prev) => (prev + 1) % count);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [pinnedSeatNo, data?.featured_runs?.length]);

  const handleSelectSeat = async (seatNo: number) => {
    if (!token || !data?.session) return;
    if (pinnedSeatNo === seatNo) {
      setPinnedSeatNo(null);
      setPinnedReplay(null);
      return;
    }
    setPinnedSeatNo(seatNo);
    setPinnedLoading(true);
    setReplayT(0);
    try {
      const res = await apiRequest<SeatReplayResponse>(
        `/api/v1/sessions/${data.session.session_id}/replay?seat_no=${seatNo}`,
        { tokenOverride: token },
      );
      setPinnedReplay(res);
    } catch {
      setPinnedReplay(null);
    } finally {
      setPinnedLoading(false);
    }
  };

  // Resolve active 3D showcase subject (pinned seat replay OR rotating featured completed run)
  const activeSubject = useMemo(() => {
    if (!data?.session || !data.task || !data.scene) return null;
    if (pinnedSeatNo !== null) {
      if (pinnedReplay?.selected_run) {
        return {
          key: `pin_${pinnedReplay.selected_run.run_id}`,
          seatNo: pinnedReplay.seat_no,
          displayNames: pinnedReplay.display_names,
          durationS: pinnedReplay.selected_run.duration_s,
          autoScore: pinnedReplay.selected_run.auto_score,
          outcome: pinnedReplay.selected_run.outcome,
          program: pinnedReplay.selected_run.program,
          params: pinnedReplay.selected_run.params,
          seed: pinnedReplay.selected_run.seed,
          task: pinnedReplay.task,
          scene: pinnedReplay.scene,
          isPinned: true,
        };
      }
      if (pinnedReplay?.work) {
        return {
          key: `pin_work_${pinnedReplay.seat_no}`,
          seatNo: pinnedReplay.seat_no,
          displayNames: pinnedReplay.display_names,
          durationS: null as number | null,
          autoScore: null as number | null,
          outcome: pinnedReplay.work.status,
          program: pinnedReplay.work.program,
          params: pinnedReplay.work.params,
          seed: 42,
          task: pinnedReplay.task,
          scene: pinnedReplay.scene,
          isPinned: true,
        };
      }
      const seatRow = data.seats.find((s) => s.seat_no === pinnedSeatNo);
      return {
        key: `pin_empty_${pinnedSeatNo}`,
        seatNo: pinnedSeatNo,
        displayNames: seatRow?.display_names ?? [`${String(pinnedSeatNo).padStart(2, '0')} 号座`],
        durationS: null as number | null,
        autoScore: null as number | null,
        outcome: seatRow?.status ?? 'idle',
        program: null as Program | null,
        params: {} as Record<string, number>,
        seed: 42,
        task: data.task,
        scene: data.scene,
        isPinned: true,
      };
    }

    const runs = data.featured_runs ?? [];
    if (runs.length > 0) {
      const r = runs[autoRotateIdx % runs.length];
      return {
        key: `feat_${r.run_id}`,
        seatNo: r.seat_no,
        displayNames: r.display_names,
        durationS: r.duration_s,
        autoScore: r.auto_score,
        outcome: 'completed',
        program: r.program,
        params: r.params,
        seed: r.seed,
        task: data.task,
        scene: data.scene,
        isPinned: false,
      };
    }

    return {
      key: `standby_${data.session.unit_id}`,
      seatNo: null as number | null,
      displayNames: [] as string[],
      durationS: null as number | null,
      autoScore: null as number | null,
      outcome: 'standby',
      program: null as Program | null,
      params: {} as Record<string, number>,
      seed: 42,
      task: data.task,
      scene: data.scene,
      isPinned: false,
    };
  }, [data, pinnedSeatNo, pinnedReplay, autoRotateIdx]);

  // Execute deterministic 3D trajectory locally (Zero video bandwidth!)
  const simResult = useMemo(() => {
    if (!activeSubject?.program) return null;
    try {
      const backend = new LightweightKinematicBackend();
      backend.loadScene(activeSubject.scene, activeSubject.task.scene.anchors);
      return backend.executeProgram(activeSubject.task, activeSubject.program, activeSubject.params, {
        seed: activeSubject.seed,
      });
    } catch {
      return null;
    }
  }, [activeSubject?.key]);

  useEffect(() => {
    setReplayT(0);
  }, [activeSubject?.key]);

  useEffect(() => {
    if (!simResult || !replayPlaying) return;
    let last = performance.now();
    let raf = 0;
    const dur = Math.max(1, simResult.durationS);
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setReplayT((prev) => {
        const next = prev + dt * replaySpeed;
        return next > dur + 0.8 ? 0 : next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [simResult, replayPlaying, replaySpeed]);

  const pythonPreview = useMemo(() => {
    if (!activeSubject?.program) return [];
    return programToPythonLines(activeSubject.program, activeSubject.params).slice(0, 6);
  }, [activeSubject?.key]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginErr('');
    try {
      const res = await apiRequest<{ ok: boolean; token: string; user: { role: string } }>('/api/v1/auth/login', {
        method: 'POST',
        body: { username: loginUser.trim(), password: loginPass },
      });
      sessionStorage.setItem(SHOWCASE_TOKEN_KEY, res.token);
      if (res.user.role === 'teacher' || res.user.role === 'admin') {
        setAuthToken(res.user.role, res.token);
      }
      setToken(res.token);
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : '登录失败，请确认教师或管理员账号密码');
    } finally {
      setLoggingIn(false);
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore if browser disallows
    }
  };

  // Unauthenticated obsidian unlock gate
  if (!token) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0C1316] p-6 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-[#1E2C33] bg-[#131D22] p-8 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EA5B18] text-white shadow-lg shadow-[#EA5B18]/30">
              <Rocket className="h-6 w-6" />
            </div>
            <div>
              <div className="text-xs font-semibold tracking-widest text-[#EA5B18] uppercase">
                YQ ARENA OS · v{APP_VERSION}
              </div>
              <h1 className="text-xl font-black text-white">45 席教室大屏展演模式</h1>
            </div>
          </div>
          <p className="mb-5 text-sm text-slate-400">
            请使用教师端或管理员账号验证身份，即可投屏至 86 寸教室大屏实时展示 45 席进度热力图与 3D 具身仿真轨迹。
          </p>
          {loginErr && (
            <div className="mb-4 rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-sm text-red-200">
              {loginErr}
            </div>
          )}
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">教师 / 管理员账号</label>
              <input
                type="text"
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                className="w-full rounded-xl border border-[#24343D] bg-[#0C1316] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#EA5B18]"
                placeholder="teacher"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">密码</label>
              <input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                className="w-full rounded-xl border border-[#24343D] bg-[#0C1316] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#EA5B18]"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-xl bg-[#EA5B18] py-3 text-sm font-bold text-white shadow-lg shadow-[#EA5B18]/25 transition hover:bg-[#F46B2B] disabled:opacity-50 cursor-pointer"
            >
              {loggingIn ? '正在验证并连接课堂...' : '进入大屏展演模式'}
            </button>
          </form>
          <button
            type="button"
            onClick={onGoHome}
            className="mt-4 w-full rounded-xl border border-[#1E2C33] py-2.5 text-xs font-semibold text-slate-400 hover:bg-[#1A262D] hover:text-white cursor-pointer"
          >
            返回平台首页
          </button>
        </div>
      </div>
    );
  }

  const seats = data?.seats ?? [];
  const seatCapacity = data?.seat_capacity ?? 45;
  const gridColsClass = seatCapacity <= 45 ? 'grid-cols-9' : seatCapacity <= 60 ? 'grid-cols-10' : 'grid-cols-12';
  const latestCelebration = celebrations[0] ?? null;

  return (
    <div
      data-testid="showcase-dashboard"
      className="flex h-screen w-screen flex-col overflow-hidden bg-[#0C1316] text-slate-100 select-none"
    >
      {/* Top 16:9 Broadcast Header */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[#1E2C33] bg-[#10191E] px-5 py-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EA5B18] text-white shadow-lg shadow-[#EA5B18]/30">
            <Cpu className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-lg font-black tracking-tight text-white">
                {data?.school_name || 'YQ Arena OS 具身智能教育实训平台'}
              </span>
              {data?.venue_name && (
                <span className="rounded-md border border-[#EA5B18]/40 bg-[#EA5B18]/15 px-2 py-0.5 text-xs font-bold text-[#FF8C55]">
                  {data.venue_name}
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  wsConnected
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                }`}
              >
                {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                {wsConnected ? 'LIVE 实时同步' : '重连中'}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              {data?.session ? (
                <>
                  <span className="font-semibold text-slate-200">
                    {data.session.class_name} · {data.session.unit_title}
                  </span>
                  <span className="rounded bg-[#1B2830] px-1.5 py-0.5 font-mono text-[11px] text-[#FF8C55]">
                    课堂码 {data.session.class_code}
                  </span>
                  {data.session.gd_2plus1_grade && (
                    <span className="rounded bg-emerald-950/60 px-1.5 py-0.5 text-[11px] text-emerald-300 ring-1 ring-emerald-500/30">
                      {data.session.gd_2plus1_grade}
                    </span>
                  )}
                  {data.session.curriculum_standards.slice(0, 1).map((tag) => (
                    <span
                      key={tag}
                      className="hidden rounded bg-sky-950/60 px-1.5 py-0.5 text-[11px] text-sky-300 ring-1 ring-sky-500/30 xl:inline"
                    >
                      {tag}
                    </span>
                  ))}
                </>
              ) : (
                <span>等待教师发起课堂 · {seatCapacity} 席教室实训大屏待命中</span>
              )}
            </div>
          </div>
        </div>

        {/* 4 Giant KPIs */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="rounded-xl border border-[#1E2C33] bg-[#0C1316] px-3.5 py-1.5 text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-400">
              <Users className="h-3 w-3 text-sky-400" />
              在线席位
            </div>
            <div className="font-mono text-xl font-black text-white tabular-nums">
              {data?.kpis.online_count ?? 0}
              <span className="text-xs font-semibold text-slate-500">/{seatCapacity}</span>
            </div>
          </div>
          <div className="rounded-xl border border-[#EA5B18]/45 bg-[#EA5B18]/12 px-3.5 py-1.5 text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-semibold text-[#FF9B6A]">
              <CheckCircle2 className="h-3 w-3" />
              任务达成率
            </div>
            <div className="font-mono text-xl font-black text-[#FF7838] tabular-nums">
              {data?.kpis.completion_rate_pct ?? 0}%
            </div>
          </div>
          <div className="rounded-xl border border-[#1E2C33] bg-[#0C1316] px-3.5 py-1.5 text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-400">
              <Clock className="h-3 w-3 text-emerald-400" />
              全班均时
            </div>
            <div className="font-mono text-xl font-black text-emerald-300 tabular-nums">
              {data?.kpis.avg_duration_s !== null && data?.kpis.avg_duration_s !== undefined
                ? `${data.kpis.avg_duration_s}s`
                : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-3.5 py-1.5 text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-semibold text-amber-300">
              <Trophy className="h-3 w-3" />
              最快纪录
            </div>
            <div className="font-mono text-xl font-black text-amber-300 tabular-nums">
              {data?.kpis.fastest_duration_s !== null && data?.kpis.fastest_duration_s !== undefined
                ? `${data.kpis.fastest_duration_s}s`
                : '—'}
              {data?.kpis.fastest_seat_no ? (
                <span className="ml-1 text-xs font-bold text-amber-200">
                  #{String(data.kpis.fastest_seat_no).padStart(2, '0')}
                </span>
              ) : null}
            </div>
          </div>

          <div className="ml-1 flex flex-col items-end gap-1 border-l border-[#1E2C33] pl-3">
            <div className="font-mono text-sm font-bold text-slate-300 tabular-nums">{clockText}</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void fetchLive()}
                className="rounded-lg border border-[#24343D] bg-[#131D22] p-1.5 text-slate-300 hover:border-[#EA5B18] hover:text-white cursor-pointer"
                title="立即刷新"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="rounded-lg border border-[#24343D] bg-[#131D22] p-1.5 text-slate-300 hover:border-[#EA5B18] hover:text-white cursor-pointer"
                title={isFullscreen ? '退出全屏' : '全屏展演'}
              >
                {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={onGoHome}
                className="rounded-lg border border-[#24343D] bg-[#131D22] p-1.5 text-slate-400 hover:border-red-500/60 hover:text-red-300 cursor-pointer"
                title="退出大屏展演"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Celebration Ticker Bar */}
      {latestCelebration && (
        <div
          data-testid="showcase-celebration-bar"
          className="flex shrink-0 items-center justify-between border-b border-[#EA5B18]/40 bg-gradient-to-r from-[#EA5B18]/25 via-[#EA5B18]/15 to-emerald-500/15 px-5 py-1.5 text-sm"
        >
          <div className="flex items-center gap-2 font-bold text-orange-100">
            <Sparkles className="h-4 w-4 text-[#FF8C55]" />
            <span>
              恭喜 {String(latestCelebration.seat_no).padStart(2, '0')} 号座（
              {latestCelebration.display_names.join(' / ')}）挑战成功！用时{' '}
              <strong className="font-mono text-[#FF8C55]">{latestCelebration.duration_s} 秒</strong> · 自动评分{' '}
              <strong className="font-mono text-emerald-300">{latestCelebration.auto_score} 分</strong>
            </span>
          </div>
          <div className="text-xs text-slate-300">
            最新播报 · 共 {celebrations.length} 条实时捷报
          </div>
        </div>
      )}

      {loadError && (
        <div className="shrink-0 bg-red-950/70 px-5 py-2 text-xs font-semibold text-red-200">{loadError}</div>
      )}

      {/* Main Split Stage */}
      {!data?.session ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-5 p-8 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-[#EA5B18]/40 bg-[#EA5B18]/15 text-[#EA5B18] shadow-2xl shadow-[#EA5B18]/20">
            <Activity className="h-10 w-10" />
          </div>
          <div>
            <h2 className="text-3xl font-black text-white">等待教师开启本节实训课堂</h2>
            <p className="mt-2 max-w-xl text-sm text-slate-400">
              当前教室已就绪（支持 {seatCapacity} 席并发同屏展演）。教师在工作台点击「开始上课」后，本大屏将自动切换为 45 席实时热力墙与 3D 轨迹展播，无需手动刷新。
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="rounded-full border border-[#1E2C33] bg-[#131D22] px-3 py-1.5">
              零视频流占用 · WebGL 实时轨迹重建
            </span>
            <span className="rounded-full border border-[#1E2C33] bg-[#131D22] px-3 py-1.5">
              局域网离线闭环 · YQ Arena OS v{APP_VERSION}
            </span>
          </div>
        </main>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-12 gap-4 p-4">
          {/* Left Panel: 45-Seat Real-Time Heatmap Wall */}
          <section className="col-span-7 flex min-h-0 flex-col rounded-2xl border border-[#1E2C33] bg-[#111A1F] p-4">
            <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-white">
                  全班 {seats.length} 席实时进度热力矩阵
                </h2>
                <span className="rounded-md bg-[#1B2830] px-2 py-0.5 text-xs font-semibold text-slate-300">
                  点击任意座位即可在大屏右侧放大查看 3D 轨迹
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
                {(['idle', 'coding', 'running', 'completed', 'help'] as HeatVisual[]).map((k) => (
                  <span key={k} className="inline-flex items-center gap-1.5 text-slate-300">
                    <span className={`h-2.5 w-2.5 rounded-full ${HEAT_STYLE[k].dot}`} />
                    {HEAT_STYLE[k].label}
                  </span>
                ))}
              </div>
            </div>

            <div className={`grid min-h-0 flex-1 ${gridColsClass} gap-2 overflow-y-auto pr-0.5`}>
              {seats.map((seat) => {
                const heat = classifySeatHeat(seat);
                const st = HEAT_STYLE[heat];
                const isSelected = activeSubject?.seatNo === seat.seat_no;
                const isGlowing = Boolean(glowSeats[seat.seat_no]);
                const studentLabel = seat.display_names.length
                  ? seat.display_names.join('/')
                  : seat.online
                    ? '已入座'
                    : '空席';
                return (
                  <button
                    key={seat.seat_no}
                    type="button"
                    data-testid={`showcase-seat-${seat.seat_no}`}
                    onClick={() => void handleSelectSeat(seat.seat_no)}
                    className={`relative flex flex-col justify-between rounded-xl border p-2 text-left transition cursor-pointer ${st.tile} ${
                      isSelected ? 'ring-2 ring-[#EA5B18] ring-offset-1 ring-offset-[#0C1316]' : ''
                    } ${isGlowing ? 'ring-2 ring-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.5)]' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-sm font-black leading-none">
                        {String(seat.seat_no).padStart(2, '0')}
                      </span>
                      <span className={`h-2 w-2 shrink-0 rounded-full ${st.dot}`} />
                    </div>
                    <div className="my-1 truncate text-[11px] font-semibold leading-tight opacity-95">
                      {studentLabel}
                    </div>
                    <div className={`flex items-center justify-between text-[10px] font-mono ${st.badge}`}>
                      {heat === 'help' ? (
                        <span className="inline-flex items-center gap-0.5 font-bold text-red-300">
                          <Hand className="h-2.5 w-2.5" />
                          求助
                        </span>
                      ) : seat.best_duration_s !== null ? (
                        <span className="font-bold">{seat.best_duration_s}s</span>
                      ) : seat.run_count > 0 ? (
                        <span>{seat.run_count}次</span>
                      ) : (
                        <span>—</span>
                      )}
                      {seat.status === 'submitted' && (
                        <span className="rounded bg-emerald-500/20 px-1 text-[9px] text-emerald-200">交</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Bottom Summary Bar */}
            <div className="mt-3 flex shrink-0 items-center justify-between border-t border-[#1E2C33] pt-2.5 text-xs text-slate-400">
              <div className="flex items-center gap-4">
                <span>
                  已完成：<strong className="font-mono text-emerald-300">{data.kpis.completed_count}</strong> 席
                </span>
                <span>
                  举手求助：<strong className="font-mono text-red-300">{data.kpis.help_count}</strong> 席
                </span>
                <span>
                  精彩通关池：<strong className="font-mono text-[#FF8C55]">{data.featured_runs.length}</strong> 条轨迹轮播
                </span>
              </div>
              {data.session.paused && (
                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-bold text-amber-300">
                  教师已暂停全班操作
                </span>
              )}
            </div>
          </section>

          {/* Right Panel: Live 3D Trajectory Auto-Rotating Stage */}
          <section className="col-span-5 flex min-h-0 flex-col rounded-2xl border border-[#1E2C33] bg-[#111A1F] p-4">
            <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#EA5B18]/20 px-2 py-0.5 text-[11px] font-bold text-[#FF8C55]">
                    <Eye className="h-3 w-3" />
                    {activeSubject?.isPinned ? '锁定聚焦视角' : '3D 优秀轨迹轮播'}
                  </span>
                  {activeSubject?.seatNo !== null && activeSubject?.seatNo !== undefined && (
                    <span className="truncate text-sm font-black text-white">
                      {String(activeSubject.seatNo).padStart(2, '0')} 号座 · {activeSubject.displayNames.join(' / ')}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-400">
                  {activeSubject?.durationS !== null && activeSubject?.durationS !== undefined ? (
                    <span>
                      通关用时 <strong className="font-mono text-emerald-300">{activeSubject.durationS}s</strong> ·
                      评分 <strong className="font-mono text-[#FF8C55]">{activeSubject.autoScore ?? 100}</strong>
                    </span>
                  ) : pinnedLoading ? (
                    <span>正在加载该座位最新 3D 轨迹...</span>
                  ) : (
                    <span>基于参数与积木程序本机 3D 实时重建（零视频流带宽）</span>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {pinnedSeatNo !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedSeatNo(null);
                      setPinnedReplay(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#EA5B18]/50 bg-[#EA5B18]/15 px-2.5 py-1 text-xs font-bold text-[#FF8C55] hover:bg-[#EA5B18] hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    恢复轮播
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setReplayPlaying((p) => !p)}
                  className="rounded-lg border border-[#24343D] bg-[#0C1316] p-1.5 text-slate-200 hover:border-[#EA5B18] cursor-pointer"
                  title={replayPlaying ? '暂停重放' : '继续重放'}
                >
                  {replayPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setReplaySpeed((s) => (s === 1 ? 2.5 : s === 2.5 ? 4 : 1))}
                  className="rounded-lg border border-[#24343D] bg-[#0C1316] px-2 py-1 font-mono text-xs font-bold text-slate-200 hover:border-[#EA5B18] cursor-pointer"
                  title="切换倍速"
                >
                  {replaySpeed}x
                </button>
              </div>
            </div>

            {/* 3D WebGL Viewport */}
            <div className="relative min-h-[260px] flex-1 overflow-hidden rounded-xl border border-[#24343D] bg-[#080D10]">
              {activeSubject?.scene && activeSubject.task ? (
                <SimViewport3D
                  scene={activeSubject.scene}
                  taskAnchors={activeSubject.task.scene.anchors}
                  modelId={activeSubject.task.robot.model_id}
                  frames={simResult?.frames ?? []}
                  currentTime={replayT}
                  totalDurationS={simResult?.durationS ?? 0}
                  isPlaying={replayPlaying && Boolean(simResult)}
                  collisionPos={simResult?.collisionPos ?? null}
                  cameraMode={cameraMode}
                  onCameraModeChange={setCameraMode}
                  showCameraControls
                  activeOverlayLabel={
                    activeSubject.seatNo
                      ? `${String(activeSubject.seatNo).padStart(2, '0')}号座 · ${activeSubject.displayNames.join('/')}`
                      : '等待首个通关轨迹'
                  }
                />
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-slate-500">
                  正在初始化 3D 具身仿真视窗...
                </div>
              )}

              {!simResult && (
                <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-xl border border-[#1E2C33] bg-[#0C1316]/85 px-4 py-2.5 text-center text-xs text-slate-300 backdrop-blur">
                  {activeSubject?.isPinned
                    ? `${String(activeSubject.seatNo).padStart(2, '0')} 号座暂未产生运行记录，学生点击「运行」后即可实时回放 3D 轨迹。`
                    : '学生完成首次挑战后，大屏将自动在此轮播全班优秀 3D 机器人运行轨迹！'}
                </div>
              )}
            </div>

            {/* Compact Student Logic / Python Read-Only Preview */}
            <div className="mt-3 shrink-0 rounded-xl border border-[#1E2C33] bg-[#0C1316] p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-200">
                  <Award className="h-3.5 w-3.5 text-[#EA5B18]" />
                  当前展示控制逻辑（Python 实时映射）
                </span>
                {data.featured_runs.length > 0 && pinnedSeatNo === null && (
                  <span className="font-mono text-[11px] text-slate-400">
                    轮播 {(autoRotateIdx % data.featured_runs.length) + 1}/{data.featured_runs.length}
                  </span>
                )}
              </div>
              {pythonPreview.length > 0 ? (
                <pre className="max-h-[104px] overflow-y-auto font-mono text-[11px] leading-relaxed text-emerald-300">
                  {pythonPreview.map((row, idx) => (
                    <div key={idx} className="truncate">
                      <span className="mr-2 inline-block w-4 text-right text-slate-600">{idx + 1}</span>
                      {row.line}
                    </div>
                  ))}
                </pre>
              ) : (
                <div className="py-3 text-center text-xs text-slate-500">
                  暂无可展示的代码轨迹 · 点击左侧任意已运行机位即可即时预览
                </div>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
};
