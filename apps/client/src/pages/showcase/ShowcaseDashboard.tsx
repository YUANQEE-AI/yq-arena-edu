import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION,
  programToPythonLines,
  type Program,
  type SeatDashboardItem,
} from '@yq-edu/shared';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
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
  isDesktopClient,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import type { CameraMode } from '../../sim3d/SimViewport3D';
import { ShowcaseLoginGate } from './ShowcaseLoginGate';
import { ShowcaseSeatMatrix } from './ShowcaseSeatMatrix';
import {
  AUTO_ROTATE_MS,
  classifySeatHeat,
  clearShowcaseHandoffStorage,
  consumeShowcaseHandoffTicketFromUrl,
  exchangeShowcaseHandoffTicket,
  extractShowcaseToken,
  formatTimeMMSS,
  HEAT_STYLE,
  renderColoredPython,
  SHOWCASE_TOKEN_KEY,
  type CelebrationEvent,
  type FeaturedRun,
  type SeatReplayResponse,
  type ShowcaseLiveResponse,
} from './showcase-types';

const SimViewport3D = React.lazy(() =>
  import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })),
);

export const ShowcaseDashboard: React.FC<{ onGoHome: () => void }> = ({ onGoHome }) => {
  const [handoffTicket] = useState<string | null>(() => consumeShowcaseHandoffTicketFromUrl());
  const [token, setToken] = useState<string | null>(() => (handoffTicket ? null : extractShowcaseToken()));
  const [exchangingTicket, setExchangingTicket] = useState<boolean>(() => Boolean(handoffTicket));
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  useEffect(() => {
    if (!handoffTicket) return;
    let cancelled = false;
    setExchangingTicket(true);
    void exchangeShowcaseHandoffTicket(handoffTicket).then((exchangedToken) => {
      if (cancelled) return;
      if (exchangedToken) {
        setToken(exchangedToken);
      } else {
        const fallback = extractShowcaseToken();
        if (fallback) {
          setToken(fallback);
        } else {
          setLoginErr('大屏一次性免密票据已过期或失效，请重新从教师端打开或直接登录。');
        }
      }
      setExchangingTicket(false);
    });
    return () => {
      cancelled = true;
    };
  }, [handoffTicket]);

  useEffect(() => {
    if (token || exchangingTicket) return;
    void apiRequest<{
      runtime_mode?: 'production' | 'demo';
      demo_quick_login?: {
        enabled?: boolean;
        teacher?: { username?: string; password?: string };
      };
    }>('/api/v1/discovery', { allowWhenSimOffline: true })
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        if (
          isD &&
          !isDesktopClient() &&
          d.demo_quick_login?.enabled &&
          d.demo_quick_login.teacher?.username &&
          d.demo_quick_login.teacher?.password
        ) {
          const demoUser = d.demo_quick_login.teacher.username;
          const demoPass = d.demo_quick_login.teacher.password;
          setLoginUser((cur) => cur || demoUser);
          setLoginPass((cur) => cur || demoPass);
        }
      })
      .catch(() => {});
  }, [token, exchangingTicket]);

  const [data, setData] = useState<ShowcaseLiveResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [clockText, setClockText] = useState(() => new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [seatFilter, setSeatFilter] = useState<'all' | 'active'>('all');

  // Auto-rotation & pinned seat replay state
  const [autoRotateIdx, setAutoRotateIdx] = useState(0);
  const rotateBarRef = useRef<HTMLDivElement | null>(null);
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

  const fetchLive = useCallback(async (background = false) => {
    if (!token) return;
    try {
      const res = await apiRequest<ShowcaseLiveResponse>('/api/v1/showcase/live', {
        tokenOverride: token,
        priority: background ? 'low' : undefined,
      });
      setData(res);
      setLoadError('');
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const code = (err as { code?: string })?.code;
      if (status === 401 || status === 403) {
        clearShowcaseHandoffStorage();
        setToken(null);
        setLoginPass('');
        setLoadError(
          status === 403 && code !== 'E107'
            ? '教室大屏展演仅限教师账号访问，请使用教师身份重新登录。'
            : '登录已失效，请重新验证教师身份。',
        );
      } else {
        setLoadError(err instanceof Error ? err.message : '无法获取大屏实时数据');
      }
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void fetchLive(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchLive(true);
    }, 10000);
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
          pinnedSeatNoRef.current = null;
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

  // Smooth auto-rotate progress bar via direct DOM ref (avoids 5Hz full-tree React re-renders)
  useEffect(() => {
    const count = data?.featured_runs?.length ?? 0;
    if (pinnedSeatNo !== null || count <= 1) {
      if (rotateBarRef.current) rotateBarRef.current.style.width = '0%';
      return;
    }
    const start = Date.now();
    if (rotateBarRef.current) rotateBarRef.current.style.width = '0%';
    const tick = window.setInterval(() => {
      const elapsed = Date.now() - start;
      if (elapsed >= AUTO_ROTATE_MS) {
        setAutoRotateIdx((prev) => (prev + 1) % count);
      } else if (rotateBarRef.current) {
        rotateBarRef.current.style.width = `${Math.min(100, (elapsed / AUTO_ROTATE_MS) * 100).toFixed(1)}%`;
      }
    }, 200);
    return () => window.clearInterval(tick);
  }, [pinnedSeatNo, data?.featured_runs?.length, autoRotateIdx]);

  const handleSelectSeat = useCallback(async (seatNo: number, opts?: { forceSelect?: boolean }) => {
    const sid = data?.session?.session_id;
    if (!token || !sid) return;
    if (!opts?.forceSelect && pinnedSeatNoRef.current === seatNo) {
      pinnedSeatNoRef.current = null;
      setPinnedSeatNo(null);
      setPinnedReplay(null);
      setPinnedLoading(false);
      return;
    }
    pinnedSeatNoRef.current = seatNo;
    setPinnedSeatNo(seatNo);
    setPinnedReplay((cur) => (cur?.seat_no === seatNo ? cur : null));
    setPinnedLoading(true);
    setReplayT(0);
    try {
      const res = await apiRequest<SeatReplayResponse>(
        `/api/v1/sessions/${sid}/replay?seat_no=${seatNo}`,
        { tokenOverride: token },
      );
      if (pinnedSeatNoRef.current === seatNo) {
        setPinnedReplay(res);
      }
    } catch {
      if (pinnedSeatNoRef.current === seatNo) {
        setPinnedReplay(null);
      }
    } finally {
      if (pinnedSeatNoRef.current === seatNo) {
        setPinnedLoading(false);
      }
    }
  }, [token, data?.session?.session_id, setReplayT]);

  // Resolve active 3D showcase subject
  const activeSubject = useMemo(() => {
    if (!data?.session || !data.task || !data.scene) return null;
    if (pinnedSeatNo !== null) {
      const matchedReplay = pinnedReplay && pinnedReplay.seat_no === pinnedSeatNo ? pinnedReplay : null;
      if (matchedReplay?.selected_run) {
        return {
          key: `pin_${matchedReplay.selected_run.run_id}`,
          seatNo: matchedReplay.seat_no,
          displayNames: matchedReplay.display_names,
          durationS: matchedReplay.selected_run.duration_s,
          autoScore: matchedReplay.selected_run.auto_score,
          outcome: matchedReplay.selected_run.outcome,
          program: matchedReplay.selected_run.program,
          params: matchedReplay.selected_run.params,
          weights: matchedReplay.selected_run.weights,
          seed: matchedReplay.selected_run.seed,
          task: matchedReplay.task,
          scene: matchedReplay.scene,
          isPinned: true,
        };
      }
      if (matchedReplay?.work) {
        const workSig = `${matchedReplay.work.saved_at ?? matchedReplay.work.updated_at ?? ''}:${JSON.stringify(matchedReplay.work.program?.blocks ?? [])}:${JSON.stringify(matchedReplay.work.params ?? {})}`;
        return {
          key: `pin_work_${matchedReplay.seat_no}_${workSig}`,
          seatNo: matchedReplay.seat_no,
          displayNames: matchedReplay.display_names,
          durationS: null as number | null,
          autoScore: null as number | null,
          outcome: matchedReplay.work.status,
          program: matchedReplay.work.program,
          params: matchedReplay.work.params,
          weights: undefined as Record<string, number> | undefined,
          seed: 42,
          task: matchedReplay.task,
          scene: matchedReplay.scene,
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
        weights: undefined as Record<string, number> | undefined,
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
        weights: (r as { weights?: Record<string, number> }).weights,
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
      weights: undefined as Record<string, number> | undefined,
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
        allowedBlocks: activeSubject.task.blocks.whitelist,
        customWeights: activeSubject.weights,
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

  // Real-time executing blockId & reached waypoints synced to replayT (binary search O(log N))
  const activeBlockId = useMemo(() => {
    const frames = simResult?.frames;
    if (!frames || frames.length === 0) return null;
    let lo = 0;
    let hi = frames.length - 1;
    let upper = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (frames[mid].t <= replayT) {
        upper = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    for (let i = upper; i >= 0; i--) {
      if (frames[i].blockId) return frames[i].blockId ?? null;
    }
    return null;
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
      (row) => !row.line.startsWith('# YQ Arena') && !row.line.startsWith('# 根据左侧积木'),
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
        body: { username: loginUser.trim(), password: loginPass, role: 'teacher' },
      });
      if (res.user.role !== 'teacher') {
        setLoginErr('教室大屏展演仅限教师账号访问，请使用教师账号登录。');
        return;
      }
      sessionStorage.setItem(SHOWCASE_TOKEN_KEY, res.token);
      setAuthToken('teacher', res.token);
      setLoginPass('');
      setToken(res.token);
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : '登录失败，请确认教师账号密码');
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


  const handleExitShowcase = useCallback(() => {
    clearShowcaseHandoffStorage();
    setLoginPass('');
    onGoHome();
  }, [onGoHome]);

  if (exchangingTicket) {
    return (
      <main className="yq-showcase-stage flex min-h-screen flex-col items-center justify-center p-6 text-slate-100">
        <div className="yq-showcase-panel flex flex-col items-center gap-3 rounded-3xl px-10 py-8 text-center">
          <RefreshCw className="h-8 w-8 animate-spin text-[#EA5B18]" />
          <div className="text-base font-bold text-white">正在安全连接教室大屏展演…</div>
          <div className="text-xs text-slate-400">正在核验一次性免密通行票据</div>
        </div>
      </main>
    );
  }

  if (!token) {
    return (
      <ShowcaseLoginGate
        loginUser={loginUser}
        setLoginUser={setLoginUser}
        loginPass={loginPass}
        setLoginPass={setLoginPass}
        loginErr={loginErr}
        loggingIn={loggingIn}
        onSubmit={(e) => void handleLogin(e)}
        onGoHome={handleExitShowcase}
      />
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
              alt="YQ Arena"
              width={192}
              height={192}
              decoding="async"
              className="h-7 w-7 object-contain brightness-0 invert"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-lg font-black tracking-tight text-white xl:text-xl">
                {data?.school_name || 'YQ Arena 具身智能教育实训平台'}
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
                onClick={handleExitShowcase}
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
                        <th scope="col" className="px-4 py-2.5">名次</th>
                        <th scope="col" className="px-4 py-2.5">座位与成员</th>
                        <th scope="col" className="px-4 py-2.5">状态</th>
                        <th scope="col" className="px-4 py-2.5">综合得分</th>
                        <th scope="col" className="px-4 py-2.5">最快耗时</th>
                        <th scope="col" className="px-4 py-2.5">尝试</th>
                        <th scope="col" className="px-4 py-2.5 text-right">操作</th>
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
                                  void handleSelectSeat(s.seat_no, { forceSelect: true });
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
          <ShowcaseSeatMatrix
            data={data}
            seats={seats}
            seatStats={seatStats}
            seatFilter={seatFilter}
            setSeatFilter={setSeatFilter}
            visibleSeats={visibleSeats}
            gridColsClass={gridColsClass}
            glowSeats={glowSeats}
            activeSeatNo={activeSubject?.seatNo ?? null}
            onSelectSeat={(sno) => void handleSelectSeat(sno)}
          />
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
                        ref={rotateBarRef}
                        className="h-full rounded-full bg-[#EA5B18] transition-[width] duration-200"
                        style={{ width: '0%' }}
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
                      pinnedSeatNoRef.current = null;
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

