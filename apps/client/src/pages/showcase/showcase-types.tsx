import React from 'react';
import { hasCompletedChallenge, isParticipatingSeat, type Program, type SeatDashboardItem, type TaskDescription } from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import { apiRequest, getAuthToken } from '../../api/client';

export interface FeaturedRun {
  run_id: string;
  seat_no: number;
  display_names: string[];
  duration_s: number;
  auto_score: number;
  started_at: string;
  program: Program;
  params: Record<string, number>;
  weights?: Record<string, number>;
  seed: number;
}

export interface ShowcaseLiveResponse {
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

export interface SeatReplayResponse {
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
    weights?: Record<string, number>;
    seed: number;
  } | null;
  work: {
    program: Program;
    params: Record<string, number>;
    status: string;
    weights?: Record<string, number>;
    saved_at?: string;
    updated_at?: string;
  } | null;
}

export interface CelebrationEvent {
  id: string;
  seat_no: number;
  display_names: string[];
  duration_s: number;
  auto_score: number;
  unit_title: string;
  expiresAt: number;
}

export const SHOWCASE_TOKEN_KEY = 'yq_showcase_token';
export const SHOWCASE_HANDOFF_KEY = 'yq_showcase_token_handoff';
export const AUTO_ROTATE_MS = 14000;

const pendingTicketExchanges = new Map<string, Promise<string | null>>();
let capturedInitialTicket: string | null = null;
let handoffEpoch = 0;

/**
 * Extract any one-time `ticket` parameter from URL search or hash and immediately strip
 * it from the address bar via `history.replaceState`. Caches the captured ticket briefly
 * at module scope so React 19 StrictMode double-init never loses it before exchange starts.
 */
export function consumeShowcaseHandoffTicketFromUrl(): string | null {
  let ticket: string | null = null;
  try {
    const url = new URL(window.location.href);
    let mutated = false;
    const searchTicket = url.searchParams.get('ticket');
    if (searchTicket) {
      ticket = searchTicket.trim() || null;
      url.searchParams.delete('ticket');
      mutated = true;
    }
    const hash = url.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const hashBase = hash.slice(0, qIdx) || '#/showcase';
      const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
      const hashTicket = hashParams.get('ticket');
      if (!ticket && hashTicket) {
        ticket = hashTicket.trim() || null;
      }
      // Strip any query params from the showcase hash fragment (including legacy fragments)
      url.hash = hashBase;
      mutated = true;
    }
    if (mutated) {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore URL / history errors
  }
  if (ticket) {
    capturedInitialTicket = ticket;
    return ticket;
  }
  return capturedInitialTicket;
}

/**
 * Exchange a one-time showcase handoff ticket for a showcase bearer token.
 * Deduplicated per in-flight ticket so React 19 StrictMode double-mount shares the single
 * POST exchange without double-consuming the ticket; deletes the entry and clears
 * `capturedInitialTicket` once settled so resolved tokens are never retained at module scope.
 */
export function exchangeShowcaseHandoffTicket(ticket: string): Promise<string | null> {
  const clean = ticket.trim();
  if (!clean) return Promise.resolve(null);
  if (capturedInitialTicket === clean) {
    capturedInitialTicket = null;
  }
  const existing = pendingTicketExchanges.get(clean);
  if (existing) return existing;
  const epoch = handoffEpoch;
  let req!: Promise<string | null>;
  req = apiRequest<{ ok?: boolean; token?: string }>('/api/v1/showcase/handoff/exchange', {
    method: 'POST',
    body: { ticket: clean },
    allowWhenSimOffline: true,
  })
    .then((res) => {
      if (epoch !== handoffEpoch) return null;
      if (res.ok && res.token) {
        try {
          sessionStorage.setItem(SHOWCASE_TOKEN_KEY, res.token);
        } catch {
          // ignore storage errors
        }
        return res.token;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      if (capturedInitialTicket === clean) {
        capturedInitialTicket = null;
      }
      if (pendingTicketExchanges.get(clean) === req) {
        pendingTicketExchanges.delete(clean);
      }
    });
  pendingTicketExchanges.set(clean, req);
  return req;
}

export function clearShowcaseHandoffCache(): void {
  handoffEpoch += 1;
  capturedInitialTicket = null;
  pendingTicketExchanges.clear();
}

export function clearShowcaseHandoffStorage(): void {
  clearShowcaseHandoffCache();
  try {
    localStorage.removeItem(SHOWCASE_HANDOFF_KEY);
  } catch {
    // ignore storage errors
  }
  try {
    sessionStorage.removeItem(SHOWCASE_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function extractShowcaseToken(): string | null {
  // Capture and strip any URL query/ticket before reading local/session storage
  consumeShowcaseHandoffTicketFromUrl();
  try {
    const rawHandoff = localStorage.getItem(SHOWCASE_HANDOFF_KEY);
    if (rawHandoff) {
      localStorage.removeItem(SHOWCASE_HANDOFF_KEY);
      const parsed = JSON.parse(rawHandoff) as { token?: string; expires_at?: number };
      if (parsed.token && typeof parsed.expires_at === 'number' && parsed.expires_at > Date.now()) {
        sessionStorage.setItem(SHOWCASE_TOKEN_KEY, parsed.token);
        return parsed.token;
      }
    }
  } catch {
    try {
      localStorage.removeItem(SHOWCASE_HANDOFF_KEY);
    } catch {
      // ignore
    }
  }
  return (
    sessionStorage.getItem(SHOWCASE_TOKEN_KEY) ||
    getAuthToken('teacher') ||
    null
  );
}

export type HeatVisual = 'empty' | 'idle' | 'coding' | 'running' | 'completed' | 'submitted' | 'help';

export function classifySeatHeat(seat: SeatDashboardItem): HeatVisual {
  if (!isParticipatingSeat(seat)) return 'empty';
  if (seat.help_active) return 'help';
  if (seat.status === 'running') return 'running';
  if (hasCompletedChallenge(seat)) return 'completed';
  if (seat.status === 'submitted') return 'submitted';
  if (seat.online || seat.status === 'editing' || seat.status === 'returned' || seat.run_count > 0) {
    return 'coding';
  }
  return 'idle';
}

// The rotation is capped at 12 recent runs. Rank all seats using their recorded results.
export function rankChallengeSeats(seats: SeatDashboardItem[]) {
  return seats.flatMap((seat) => typeof seat.best_auto_score === 'number' && seat.run_count > 0
    ? [{ seat, passed: hasCompletedChallenge(seat), score: seat.best_auto_score }]
    : [])
    .sort((a, b) =>
      Number(b.passed) - Number(a.passed) || b.score - a.score ||
      (a.seat.best_duration_s ?? Infinity) - (b.seat.best_duration_s ?? Infinity) ||
      a.seat.run_count - b.seat.run_count || a.seat.seat_no - b.seat.seat_no);
}

export function formatTimeMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** Lightweight Python syntax coloring for dark big-screen code trace */
export function renderColoredPython(line: string): React.ReactNode {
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

export const HEAT_STYLE: Record<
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
  submitted: {
    tile: 'border-violet-400/45 bg-violet-950/30 text-violet-100 hover:border-violet-400',
    bar: 'bg-violet-400',
    dot: 'bg-violet-400',
    label: '已交未达标',
    metricCls: 'text-violet-200',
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
