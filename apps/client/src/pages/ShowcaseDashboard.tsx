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
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Hand,
  LogOut,
  Maximize2,
  Medal,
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
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../api/client';
import type { CameraMode } from '../sim3d/SimViewport3D';

const SimViewport3D = React.lazy(() =>
  import('../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })),
);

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
  expiresAt: number;
}

const SHOWCASE_TOKEN_KEY = 'yq_showcase_token';
const AUTO_ROTATE_MS = 14000;

function extractShowcaseToken(): string | null {
  try {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const params = new URLSearchParams(hash.slice(qIdx + 1));
      const st = params.get('st') || params.get('token');
      if (st) {
        sessionStorage.setItem(SHOWCASE_TOKEN_KEY, st);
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

type HeatVisual = 'empty' | 'idle' | 'coding' | 'running' | 'completed' | 'help';

function classifySeatHeat(seat: SeatDashboardItem): HeatVisual {
  const hasStudent = seat.display_names.length > 0 || seat.online || seat.run_count > 0;
  if (!hasStudent) return 'empty';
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

function formatTimeMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** Lightweight Python syntax coloring for dark big-screen code trace */
function renderColoredPython(line: string): React.ReactNode {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#')) {
    return <span className="text-slate-500">{line}</span>;
  }
  const m = /^(\s*)(robot)\.([a-zA-Z_]\w*)(\()(.*)(\))(.*)$/.exec(line);
  if (m) {
    const [, indent, obj, fn, lpar, args, rpar, tail] = m;
    return (
      <>
        <span>{indent}</span>
        <span className="text-sky-300">{obj}</span>
        <span className="text-slate-400">.</span>
        <span className="text-[#FF9E6D] font-semibold">{fn}</span>
        <span className="text-slate-400">{lpar}</span>
        <span className="text-emerald-300">{args}</span>
        <span className="text-slate-400">{rpar}</span>
        <span className="text-slate-300">{tail}</span>
      </>
    );
  }
  if (/^\s*(for|if|while|else|def|return)\b/.test(line)) {
    const parts = line.split(/(\b(?:for|in|range|if|while|else|def|return)\b)/g);
    return parts.map((p, i) =>
      /^(for|in|range|if|while|else|def|return)$/.test(p) ? (
        <span key={i} className="text-violet-300 font-semibold">
          {p}
        </span>
      ) : (
        <span key={i} className="text-slate-200">
          {p}
        </span>
      ),
    );
  }
  return <span className="text-slate-200">{line}</span>;
}

const HEAT_STYLE: Record<
  HeatVisual,
  {
    tile: string;
    bar: string;
    dot: string;
    label: string;
    metricCls: string;
  }
> = {
  empty: {
    tile: 'border-dashed border-white/[0.06] bg-white/[0.015] text-slate-600 hover:border-white/15 hover:bg-white/[0.03]',
    bar: 'bg-transparent',
    dot: 'bg-slate-700/70',
    label: '空席',
    metricCls: 'text-slate-700',
  },
  idle: {
    tile: 'border-white/[0.09] bg-[#10181F]/80 text-slate-300 hover:border-slate-400/50',
    bar: 'bg-slate-600/60',
    dot: 'bg-slate-500',
    label: '未开始',
    metricCls: 'text-slate-500',
  },
  coding: {
    tile: 'border-sky-400/30 bg-gradient-to-b from-sky-950/55 to-[#0D161E]/95 text-sky-50 hover:border-sky-400/70',
    bar: 'bg-sky-400',
    dot: 'bg-sky-400',
    label: '编程调试',
    metricCls: 'text-sky-300',
  },
  running: {
    tile: 'border-[#EA5B18]/80 bg-gradient-to-b from-[#EA5B18]/28 to-[#161210]/95 text-orange-50 shadow-[0_0_20px_rgba(234,91,24,0.28)]',
    bar: 'bg-[#EA5B18]',
    dot: 'bg-[#EA5B18] animate-pulse',
    label: '3D 运行中',
    metricCls: 'text-[#FF9E6D]',
  },
  completed: {
    tile: 'border-emerald-400/45 bg-gradient-to-b from-emerald-950/55 to-[#0B1715]/95 text-emerald-50 hover:border-emerald-400/80',
    bar: 'bg-emerald-400',
    dot: 'bg-emerald-400',
    label: '挑战成功',
    metricCls: 'text-emerald-300',
  },
  help: {
    tile: 'border-rose-500/90 bg-gradient-to-b from-rose-950/75 to-[#1E0E13]/95 text-rose-50 shadow-[0_0_22px_rgba(244,63,94,0.42)]',
    bar: 'bg-rose-500 animate-pulse',
    dot: 'bg-rose-500 animate-ping',
    label: '举手求助',
    metricCls: 'text-rose-300',
  },
};

export const ShowcaseDashboard: React.FC<{ onGoHome: () => void }> = ({ onGoHome }) => {
  const [token, setToken] = useState<string | null>(() => extractShowcaseToken());
  const [loginUser, setLoginUser] = useState(() => (isDemoMode() ? 'teacher' : ''));
  const [loginPass, setLoginPass] = useState(() => (isDemoMode() ? 'teacher123' : ''));
  const [loginErr, setLoginErr] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  useEffect(() => {
    if (token) return;
    void apiRequest<{ runtime_mode?: 'production' | 'demo' }>('/api/v1/discovery', { allowWhenSimOffline: true })
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        if (isD) {
          setLoginUser((cur) => cur || 'teacher');
          setLoginPass((cur) => cur || 'teacher123');
        }
      })
      .catch(() => {});
  }, [token]);

  const [data, setData] = useState<ShowcaseLiveResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [clockText, setClockText] = useState(() => new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [seatFilter, setSeatFilter] = useState<'all' | 'active'>('all');

  // Auto-rotation & pinned seat replay state
  const [autoRotateIdx, setAutoRotateIdx] = useState(0);
  const [rotateProgress, setRotateProgress] = useState(0);
  const [pinnedSeatNo, setPinnedSeatNo] = useState<number | null>(null);
  const [pinnedReplay, setPinnedReplay] = useState<SeatReplayResponse | null>(null);
  const [pinnedLoading, setPinnedLoading] = useState(false);

  // 3D Playback controls
  const [replayPlaying, setReplayPlaying] = useState(true);
  const [replaySpeed, setReplaySpeed] = useState<number>(2.5);
  const [replayT, setReplayTState] = useState(0);
  const replayTRef = useRef(0);
  const setReplayT = useCallback((t: number) => {
    replayTRef.current = t;
    setReplayTState(t);
  }, []);
  const [cameraMode, setCameraMode] = useState<CameraMode>('follow');
  const [showcaseMode, setShowcaseMode] = useState<'live' | 'arena'>('live');

  // Live celebration floating toast + completion glow
  const [activeCelebration, setActiveCelebration] = useState<CelebrationEvent | null>(null);
  const [glowSeats, setGlowSeats] = useState<Record<number, number>>({});

  const codeContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      const now = Date.now();
      setActiveCelebration((cur) => (cur && cur.expiresAt > now ? cur : null));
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
        setLoadError('登录已失效，请重新验证教师或管理员身份。');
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

  const pinnedSeatNoRef = useRef<number | null>(pinnedSeatNo);
  pinnedSeatNoRef.current = pinnedSeatNo;

  const refreshPinnedSeat = useCallback(
    async (sessionId: string, seatNo: number) => {
      if (!token) return;
      try {
        const res = await apiRequest<SeatReplayResponse>(
          `/api/v1/sessions/${sessionId}/replay?seat_no=${seatNo}`,
          { tokenOverride: token },
        );
        if (pinnedSeatNoRef.current === seatNo) {
          setPinnedReplay(res);
        }
      } catch {
        // ignore transient refresh errors
      }
    },
    [token],
  );

  useEffect(() => {
    if (!token) return;
    const conn = openClassroomWebSocket({
      role: 'showcase',
      tokenOverride: token,
      sessionId: data?.session?.session_id,
      onStatusChange: setWsConnected,
      onMessage: (msg) => {
        const ev = String(msg.event ?? '');
        if (ev === 'session_started' || ev === 'session_ended' || ev === 'unit_changed') {
          setPinnedSeatNo(null);
          setPinnedReplay(null);
          setAutoRotateIdx(0);
          void fetchLive();
        } else if (ev === 'dashboard_refresh' || ev === 'session_paused') {
          void fetchLive();
          const curPin = pinnedSeatNoRef.current;
          const sid = typeof msg.session_id === 'string' ? msg.session_id : data?.session?.session_id;
          if (ev === 'dashboard_refresh' && curPin !== null && sid) {
            void refreshPinnedSeat(sid, curPin);
          }
        } else if (ev === 'showcase_celebration') {
          const seatNo = Number(msg.seat_no ?? 0);
          setActiveCelebration({
            id: `cel_${Date.now()}_${seatNo}`,
            seat_no: seatNo,
            display_names: Array.isArray(msg.display_names)
              ? msg.display_names.map(String)
              : [`${String(seatNo).padStart(2, '0')} 号座`],
            duration_s: Number(msg.duration_s ?? 0),
            auto_score: Number(msg.auto_score ?? 100),
            unit_title: String(msg.unit_title ?? ''),
            expiresAt: Date.now() + 9000,
          });
          if (seatNo > 0) {
            setGlowSeats((prev) => ({ ...prev, [seatNo]: Date.now() + 9000 }));
          }
          void fetchLive();
          if (pinnedSeatNoRef.current === seatNo && typeof msg.session_id === 'string') {
            void refreshPinnedSeat(msg.session_id, seatNo);
          }
        }
      },
    });
    return () => conn.close();
  }, [token, data?.session?.session_id, fetchLive, refreshPinnedSeat]);

  // Smooth auto-rotate progress bar & rotation every 14s when not pinned
  useEffect(() => {
    const count = data?.featured_runs?.length ?? 0;
    if (pinnedSeatNo !== null || count <= 1) {
      setRotateProgress(0);
      return;
    }
    const start = Date.now();
    const tick = window.setInterval(() => {
      const elapsed = Date.now() - start;
      if (elapsed >= AUTO_ROTATE_MS) {
        setAutoRotateIdx((prev) => (prev + 1) % count);
      } else {
        setRotateProgress(Math.min(100, (elapsed / AUTO_ROTATE_MS) * 100));
      }
    }, 200);
    return () => window.clearInterval(tick);
  }, [pinnedSeatNo, data?.featured_runs?.length, autoRotateIdx]);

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

  // Resolve active 3D showcase subject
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
        outcome: seatRow?.status ?? 'not_started',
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
  }, [activeSubject?.key, setReplayT]);

  useEffect(() => {
    if (!simResult || !replayPlaying) return;
    let last = performance.now();
    let lastUiSync = last;
    let raf = 0;
    let curT = replayTRef.current;
    const dur = Math.max(1, simResult.durationS);
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      curT += dt * replaySpeed;
      if (curT > dur + 0.8) curT = 0;
      replayTRef.current = curT;
      if (now - lastUiSync >= 80) {
        lastUiSync = now;
        setReplayTState(curT);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [simResult, replayPlaying, replaySpeed]);

  // Real-time executing blockId & reached waypoints synced to replayT
  const activeBlockId = useMemo(() => {
    if (!simResult) return null;
    let found: string | null = null;
    for (const f of simResult.frames) {
      if (f.t <= replayT && f.blockId) found = f.blockId;
    }
    return found;
  }, [simResult, replayT]);

  const reachedAnchorIds = useMemo(() => {
    if (!simResult) return [];
    const set = new Set<string>();
    for (const ev of simResult.events) {
      if (ev.t <= replayT && ev.type === 'reach_anchor' && ev.anchorId) {
        set.add(ev.anchorId);
      }
    }
    return Array.from(set);
  }, [simResult, replayT]);

  const pythonLines = useMemo(() => {
    if (!activeSubject?.program) return [];
    return programToPythonLines(activeSubject.program, activeSubject.params).filter(
      (row) => !row.line.startsWith('# YQ Arena OS') && !row.line.startsWith('# 根据左侧积木'),
    );
  }, [activeSubject?.key]);

  // Smoothly scroll highlighted code line into view
  useEffect(() => {
    if (!activeBlockId || !codeContainerRef.current) return;
    const target = codeContainerRef.current.querySelector(`[data-block-id="${activeBlockId}"]`) as HTMLElement | null;
    if (target) {
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeBlockId]);

  // Status distribution, Top 3 fastest leaderboard & Help list
  const seats = data?.seats ?? [];
  const seatStats = useMemo(() => {
    const counts = { completed: 0, running: 0, coding: 0, help: 0, idle: 0, empty: 0 };
    for (const s of seats) {
      counts[classifySeatHeat(s)] += 1;
    }
    const activeTotal = Math.max(1, seats.length - counts.empty);
    const helpSeats = seats.filter((s) => s.help_active);
    const leaderboard = seats
      .filter((s) => (s.best_outcome === 'completed' || s.status === 'completed' || s.status === 'submitted') && typeof s.best_duration_s === 'number' && s.best_duration_s > 0)
      .sort((a, b) => (a.best_duration_s ?? 9999) - (b.best_duration_s ?? 9999))
      .slice(0, 3);
    return { counts, activeTotal, helpSeats, leaderboard };
  }, [seats]);

  const visibleSeats = useMemo(() => {
    if (seatFilter === 'all') return seats;
    const activeOnly = seats.filter((s) => classifySeatHeat(s) !== 'empty');
    return activeOnly.length > 0 ? activeOnly : seats;
  }, [seats, seatFilter]);

  const arenaRankings = useMemo(() => {
    const scoreBySeat = new Map<number, number>();
    for (const fr of data?.featured_runs ?? []) {
      const prev = scoreBySeat.get(fr.seat_no) ?? 0;
      if (fr.auto_score > prev) scoreBySeat.set(fr.seat_no, fr.auto_score);
    }
    return [...seats]
      .filter((s) => classifySeatHeat(s) !== 'empty')
      .map((s) => {
        const passed = s.best_outcome === 'completed' || s.status === 'completed' || s.status === 'submitted';
        const score = scoreBySeat.get(s.seat_no) ?? (passed ? 90 : 60);
        return { seat: s, passed, score };
      })
      .sort((a, b) => {
        if (b.passed !== a.passed) return (b.passed ? 1 : 0) - (a.passed ? 1 : 0);
        if (b.score !== a.score) return b.score - a.score;
        const aDur = typeof a.seat.best_duration_s === 'number' && a.seat.best_duration_s > 0 ? a.seat.best_duration_s : 9999;
        const bDur = typeof b.seat.best_duration_s === 'number' && b.seat.best_duration_s > 0 ? b.seat.best_duration_s : 9999;
        if (aDur !== bDur) return aDur - bDur;
        return (a.seat.run_count ?? 99) - (b.seat.run_count ?? 99);
      });
  }, [seats, data?.featured_runs]);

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
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // ignore
    }
  };

  // Unauthenticated obsidian login gate
  if (!token) {
    return (
      <div className="yq-showcase-stage flex min-h-screen flex-col items-center justify-center p-6 text-slate-100">
        <div className="yq-showcase-panel w-full max-w-md rounded-3xl p-8">
          <div className="mb-6 flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#EA5B18] to-[#C8430A] text-white shadow-lg shadow-[#EA5B18]/30">
              <Rocket className="h-6 w-6" />
            </div>
            <div>
              <div className="yq-font-archivo text-[11px] font-bold tracking-[0.18em] text-[#FF8C55] uppercase">
                YQ ARENA OS · v{APP_VERSION}
              </div>
              <h1 className="text-xl font-black text-white">教室大屏展演</h1>
            </div>
          </div>
          <p className="mb-5 text-sm text-slate-400">
            请使用教师或管理员账号登录，进入教室大屏展演视图。
          </p>
          {loginErr && (
            <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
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
                className="w-full rounded-xl border border-white/10 bg-[#080D11] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#EA5B18]"
                placeholder="teacher"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">密码</label>
              <input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#080D11] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#EA5B18]"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-xl bg-gradient-to-r from-[#EA5B18] to-[#F46B2B] py-3 text-sm font-bold text-white shadow-lg shadow-[#EA5B18]/25 transition hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              {loggingIn ? '正在连接...' : '进入大屏展演'}
            </button>
          </form>
          <button
            type="button"
            onClick={onGoHome}
            className="mt-3 w-full rounded-xl border border-white/10 py-2.5 text-xs font-semibold text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
          >
            返回首页
          </button>
        </div>
      </div>
    );
  }

  const seatCapacity = data?.seat_capacity ?? 45;
  const gridColsClass =
    seatFilter === 'active'
      ? visibleSeats.length <= 12
        ? 'grid-cols-4'
        : visibleSeats.length <= 20
          ? 'grid-cols-5'
          : 'grid-cols-6'
      : seatCapacity <= 45
        ? 'grid-cols-9'
        : seatCapacity <= 60
          ? 'grid-cols-10'
          : 'grid-cols-12';

  const featuredCount = data?.featured_runs?.length ?? 0;
  const simDur = simResult?.durationS ?? 0;
  const completionPct = data?.kpis.completion_rate_pct ?? 0;

  return (
    <div
      data-testid="showcase-dashboard"
      className="yq-showcase-stage relative flex h-screen w-screen flex-col overflow-hidden text-slate-100 select-none"
    >
      {/* Top 2px Brand Accent Beam */}
      <div
        aria-hidden="true"
        className="h-[2px] w-full shrink-0 bg-gradient-to-r from-[#EA5B18] via-[#FF8C55] to-sky-400/60"
      />

      {/* Executive 3-Zone Broadcast Header */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-white/[0.08] bg-[#0A1015]/80 px-5 py-2.5 backdrop-blur-xl">
        {/* Left: Brand + School + Active Course */}
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#EA5B18] to-[#C2410C] shadow-[0_6px_20px_-4px_rgba(234,91,24,0.55)]">
            <img
              src={`${import.meta.env.BASE_URL}logo-icon.png`}
              alt="YQ Arena OS"
              className="h-7 w-7 object-contain brightness-0 invert"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-lg font-black tracking-tight text-white xl:text-xl">
                {data?.school_name || 'YQ Arena OS 具身智能教育实训平台'}
              </h1>
              {data?.venue_name && (
                <span className="shrink-0 rounded-md border border-[#EA5B18]/40 bg-[#EA5B18]/15 px-2 py-0.5 text-[11px] font-bold text-[#FF9B6A]">
                  {data.venue_name}
                </span>
              )}
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  wsConnected
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35'
                    : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
                {wsConnected ? 'LIVE' : '重连中'}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
              {data?.session ? (
                <>
                  <span className="truncate font-semibold text-slate-200">
                    {data.session.class_name} · {data.session.unit_title}
                  </span>
                  <span className="shrink-0 rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#FF9E6D]">
                    码 {data.session.class_code}
                  </span>
                  {data.session.gd_2plus1_grade && (
                    <span className="hidden shrink-0 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[11px] text-emerald-300/90 ring-1 ring-emerald-500/25 lg:inline">
                      {data.session.gd_2plus1_grade}
                    </span>
                  )}
                </>
              ) : (
                <span>等待教师开始上课</span>
              )}
            </div>
          </div>
        </div>

        {/* Right: 4 Sculpted Telemetry KPI Cards + Clock & Actions */}
        <div className="flex shrink-0 items-center gap-2.5">
          {/* KPI 1: Online Seats */}
          <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#0F171E]/90 px-3.5 py-1.5 min-w-[92px]">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-sky-400/70" />
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-400">
              <Users className="h-3 w-3 text-sky-400" />
              在线席位
            </div>
            <div className="yq-font-archivo mt-0.5 text-xl font-black leading-tight text-white tabular-nums">
              {data?.kpis.online_count ?? 0}
              <span className="text-xs font-semibold text-slate-500">/{seatCapacity}</span>
            </div>
          </div>

          {/* KPI 2: Completion Rate + Mini Bar */}
          <div className="relative overflow-hidden rounded-xl border border-[#EA5B18]/40 bg-gradient-to-b from-[#EA5B18]/18 to-[#0F171E]/90 px-3.5 py-1.5 min-w-[112px]">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-[#EA5B18]" />
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-[#FFAB80]">
              <CheckCircle2 className="h-3 w-3" />
              任务达成率
            </div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className="yq-font-archivo text-xl font-black leading-tight text-[#FF7838] tabular-nums">
                {completionPct}%
              </span>
              <span className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                {data?.kpis.completed_count ?? 0}/{data?.kpis.active_count ?? 0}
              </span>
            </div>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#EA5B18] to-[#FF9B6A] transition-[width] duration-500"
                style={{ width: `${Math.min(100, completionPct)}%` }}
              />
            </div>
          </div>

          {/* KPI 3: Avg Duration */}
          <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#0F171E]/90 px-3.5 py-1.5 min-w-[92px]">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-emerald-400/70" />
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-400">
              <Clock className="h-3 w-3 text-emerald-400" />
              全班均时
            </div>
            <div className="yq-font-archivo mt-0.5 text-xl font-black leading-tight text-emerald-300 tabular-nums">
              {data?.kpis.avg_duration_s !== null && data?.kpis.avg_duration_s !== undefined
                ? `${data.kpis.avg_duration_s}s`
                : '—'}
            </div>
          </div>

          {/* KPI 4: Fastest Record */}
          <div className="relative overflow-hidden rounded-xl border border-amber-400/30 bg-gradient-to-b from-amber-500/14 to-[#0F171E]/90 px-3.5 py-1.5 min-w-[114px]">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-amber-400" />
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-amber-300">
              <Trophy className="h-3 w-3" />
              最快纪录
            </div>
            <div className="yq-font-archivo mt-0.5 text-xl font-black leading-tight text-amber-300 tabular-nums">
              {data?.kpis.fastest_duration_s !== null && data?.kpis.fastest_duration_s !== undefined
                ? `${data.kpis.fastest_duration_s}s`
                : '—'}
              {data?.kpis.fastest_seat_no ? (
                <span className="ml-1.5 rounded bg-amber-400/20 px-1 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                  #{String(data.kpis.fastest_seat_no).padStart(2, '0')}
                </span>
              ) : null}
            </div>
          </div>

          {/* Clock + Mode Switch + Compact Controls */}
          <div className="ml-1 flex flex-col items-end gap-1 border-l border-white/10 pl-3">
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-white/12 bg-white/[0.04] p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setShowcaseMode('live')}
                  className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                    showcaseMode === 'live' ? 'bg-[#EA5B18] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  实况展演
                </button>
                <button
                  type="button"
                  onClick={() => setShowcaseMode('arena')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition cursor-pointer ${
                    showcaseMode === 'arena' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Trophy className="h-3 w-3" />
                  课堂擂台
                </button>
              </div>
              <div className="yq-font-archivo text-sm font-bold tracking-wider text-slate-200 tabular-nums">
                {clockText}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void fetchLive()}
                className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 transition hover:border-[#EA5B18] hover:text-white cursor-pointer"
                title="立即刷新"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 transition hover:border-[#EA5B18] hover:text-white cursor-pointer"
                title={isFullscreen ? '退出全屏' : '全屏展演'}
              >
                {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={onGoHome}
                className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-400 transition hover:border-rose-500/60 hover:text-rose-300 cursor-pointer"
                title="退出大屏"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {loadError && (
        <div className="shrink-0 bg-rose-950/75 px-5 py-1.5 text-xs font-semibold text-rose-200">
          {loadError}
        </div>
      )}

      {/* Main Content Stage */}
      {!data?.session ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-5 p-8 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-[#EA5B18]/40 bg-[#EA5B18]/15 text-[#EA5B18] shadow-[0_0_50px_-8px_rgba(234,91,24,0.45)]">
            <Activity className="h-10 w-10" />
          </div>
          <div>
            <h2 className="text-3xl font-black text-white">等待教师开始上课</h2>
            <p className="mt-2 max-w-md text-sm text-slate-400">
              教师在工作台点击「开始上课」后，此处会自动显示全班进度与 3D 运行轨迹。
            </p>
          </div>
        </main>
      ) : showcaseMode === 'arena' ? (
        <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
          {/* 课堂安全巡检 / 极速分拣擂台领奖台 */}
          <section className="yq-showcase-panel rounded-2xl p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-2xl font-black tracking-tight text-white">
                  <Trophy className="h-6 w-6 text-amber-400" />
                  课堂挑战擂台榜 · {data.session.unit_title}
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  综合排序规则：安全达标优先 → 最高综合得分 → 最短完成耗时 → 最少调试次数
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowcaseMode('live')}
                className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-bold text-white transition hover:border-[#EA5B18] hover:bg-[#EA5B18]/20 cursor-pointer"
              >
                返回 3D 实况展演
              </button>
            </div>

            {arenaRankings.length === 0 ? (
              <div className="flex h-56 items-center justify-center rounded-2xl border border-dashed border-white/12 text-sm text-slate-400">
                等待学生入座并开始挑战...
              </div>
            ) : (
              <>
                <div className="mx-auto grid max-w-4xl grid-cols-3 items-end gap-4 pb-6">
                  {[
                    { entry: arenaRankings[1], rank: 2, h: 'h-36', ring: 'border-slate-300/60 bg-slate-300/10', badge: 'bg-slate-200 text-slate-900', label: '亚军' },
                    { entry: arenaRankings[0], rank: 1, h: 'h-48', ring: 'border-amber-400/80 bg-amber-400/12 shadow-[0_0_40px_-10px_rgba(251,191,36,0.45)]', badge: 'bg-amber-400 text-slate-950', label: '冠军' },
                    { entry: arenaRankings[2], rank: 3, h: 'h-32', ring: 'border-orange-400/60 bg-orange-400/10', badge: 'bg-orange-400 text-slate-950', label: '季军' },
                  ].map(({ entry, rank, h, ring, badge, label }) => (
                    <div key={rank} className="flex flex-col items-center">
                      {entry ? (
                        <div className={`flex w-full flex-col items-center justify-between rounded-2xl border-2 p-4 text-center ${h} ${ring}`}>
                          <span className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-black ${badge}`}>
                            <Medal className="h-3.5 w-3.5" />
                            第 {rank} 名 · {label}
                          </span>
                          <div>
                            <div className="yq-font-archivo text-2xl font-black text-white">
                              {String(entry.seat.seat_no).padStart(2, '0')} 号座
                            </div>
                            <div className="mt-0.5 text-xs font-semibold text-slate-300">
                              {(entry.seat.display_names ?? []).join(' / ') || '实训小组'}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 font-mono text-xs font-bold text-amber-200 tabular-nums">
                            <span>{entry.score} 分</span>
                            <span>{entry.seat.best_duration_s ? `${entry.seat.best_duration_s}s` : '进行中'}</span>
                          </div>
                        </div>
                      ) : (
                        <div className={`flex w-full items-center justify-center rounded-2xl border border-dashed border-white/12 text-xs text-slate-500 ${h}`}>
                          虚位以待
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0A1015]/80">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-white/10 bg-white/[0.04] text-xs text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">名次</th>
                        <th className="px-4 py-2.5">座位与成员</th>
                        <th className="px-4 py-2.5">状态</th>
                        <th className="px-4 py-2.5">综合得分</th>
                        <th className="px-4 py-2.5">最快耗时</th>
                        <th className="px-4 py-2.5">尝试</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {arenaRankings.map(({ seat: s, passed, score }, idx) => (
                          <tr key={s.seat_no} className="hover:bg-white/[0.03]">
                            <td className="px-4 py-2.5 font-mono font-black text-white">#{idx + 1}</td>
                            <td className="px-4 py-2.5">
                              <span className="font-bold text-white">{String(s.seat_no).padStart(2, '0')} 号座</span>
                              <span className="ml-2 text-xs text-slate-400">{(s.display_names ?? []).join(' / ') || '实训小组'}</span>
                            </td>
                            <td className="px-4 py-2.5">
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${passed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-sky-500/20 text-sky-300'}`}>
                                {passed ? '已安全达标' : '挑战进行中'}
                              </span>
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-24 overflow-hidden rounded-full bg-white/10">
                                  <div className="h-full rounded-full bg-gradient-to-r from-[#EA5B18] to-amber-400" style={{ width: `${Math.min(100, Math.max(10, score))}%` }} />
                                </div>
                                <span className="font-mono text-xs font-bold text-white tabular-nums">{score}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs text-slate-200 tabular-nums">{s.best_duration_s ? `${s.best_duration_s}s` : '—'}</td>
                            <td className="px-4 py-2.5 font-mono text-xs text-slate-400 tabular-nums">{s.run_count ?? 0} 次</td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setPinnedSeatNo(s.seat_no);
                                  setShowcaseMode('live');
                                }}
                                className="rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-xs font-bold text-sky-300 transition hover:border-sky-400 hover:bg-sky-400/15 cursor-pointer"
                              >
                                3D 复盘
                              </button>
                            </td>
                          </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </main>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-12 gap-4 p-4">
          {/* ================= LEFT HALF (col-span-6): 45-Seat Command Matrix + Podium ================= */}
          <section className="yq-showcase-panel col-span-6 flex min-h-0 flex-col rounded-2xl p-4">
            {/* Top Bar: Title + Filter Switch + Stacked Status Bar */}
            <div className="mb-3 shrink-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-black tracking-tight text-white">
                    教室席位总览
                  </h2>
                  <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-slate-300">
                    点击座位查看 3D 轨迹
                  </span>
                </div>

                {/* All 45 vs Seated-only toggle */}
                <div className="flex items-center rounded-lg border border-white/10 bg-[#080D11] p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setSeatFilter('all')}
                    className={`rounded-md px-2.5 py-1 transition cursor-pointer ${
                      seatFilter === 'all' ? 'bg-[#EA5B18] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    全部 {seats.length} 席
                  </button>
                  <button
                    type="button"
                    onClick={() => setSeatFilter('active')}
                    className={`rounded-md px-2.5 py-1 transition cursor-pointer ${
                      seatFilter === 'active' ? 'bg-[#EA5B18] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    已排座 ({seats.length - seatStats.counts.empty})
                  </button>
                </div>
              </div>

              {/* Real-Time Stacked Distribution Bar + Legend Counts */}
              <div className="space-y-1.5">
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  {seatStats.counts.completed > 0 && (
                    <div
                      className="h-full bg-emerald-400 transition-all duration-500"
                      style={{ width: `${(seatStats.counts.completed / seatStats.activeTotal) * 100}%` }}
                    />
                  )}
                  {seatStats.counts.running > 0 && (
                    <div
                      className="h-full bg-[#EA5B18] transition-all duration-500"
                      style={{ width: `${(seatStats.counts.running / seatStats.activeTotal) * 100}%` }}
                    />
                  )}
                  {seatStats.counts.coding > 0 && (
                    <div
                      className="h-full bg-sky-400 transition-all duration-500"
                      style={{ width: `${(seatStats.counts.coding / seatStats.activeTotal) * 100}%` }}
                    />
                  )}
                  {seatStats.counts.help > 0 && (
                    <div
                      className="h-full bg-rose-500 transition-all duration-500"
                      style={{ width: `${(seatStats.counts.help / seatStats.activeTotal) * 100}%` }}
                    />
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-3 font-medium text-slate-300">
                    {(
                      [
                        ['completed', seatStats.counts.completed],
                        ['running', seatStats.counts.running],
                        ['coding', seatStats.counts.coding],
                        ['help', seatStats.counts.help],
                        ['idle', seatStats.counts.idle],
                      ] as Array<[HeatVisual, number]>
                    ).map(([k, cnt]) => (
                      <span key={k} className="inline-flex items-center gap-1.5">
                        <span className={`h-2 w-2 rounded-full ${HEAT_STYLE[k].dot}`} />
                        <span>{HEAT_STYLE[k].label}</span>
                        <span className="font-mono font-bold text-white tabular-nums">{cnt}</span>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {seatStats.helpSeats.length > 0 && (
                      <>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-400">
                          <Hand className="h-3 w-3 animate-bounce" />
                          定位求助:
                        </span>
                        {seatStats.helpSeats.slice(0, 4).map((hs) => (
                          <button
                            key={hs.seat_no}
                            type="button"
                            onClick={() => void handleSelectSeat(hs.seat_no)}
                            className="rounded-md border border-rose-500/60 bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-rose-200 transition hover:bg-rose-500/40 cursor-pointer"
                          >
                            {String(hs.seat_no).padStart(2, '0')}号
                          </button>
                        ))}
                      </>
                    )}
                    {data.session.paused && (
                      <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                        课堂已暂停
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 45-Seat Architectural Heatmap Grid */}
            <div className={`yq-showcase-scroll grid min-h-0 flex-1 ${gridColsClass} gap-2 overflow-y-auto pr-0.5`}>
              {visibleSeats.map((seat) => {
                const heat = classifySeatHeat(seat);
                const st = HEAT_STYLE[heat];
                const isSelected = activeSubject?.seatNo === seat.seat_no;
                const isGlowing = Boolean(glowSeats[seat.seat_no]);

                if (heat === 'empty') {
                  return (
                    <button
                      key={seat.seat_no}
                      type="button"
                      data-testid={`showcase-seat-${seat.seat_no}`}
                      onClick={() => void handleSelectSeat(seat.seat_no)}
                      className={`group relative flex flex-col items-center justify-center rounded-xl border transition cursor-pointer ${st.tile} ${
                        isSelected ? 'ring-2 ring-[#EA5B18]' : ''
                      }`}
                    >
                      <span className="yq-font-archivo text-xs font-bold tracking-wider opacity-60 group-hover:opacity-100">
                        {String(seat.seat_no).padStart(2, '0')}
                      </span>
                    </button>
                  );
                }

                const studentLabel = seat.display_names.length
                  ? seat.display_names.join('/')
                  : '已入座';
                const isLargeCard = seatFilter === 'active';

                return (
                  <button
                    key={seat.seat_no}
                    type="button"
                    data-testid={`showcase-seat-${seat.seat_no}`}
                    onClick={() => void handleSelectSeat(seat.seat_no)}
                    className={`relative flex flex-col justify-between overflow-hidden rounded-xl border text-left transition cursor-pointer ${
                      isLargeCard ? 'p-3' : 'p-2'
                    } ${st.tile} ${
                      isSelected
                        ? 'ring-2 ring-[#EA5B18] shadow-[0_0_24px_-4px_rgba(234,91,24,0.6)]'
                        : ''
                    } ${isGlowing ? 'ring-2 ring-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.55)]' : ''}`}
                  >
                    {/* Top 2.5px Luminous Status Accent */}
                    <div className={`absolute inset-x-0 top-0 h-[2.5px] ${st.bar}`} />

                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <span className={`yq-font-archivo font-black leading-none tabular-nums ${isLargeCard ? 'text-base' : 'text-sm'}`}>
                        {String(seat.seat_no).padStart(2, '0')}
                      </span>
                      {seat.status === 'submitted' ? (
                        <span className="shrink-0 rounded bg-emerald-400/25 px-1 py-0.5 text-[9px] font-bold leading-none text-emerald-200">
                          交
                        </span>
                      ) : (
                        <span className={`h-2 w-2 shrink-0 rounded-full ${st.dot}`} />
                      )}
                    </div>

                    <div className={`my-1 truncate font-semibold leading-tight text-white/95 ${isLargeCard ? 'text-sm' : 'text-[11px]'}`}>
                      {studentLabel}
                    </div>

                    <div className={`flex items-center justify-between font-mono tabular-nums ${isLargeCard ? 'text-xs' : 'text-[10px]'} ${st.metricCls}`}>
                      {heat === 'help' ? (
                        <span className="inline-flex items-center gap-0.5 font-bold text-rose-300">
                          <Hand className="h-3 w-3" />
                          求助
                        </span>
                      ) : seat.best_duration_s !== null ? (
                        <span className="font-bold">{Number(seat.best_duration_s).toFixed(1)}s</span>
                      ) : seat.run_count > 0 ? (
                        <span>{seat.run_count}次</span>
                      ) : (
                        <span className="opacity-60">待运行</span>
                      )}
                      {isSelected && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#EA5B18]" />}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Bottom Live Top 3 Speed Podium (Full-Width, Zero Scrollbar) */}
            <div className="mt-3 flex shrink-0 items-center gap-2.5 border-t border-white/[0.08] pt-3">
              <div className="flex shrink-0 items-center gap-1.5 text-xs font-bold text-amber-300">
                <Medal className="h-4 w-4" />
                <span>极速榜</span>
              </div>
              {seatStats.leaderboard.length > 0 ? (
                <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
                  {seatStats.leaderboard.map((s, idx) => {
                    const rankCls =
                      idx === 0
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                        : idx === 1
                          ? 'border-slate-300/35 bg-slate-400/12 text-slate-200'
                          : 'border-orange-400/35 bg-orange-500/12 text-orange-200';
                    return (
                      <button
                        key={s.seat_no}
                        type="button"
                        onClick={() => void handleSelectSeat(s.seat_no)}
                        className={`flex min-w-0 items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition hover:brightness-125 cursor-pointer ${rankCls}`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="yq-font-archivo shrink-0 font-black">#{idx + 1}</span>
                          <span className="shrink-0 font-mono font-bold">{String(s.seat_no).padStart(2, '0')}号</span>
                          <span className="truncate text-[11px] opacity-90">
                            {s.display_names[0] || '同学'}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono font-black text-white tabular-nums">
                          {Number(s.best_duration_s).toFixed(1)}s
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-xs text-slate-500">等待首位同学完成任务</span>
              )}
            </div>
          </section>

          {/* ================= RIGHT HALF (col-span-6): Hero 3D Stage + Live Synced Python Trace ================= */}
          <section className="yq-showcase-panel col-span-6 flex min-h-0 flex-col rounded-2xl p-4">
            {/* Stage Header */}
            <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                      activeSubject?.isPinned
                        ? 'bg-[#EA5B18] text-white'
                        : 'bg-[#EA5B18]/18 text-[#FF9B6A] ring-1 ring-[#EA5B18]/40'
                    }`}
                  >
                    {activeSubject?.isPinned ? '聚焦查看' : `自动轮播 ${featuredCount > 0 ? `${(autoRotateIdx % featuredCount) + 1}/${featuredCount}` : ''}`}
                  </span>
                  {activeSubject?.seatNo !== null && activeSubject?.seatNo !== undefined ? (
                    <span className="truncate text-base font-black text-white">
                      {String(activeSubject.seatNo).padStart(2, '0')} 号座 · {activeSubject.displayNames.join(' / ')}
                    </span>
                  ) : (
                    <span className="truncate text-base font-black text-slate-300">
                      {data.session.unit_title}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-3 text-xs text-slate-400">
                  {activeSubject?.durationS !== null && activeSubject?.durationS !== undefined ? (
                    <>
                      <span>
                        用时 <strong className="font-mono text-emerald-300">{activeSubject.durationS}s</strong>
                      </span>
                      <span>
                        评分 <strong className="font-mono text-[#FF9B6A]">{activeSubject.autoScore ?? 100}</strong>
                      </span>
                    </>
                  ) : pinnedLoading ? (
                    <span>正在加载轨迹...</span>
                  ) : (
                    <span>3D 轨迹回放</span>
                  )}
                  {!activeSubject?.isPinned && featuredCount > 1 && (
                    <div className="hidden h-1 w-20 overflow-hidden rounded-full bg-white/10 sm:block" title="自动轮播倒计时">
                      <div
                        className="h-full rounded-full bg-[#EA5B18] transition-[width] duration-200"
                        style={{ width: `${rotateProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Playback & Carousel Controls */}
              <div className="flex shrink-0 items-center gap-1.5">
                {pinnedSeatNo !== null ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedSeatNo(null);
                      setPinnedReplay(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#EA5B18]/50 bg-[#EA5B18]/18 px-2.5 py-1.5 text-xs font-bold text-[#FF9B6A] transition hover:bg-[#EA5B18] hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    恢复轮播
                  </button>
                ) : (
                  featuredCount > 1 && (
                    <div className="flex items-center overflow-hidden rounded-lg border border-white/10 bg-[#080D11]">
                      <button
                        type="button"
                        onClick={() => setAutoRotateIdx((i) => (i - 1 + featuredCount) % featuredCount)}
                        className="p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                        title="上一条轨迹"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setAutoRotateIdx((i) => (i + 1) % featuredCount)}
                        className="border-l border-white/10 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                        title="下一条轨迹"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                )}
                <button
                  type="button"
                  onClick={() => setReplayPlaying((p) => !p)}
                  className="rounded-lg border border-white/10 bg-[#080D11] p-1.5 text-slate-200 transition hover:border-[#EA5B18] cursor-pointer"
                  title={replayPlaying ? '暂停' : '播放'}
                >
                  {replayPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setReplaySpeed((s) => (s === 1 ? 2.5 : s === 2.5 ? 4 : 1))}
                  className="rounded-lg border border-white/10 bg-[#080D11] px-2.5 py-1 font-mono text-xs font-bold text-slate-200 transition hover:border-[#EA5B18] cursor-pointer"
                  title="切换倍速"
                >
                  {replaySpeed}x
                </button>
              </div>
            </div>

            {/* Hero 3D WebGL Viewport with Integrated HUD & Floating Celebration Toast */}
            <div className="relative min-h-[280px] flex-1 overflow-hidden rounded-2xl border border-white/12 bg-[#070B0E] shadow-inner">
              {activeSubject?.scene && activeSubject.task ? (
                <React.Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center text-sm text-slate-400">
                      正在加载 3D 场景...
                    </div>
                  }
                >
                  <SimViewport3D
                    scene={activeSubject.scene}
                    taskAnchors={activeSubject.task.scene.anchors}
                    modelId={activeSubject.task.robot.model_id}
                    frames={simResult?.frames ?? []}
                    currentTime={replayT}
                    liveTimeRef={replayTRef}
                    totalDurationS={simDur}
                    isPlaying={replayPlaying && Boolean(simResult)}
                    collisionPos={simResult?.collisionPos ?? null}
                    reachedAnchorIds={reachedAnchorIds}
                    cameraMode={cameraMode}
                    onCameraModeChange={setCameraMode}
                    showCameraControls
                    activeOverlayLabel={
                      activeSubject.seatNo
                        ? `${String(activeSubject.seatNo).padStart(2, '0')}号座 · ${activeSubject.displayNames.join('/')}`
                        : undefined
                    }
                  />
                </React.Suspense>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-slate-500">
                  正在加载 3D 场景...
                </div>
              )}

              {/* Floating Live Celebration Toast Overlay */}
              {activeCelebration && (
                <div
                  data-testid="showcase-celebration-bar"
                  className="pointer-events-none absolute inset-x-4 top-3 z-20 flex justify-center"
                >
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#EA5B18]/70 bg-[#0A1015]/90 px-4 py-1.5 text-xs font-bold text-orange-100 shadow-[0_8px_30px_rgba(234,91,24,0.45)] backdrop-blur-md">
                    <Sparkles className="h-3.5 w-3.5 text-[#FF8C55]" />
                    <span>
                      {String(activeCelebration.seat_no).padStart(2, '0')} 号座（
                      {activeCelebration.display_names.join('/')}）已完成 ·{' '}
                      <strong className="font-mono text-[#FF8C55]">{activeCelebration.duration_s}s</strong> ·{' '}
                      <strong className="font-mono text-emerald-300">{activeCelebration.auto_score}分</strong>
                    </span>
                  </div>
                </div>
              )}

              {/* Empty Replay Hint */}
              {!simResult && (
                <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-xl border border-white/10 bg-[#0A1015]/85 px-4 py-2.5 text-center text-xs text-slate-300 backdrop-blur">
                  {activeSubject?.isPinned
                    ? `${String(activeSubject.seatNo).padStart(2, '0')} 号座暂无运行记录。`
                    : '有同学完成任务后，此处会自动轮播 3D 运行轨迹。'}
                </div>
              )}
            </div>

            {/* Integrated Playback Scrubber Bar */}
            {simResult && simDur > 0 && (
              <div className="mt-2.5 flex shrink-0 items-center gap-3 rounded-xl border border-white/[0.08] bg-[#080D11]/90 px-3 py-1.5">
                <span className="font-mono text-[11px] font-bold text-slate-300 tabular-nums">
                  {formatTimeMMSS(replayT)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={simDur}
                  step={0.1}
                  value={Math.min(replayT, simDur)}
                  onChange={(e) => {
                    setReplayT(Number(e.target.value));
                  }}
                  aria-label="回放时间轴"
                  className="h-1.5 flex-1 cursor-pointer accent-[#EA5B18]"
                />
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {formatTimeMMSS(simDur)}
                </span>
              </div>
            )}

            {/* Real-Time Synced Python Code Trace Panel */}
            <div className="mt-2.5 flex h-[156px] shrink-0 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#080D11]">
              <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] bg-white/[0.02] px-3 py-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-200">
                  <Code2 className="h-3.5 w-3.5 text-[#EA5B18]" />
                  Python 代码追踪
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  {activeBlockId && replayPlaying && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      同步执行中
                    </span>
                  )}
                  {!wsConnected && (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <WifiOff className="h-3 w-3" />
                      离线
                    </span>
                  )}
                </div>
              </div>
              <div
                ref={codeContainerRef}
                className="yq-showcase-scroll flex-1 overflow-y-auto px-2 py-1.5 font-mono text-[12px] leading-relaxed"
              >
                {pythonLines.length > 0 ? (
                  pythonLines.map((row, idx) => {
                    const isActive = Boolean(activeBlockId && row.blockId === activeBlockId);
                    return (
                      <div
                        key={idx}
                        data-block-id={row.blockId ?? undefined}
                        className={`flex items-baseline rounded px-2 py-0.5 transition-colors ${
                          isActive
                            ? 'border-l-2 border-[#EA5B18] bg-[#EA5B18]/18 text-white'
                            : 'border-l-2 border-transparent'
                        }`}
                      >
                        <span className={`mr-3 inline-block w-5 shrink-0 text-right text-[10.5px] tabular-nums ${isActive ? 'text-[#FF9B6A] font-bold' : 'text-slate-600'}`}>
                          {idx + 1}
                        </span>
                        <span className="truncate">{renderColoredPython(row.line)}</span>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-slate-500">
                    暂无代码轨迹，点击左侧已运行座位可查看。
                  </div>
                )}
              </div>
            </div>
          </section>
        </main>
      )}
    </div>
  );
};
