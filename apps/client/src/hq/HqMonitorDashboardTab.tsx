import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  HardDrive,
  Info,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
  XCircle,
  Zap,
} from 'lucide-react';
import { hqRequest } from './hq-api';
import type { HqMonitorHistoryPoint, HqMonitorSnapshotResp, HqTab } from './hq-types';

interface Props {
  active: boolean;
  initialFullscreen?: boolean;
  onSwitchTab: (tab: HqTab) => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (d > 0) return `${d}天 ${h}时 ${m}分`;
  if (h > 0) return `${h}时 ${m}分 ${r}秒`;
  if (m > 0) return `${m}分 ${r}秒`;
  return `${r}秒`;
}

function formatRelativeAge(sec: number | null): string {
  if (sec == null) return '从未上报';
  if (sec < 5) return '刚刚';
  if (sec < 60) return `${sec} 秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
  return `${Math.floor(sec / 86400)} 天前`;
}

function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      hour12: false,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso.slice(0, 19);
  }
}

interface DualSeriesChartProps {
  title: string;
  subtitle: string;
  unit: string;
  dark: boolean;
  data: HqMonitorHistoryPoint[];
  seriesA: {
    label: string;
    color: string;
    fill: string;
    accessor: (p: HqMonitorHistoryPoint) => number;
  };
  seriesB?: {
    label: string;
    color: string;
    fill: string;
    accessor: (p: HqMonitorHistoryPoint) => number;
  };
  fixedMax?: number;
}

const DualSeriesChart: React.FC<DualSeriesChartProps> = ({
  title,
  subtitle,
  unit,
  dark,
  data,
  seriesA,
  seriesB,
  fixedMax,
}) => {
  const width = 460;
  const height = 148;
  const padL = 34;
  const padR = 12;
  const padT = 14;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const points = data.length >= 2 ? data : data.length === 1 ? [data[0], data[0]] : [];

  const { maxVal, pathA, areaA, pathB, areaB, lastA, lastB } = useMemo(() => {
    if (points.length === 0) {
      return { maxVal: fixedMax ?? 100, pathA: '', areaA: '', pathB: '', areaB: '', lastA: 0, lastB: 0 };
    }
    const valsA = points.map(seriesA.accessor);
    const valsB = seriesB ? points.map(seriesB.accessor) : [];
    const rawMax = Math.max(...valsA, ...(valsB.length ? valsB : [0]), 1);
    const yMax = fixedMax ?? Math.max(10, Math.ceil(rawMax * 1.25));

    const toCoords = (vals: number[]) =>
      vals.map((v, idx) => {
        const x = padL + (points.length === 1 ? plotW : (idx / (points.length - 1)) * plotW);
        const clamped = Math.max(0, Math.min(yMax, v));
        const y = padT + plotH - (clamped / yMax) * plotH;
        return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
      });

    const buildLine = (coords: Array<{ x: number; y: number }>) =>
      coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');

    const buildArea = (coords: Array<{ x: number; y: number }>) => {
      if (!coords.length) return '';
      const baseY = (padT + plotH).toFixed(1);
      return `${buildLine(coords)} L${coords[coords.length - 1].x},${baseY} L${coords[0].x},${baseY} Z`;
    };

    const cA = toCoords(valsA);
    const cB = seriesB ? toCoords(valsB) : [];
    return {
      maxVal: yMax,
      pathA: buildLine(cA),
      areaA: buildArea(cA),
      pathB: cB.length ? buildLine(cB) : '',
      areaB: cB.length ? buildArea(cB) : '',
      lastA: valsA[valsA.length - 1] ?? 0,
      lastB: valsB.length ? valsB[valsB.length - 1] ?? 0 : 0,
    };
  }, [points, seriesA, seriesB, fixedMax, plotW, plotH]);

  const gridLines = [0, 0.5, 1];
  const firstLabel = points[0]?.label ?? '';
  const midLabel = points[Math.floor(points.length / 2)]?.label ?? '';
  const lastLabel = points[points.length - 1]?.label ?? '';

  return (
    <div
      className={`rounded-2xl border p-4 transition ${
        dark
          ? 'border-[#1E2E4A] bg-[#0F182B]/90 shadow-lg shadow-black/20'
          : 'border-[#E2E8F0] bg-white shadow-2xs'
      }`}
    >
      <div className="mb-2.5 flex items-start justify-between gap-2">
        <div>
          <div className={`text-[13.5px] font-black ${dark ? 'text-slate-100' : 'text-[#0F172A]'}`}>{title}</div>
          <div className={`text-[11px] ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>{subtitle}</div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3 text-[11px] font-bold tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seriesA.color }} />
            <span className={dark ? 'text-slate-300' : 'text-[#475569]'}>{seriesA.label}</span>
            <span style={{ color: seriesA.color }}>
              {lastA}
              {unit}
            </span>
          </span>
          {seriesB ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seriesB.color }} />
              <span className={dark ? 'text-slate-300' : 'text-[#475569]'}>{seriesB.label}</span>
              <span style={{ color: seriesB.color }}>
                {lastB}
                {unit}
              </span>
            </span>
          ) : null}
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-[148px] w-full overflow-visible">
        {gridLines.map((ratio) => {
          const y = padT + plotH * (1 - ratio);
          const v = Math.round(maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={dark ? '#1E2E4A' : '#E2E8F0'}
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="10"
                fill={dark ? '#64748B' : '#94A3B8'}
                fontFamily="ui-monospace, SFMono-Regular, monospace"
              >
                {v}
              </text>
            </g>
          );
        })}

        {areaB ? <path d={areaB} fill={seriesB?.fill} /> : null}
        {areaA ? <path d={areaA} fill={seriesA.fill} /> : null}
        {pathB ? (
          <path d={pathB} fill="none" stroke={seriesB?.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        ) : null}
        {pathA ? (
          <path d={pathA} fill="none" stroke={seriesA.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ) : null}

        {firstLabel ? (
          <>
            <text x={padL} y={height - 4} fontSize="10" fill={dark ? '#64748B' : '#94A3B8'} fontFamily="monospace">
              {firstLabel}
            </text>
            <text
              x={padL + plotW / 2}
              y={height - 4}
              textAnchor="middle"
              fontSize="10"
              fill={dark ? '#64748B' : '#94A3B8'}
              fontFamily="monospace"
            >
              {midLabel}
            </text>
            <text
              x={width - padR}
              y={height - 4}
              textAnchor="end"
              fontSize="10"
              fill={dark ? '#64748B' : '#94A3B8'}
              fontFamily="monospace"
            >
              {lastLabel}
            </text>
          </>
        ) : null}
      </svg>
    </div>
  );
};

interface ResourceBarProps {
  label: string;
  detail: string;
  pct: number;
  dark: boolean;
  tone?: 'auto' | 'blue' | 'emerald';
}

const ResourceBar: React.FC<ResourceBarProps> = ({ label, detail, pct, dark, tone = 'auto' }) => {
  const safePct = Math.max(0, Math.min(100, pct));
  const barColor =
    tone === 'emerald'
      ? 'bg-emerald-500'
      : tone === 'blue'
      ? 'bg-sky-500'
      : safePct >= 85
      ? 'bg-rose-500'
      : safePct >= 65
      ? 'bg-amber-500'
      : 'bg-emerald-500';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className={`font-bold ${dark ? 'text-slate-200' : 'text-[#334155]'}`}>{label}</span>
        <span className={`font-mono font-semibold tabular-nums ${dark ? 'text-slate-300' : 'text-[#475569]'}`}>
          {detail} <span className="ml-1 opacity-75">({safePct.toFixed(1)}%)</span>
        </span>
      </div>
      <div className={`h-2 w-full overflow-hidden rounded-full ${dark ? 'bg-[#1A2844]' : 'bg-[#E2E8F0]'}`}>
        <div className={`h-full rounded-full transition-all duration-500 ${barColor}`} style={{ width: `${Math.max(2, safePct)}%` }} />
      </div>
    </div>
  );
};

export const HqMonitorDashboardTab: React.FC<Props> = ({ active, initialFullscreen = false, onSwitchTab }) => {
  const [snapshot, setSnapshot] = useState<HqMonitorSnapshotResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intervalSec, setIntervalSec] = useState<number>(5);
  const [paused, setPaused] = useState(false);
  const [fullscreen, setFullscreen] = useState(initialFullscreen);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  );

  const fetchSnapshot = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await hqRequest<HqMonitorSnapshotResp>('/monitor/snapshot');
      setSnapshot(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '监控数据拉取失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Real-time digital clock
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => {
      setClockText(
        new Date().toLocaleString('zh-CN', {
          hour12: false,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      );
    }, 1000);
    return () => window.clearInterval(t);
  }, [active]);

  // Polling loop
  useEffect(() => {
    if (!active) return;
    void fetchSnapshot(false);
    if (paused) return;
    const t = window.setInterval(() => {
      void fetchSnapshot(true);
    }, intervalSec * 1000);
    return () => window.clearInterval(t);
  }, [active, paused, intervalSec, fetchSnapshot]);

  // Escape exits fullscreen NOC mode
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false);
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const toggleFullscreen = () => {
    const next = !fullscreen;
    setFullscreen(next);
    if (next) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  if (!active) return null;

  const dark = fullscreen;
  const rt = snapshot?.runtime;
  const db = snapshot?.database;
  const rd = snapshot?.redis;
  const tr = snapshot?.api_traffic;
  const fl = snapshot?.fleet;

  const healthMeta =
    snapshot?.health_status === 'critical'
      ? {
          label: '存在严重告警',
          ring: dark ? 'bg-rose-500/20 text-rose-300 ring-rose-500/40' : 'bg-rose-50 text-rose-700 ring-rose-200',
          dot: 'bg-rose-500',
        }
      : snapshot?.health_status === 'degraded'
      ? {
          label: '运行正常 · 存在待关注项',
          ring: dark ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40' : 'bg-amber-50 text-amber-700 ring-amber-200',
          dot: 'bg-amber-500',
        }
      : {
          label: '全链路健康运行中',
          ring: dark ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/40' : 'bg-emerald-50 text-emerald-700 ring-emerald-200',
          dot: 'bg-emerald-500',
        };

  const serviceIcon = (id: string) => {
    if (id === 'spring_boot') return Server;
    if (id === 'postgres') return Database;
    if (id === 'redis') return Zap;
    return Radio;
  };

  const hikariPct = db?.hikari.max_pool_size ? (db.hikari.active * 100) / db.hikari.max_pool_size : 0;

  return (
    <div
      className={
        dark
          ? 'fixed inset-0 z-50 overflow-y-auto bg-[#070D19] px-6 py-5 text-slate-100'
          : 'space-y-5'
      }
    >
      <div className={dark ? 'mx-auto max-w-[1680px] space-y-5' : 'space-y-5'}>
        {/* 顶栏：大屏态势总控条 */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-4 ${
            dark
              ? 'border-[#1E2E4A] bg-gradient-to-r from-[#0E1830] via-[#101D38] to-[#0C1528] shadow-xl shadow-black/30'
              : 'border-[#E2E8F0] bg-white shadow-2xs'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3.5">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                dark ? 'bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30' : 'bg-[#EAEFFA] text-[#0E3386]'
              }`}
            >
              <Activity className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className={`text-xl font-black tracking-tight ${dark ? 'text-white' : 'text-[#0F172A]'}`}>
                  YQ Arena OS 教育版 · 系统与服务实时监控大屏
                </h1>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-bold ring-1 ${healthMeta.ring}`}>
                  <span className={`h-2 w-2 animate-pulse rounded-full ${healthMeta.dot}`} />
                  {healthMeta.label}
                  {snapshot ? ` · ${snapshot.health_score}分` : ''}
                </span>
              </div>
              <div className={`mt-1 flex flex-wrap items-center gap-3 text-xs ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>
                <span className="inline-flex items-center gap-1 font-mono">
                  <Clock className="h-3.5 w-3.5" />
                  {clockText}
                </span>
                <span>域名：{typeof window !== 'undefined' ? window.location.host : 'edu.arena.yuanqee.cn'}</span>
                {snapshot ? <span>版本：v{snapshot.version}</span> : null}
                {rt ? <span>持续运行时长：{formatDuration(rt.uptime_seconds)}</span> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex items-center rounded-xl border p-0.5 text-xs font-bold ${
                dark ? 'border-[#1E2E4A] bg-[#0A1120]' : 'border-[#E2E8F0] bg-[#F8FAFC]'
              }`}
            >
              {[5, 10, 30].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setIntervalSec(s);
                    setPaused(false);
                  }}
                  className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${
                    !paused && intervalSec === s
                      ? dark
                        ? 'bg-sky-500/25 text-sky-300'
                        : 'bg-[#0E3386] text-white'
                      : dark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {s}s
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                title={paused ? '恢复自动刷新' : '暂停自动刷新'}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition cursor-pointer ${
                  paused
                    ? 'bg-amber-500/20 text-amber-500'
                    : dark
                    ? 'text-slate-400 hover:text-slate-200'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {paused ? '已暂停' : '实时'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void fetchSnapshot(false)}
              disabled={loading}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                dark
                  ? 'border-[#1E2E4A] bg-[#0F182B] text-slate-200 hover:border-sky-500/50 hover:text-white'
                  : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                dark
                  ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                  : 'bg-[#0E3386] text-white shadow-xs hover:bg-[#1742A4]'
              }`}
            >
              {dark ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              {dark ? '退出全屏大屏 (ESC)' : '进入全屏大屏'}
            </button>
          </div>
        </div>

        {error ? (
          <div className="rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
            监控拉取异常：{error}
          </div>
        ) : null}

        {/* 第一层：四大核心服务实时健康矩阵 */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {(snapshot?.services ?? []).map((svc) => {
            const Icon = serviceIcon(svc.id);
            const isUp = svc.status === 'UP';
            const isDown = svc.status === 'DOWN';
            const badgeCls = isUp
              ? dark
                ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/40'
                : 'bg-emerald-50 text-emerald-700 ring-emerald-200'
              : isDown
              ? dark
                ? 'bg-rose-500/20 text-rose-300 ring-rose-500/40'
                : 'bg-rose-50 text-rose-700 ring-rose-200'
              : dark
              ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
              : 'bg-amber-50 text-amber-700 ring-amber-200';
            return (
              <div
                key={svc.id}
                className={`rounded-2xl border p-4 transition ${
                  dark
                    ? 'border-[#1E2E4A] bg-[#0F182B]/90 hover:border-sky-500/40'
                    : 'border-[#E2E8F0] bg-white shadow-2xs hover:border-[#CBD5E1]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                        dark ? 'bg-[#172542] text-sky-400' : 'bg-[#F1F5F9] text-[#0E3386]'
                      }`}
                    >
                      <Icon className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <div className={`text-[14px] font-black ${dark ? 'text-white' : 'text-[#0F172A]'}`}>{svc.name}</div>
                      <div className={`font-mono text-[11px] ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>{svc.endpoint}</div>
                    </div>
                  </div>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-black ring-1 ${badgeCls}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${isUp ? 'bg-emerald-500 animate-pulse' : isDown ? 'bg-rose-500' : 'bg-amber-500'}`} />
                    {svc.status}
                  </span>
                </div>

                <div className={`mt-3 text-xs font-semibold ${dark ? 'text-sky-300' : 'text-[#0E3386]'}`}>{svc.version}</div>
                <div className={`mt-1.5 text-xs leading-relaxed ${dark ? 'text-slate-300' : 'text-[#475569]'}`}>{svc.summary}</div>

                <div
                  className={`mt-3 flex items-center justify-between border-t pt-2.5 text-[11px] font-mono ${
                    dark ? 'border-[#1B2A45] text-slate-400' : 'border-[#F1F5F9] text-[#64748B]'
                  }`}
                >
                  <span>
                    {svc.id === 'school_fleet'
                      ? `授权席位利用率 ${fl?.seat_usage_pct ?? 0}%`
                      : `平均/探针延迟 ${svc.latency_ms} ms`}
                  </span>
                  <span className={isUp ? 'text-emerald-500 font-bold' : 'text-amber-500 font-bold'}>
                    {isUp ? '健康' : isDown ? '离线' : '关注'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* 第二层：三组实时时序趋势曲线 */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <DualSeriesChart
            title="JVM 堆内存与 CPU 趋势"
            subtitle="每 10 秒采样（近 6 分钟窗口）"
            unit="%"
            dark={dark}
            data={snapshot?.history ?? []}
            fixedMax={100}
            seriesA={{
              label: 'JVM 堆内存',
              color: '#38BDF8',
              fill: dark ? 'rgba(56,189,248,0.16)' : 'rgba(56,189,248,0.14)',
              accessor: (p) => p.heap_pct,
            }}
            seriesB={{
              label: '系统 CPU',
              color: '#F59E0B',
              fill: dark ? 'rgba(245,158,11,0.14)' : 'rgba(245,158,11,0.10)',
              accessor: (p) => p.cpu_pct,
            }}
          />
          <DualSeriesChart
            title="PostgreSQL / Redis 延迟"
            subtitle="数据库探针与 Redis PING 耗时"
            unit="ms"
            dark={dark}
            data={snapshot?.history ?? []}
            seriesA={{
              label: 'PostgreSQL',
              color: '#10B981',
              fill: dark ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.14)',
              accessor: (p) => p.db_ms,
            }}
            seriesB={{
              label: 'Redis 7',
              color: '#EA5B18',
              fill: dark ? 'rgba(234,91,24,0.14)' : 'rgba(234,91,24,0.10)',
              accessor: (p) => p.redis_ms,
            }}
          />
          <DualSeriesChart
            title="API 吞吐与校端在线席位"
            subtitle="近 1 分钟请求频次与实时上机数"
            unit=""
            dark={dark}
            data={snapshot?.history ?? []}
            seriesA={{
              label: '请求/分钟',
              color: '#818CF8',
              fill: dark ? 'rgba(129,140,248,0.18)' : 'rgba(129,140,248,0.14)',
              accessor: (p) => p.req_per_min,
            }}
            seriesB={{
              label: '在线席位',
              color: '#2DD4BF',
              fill: dark ? 'rgba(45,212,191,0.14)' : 'rgba(45,212,191,0.10)',
              accessor: (p) => p.online_seats,
            }}
          />
        </div>

        {/* 第三层：左(运行资源水位 + 加密存储与备份) + 右(智能巡检告警中心) */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div
            className={`space-y-4 rounded-2xl border p-5 xl:col-span-7 ${
              dark ? 'border-[#1E2E4A] bg-[#0F182B]/90' : 'border-[#E2E8F0] bg-white shadow-2xs'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className={`h-4.5 w-4.5 ${dark ? 'text-sky-400' : 'text-[#0E3386]'}`} />
                <h2 className={`text-[15px] font-black ${dark ? 'text-white' : 'text-[#0F172A]'}`}>
                  主机与中间件实时资源水位
                </h2>
              </div>
              <div className={`font-mono text-[11px] ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>
                {rt ? `${rt.os_name} · ${rt.available_processors} vCPU · Load ${rt.system_load_avg_1m}` : '加载中...'}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <ResourceBar
                label="JVM 堆内存 (Heap)"
                detail={rt ? `${rt.jvm_heap_used_mb} / ${rt.jvm_heap_max_mb} MB` : '—'}
                pct={rt?.jvm_heap_usage_pct ?? 0}
                dark={dark}
              />
              <ResourceBar
                label="宿主机内存 (RAM)"
                detail={rt ? `${rt.host_ram_used_gb} / ${rt.host_ram_total_gb} GB` : '—'}
                pct={rt?.host_ram_usage_pct ?? 0}
                dark={dark}
              />
              <ResourceBar
                label="宿主机根分区磁盘"
                detail={rt ? `剩余 ${rt.disk_free_gb} / ${rt.disk_total_gb} GB` : '—'}
                pct={rt?.disk_usage_pct ?? 0}
                dark={dark}
              />
              <ResourceBar
                label="HikariCP 连接池"
                detail={db ? `活跃 ${db.hikari.active} · 空闲 ${db.hikari.idle} / ${db.hikari.max_pool_size}` : '—'}
                pct={hikariPct}
                dark={dark}
                tone="blue"
              />
            </div>

            {/* 底层运行关键指标条 */}
            <div className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-4">
              {[
                {
                  label: 'JVM 线程 / GC',
                  val: rt ? `${rt.jvm_threads_live} (峰 ${rt.jvm_threads_peak})` : '—',
                  sub: rt ? `GC ${rt.jvm_gc_count}次 · ${rt.jvm_gc_time_ms}ms` : '',
                },
                {
                  label: 'API 请求分布',
                  val: tr ? `${tr.total_requests} 次` : '—',
                  sub: tr ? `2xx:${tr.status_2xx} · 4xx:${tr.status_4xx} · 5xx:${tr.status_5xx}` : '',
                },
                {
                  label: '主密钥与密文库',
                  val: db ? `AES-256-GCM (${db.key_version})` : '—',
                  sub: db ? `磁盘明文 ${db.disk_plaintext_files} 个 · 密文 ${db.vault_files} 份` : '',
                },
                {
                  label: 'PostgreSQL 每日备份',
                  val: db?.backup.available ? `${db.backup.latest_size_kb} KB (共${db.backup.backup_count}份)` : '待首次归档',
                  sub: db?.backup.latest_at ? `最新：${formatTimeShort(db.backup.latest_at)}` : 'systemd 每日 03:15',
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`rounded-xl border px-3 py-2.5 ${
                    dark ? 'border-[#1B2A45] bg-[#0A1120]/90' : 'border-[#E2E8F0] bg-[#F8FAFC]'
                  }`}
                >
                  <div className={`text-[11px] font-bold ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>{item.label}</div>
                  <div className={`mt-1 truncate font-mono text-[13px] font-black tabular-nums ${dark ? 'text-white' : 'text-[#0F172A]'}`}>
                    {item.val}
                  </div>
                  <div className={`mt-0.5 truncate text-[10.5px] ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>{item.sub}</div>
                </div>
              ))}
            </div>
          </div>

          {/* 智能巡检与告警流 */}
          <div
            className={`flex flex-col rounded-2xl border p-5 xl:col-span-5 ${
              dark ? 'border-[#1E2E4A] bg-[#0F182B]/90' : 'border-[#E2E8F0] bg-white shadow-2xs'
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className={`h-4.5 w-4.5 ${dark ? 'text-amber-400' : 'text-[#EA5B18]'}`} />
                <h2 className={`text-[15px] font-black ${dark ? 'text-white' : 'text-[#0F172A]'}`}>
                  智能巡检与实时告警中心
                </h2>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                  dark ? 'bg-[#172542] text-slate-300' : 'bg-[#F1F5F9] text-[#475569]'
                }`}
              >
                {(snapshot?.alerts ?? []).length} 项提示
              </span>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto max-h-[260px] pr-1">
              {(snapshot?.alerts ?? []).length === 0 ? (
                <div
                  className={`flex h-40 flex-col items-center justify-center rounded-xl border border-dashed text-center ${
                    dark ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300' : 'border-emerald-200 bg-emerald-50/50 text-emerald-700'
                  }`}
                >
                  <CheckCircle2 className="h-7 w-7" />
                  <div className="mt-2 text-sm font-black">全链路指标健康，无异常告警</div>
                  <div className="mt-0.5 text-xs opacity-80">PostgreSQL、Redis 7、JVM 与校端心跳均运行正常</div>
                </div>
              ) : (
                (snapshot?.alerts ?? []).map((a) => {
                  const cfg =
                    a.severity === 'critical'
                      ? {
                          Icon: XCircle,
                          box: dark ? 'border-rose-500/40 bg-rose-500/10' : 'border-rose-200 bg-rose-50/70',
                          badge: dark ? 'bg-rose-500/25 text-rose-300' : 'bg-rose-100 text-rose-700',
                          text: dark ? 'text-rose-200' : 'text-rose-900',
                        }
                      : a.severity === 'warn'
                      ? {
                          Icon: AlertTriangle,
                          box: dark ? 'border-amber-500/35 bg-amber-500/10' : 'border-amber-200 bg-amber-50/70',
                          badge: dark ? 'bg-amber-500/25 text-amber-300' : 'bg-amber-100 text-amber-800',
                          text: dark ? 'text-amber-100' : 'text-amber-950',
                        }
                      : {
                          Icon: Info,
                          box: dark ? 'border-sky-500/30 bg-sky-500/10' : 'border-[#DBEAFE] bg-[#F8FBFF]',
                          badge: dark ? 'bg-sky-500/25 text-sky-300' : 'bg-[#EAEFFA] text-[#0E3386]',
                          text: dark ? 'text-slate-100' : 'text-[#0F172A]',
                        };
                  return (
                    <div
                      key={a.id}
                      className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${cfg.box}`}
                    >
                      <div className="flex items-start gap-2.5">
                        <cfg.Icon className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-black ${cfg.badge}`}>{a.source}</span>
                            <span className={`text-xs font-black ${cfg.text}`}>{a.title}</span>
                          </div>
                          <div className={`mt-1 text-[11.5px] leading-snug ${dark ? 'text-slate-300' : 'text-[#475569]'}`}>
                            {a.detail}
                          </div>
                        </div>
                      </div>
                      {!dark && a.target_tab !== 'monitor' ? (
                        <button
                          type="button"
                          onClick={() => onSwitchTab(a.target_tab)}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-white/80 px-2 py-1 text-[11px] font-bold text-[#0E3386] ring-1 ring-[#CBD5E1] hover:bg-white cursor-pointer"
                        >
                          查看
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* 第四层：全国纳管校端实时心跳监控矩阵 + 近期 API 实时链路流 */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* 校端节点监控矩阵 */}
          <div
            className={`rounded-2xl border p-5 xl:col-span-8 ${
              dark ? 'border-[#1E2E4A] bg-[#0F182B]/90' : 'border-[#E2E8F0] bg-white shadow-2xs'
            }`}
          >
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className={`h-4.5 w-4.5 ${dark ? 'text-emerald-400' : 'text-[#0E3386]'}`} />
                <h2 className={`text-[15px] font-black ${dark ? 'text-white' : 'text-[#0F172A]'}`}>
                  全国纳管校端实时心跳监控矩阵
                </h2>
              </div>
              <div className={`flex flex-wrap items-center gap-2 text-xs font-bold ${dark ? 'text-slate-300' : 'text-[#475569]'}`}>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-emerald-500">
                  <Wifi className="h-3.5 w-3.5" />
                  90s 实时心跳：{fl?.live_redis_online_nodes ?? 0}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-sky-500">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  强 HMAC 验签：{fl?.strict_hmac_nodes ?? 0}/{fl?.total_nodes ?? 0}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr
                    className={`border-b text-[11px] font-bold ${
                      dark ? 'border-[#1E2E4A] text-slate-400' : 'border-[#E2E8F0] text-[#64748B]'
                    }`}
                  >
                    <th className="pb-2.5 pr-3">学校 / 机房节点</th>
                    <th className="pb-2.5 pr-3">硬件序列号与鉴权</th>
                    <th className="pb-2.5 pr-3">实时在线态</th>
                    <th className="pb-2.5 pr-3">上机席位</th>
                    <th className="pb-2.5 pr-3">授权状态</th>
                    <th className="pb-2.5 text-right">最近心跳</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${dark ? 'divide-[#172542]' : 'divide-[#F1F5F9]'}`}>
                  {(fl?.nodes ?? []).map((n) => (
                    <tr key={n.org_id} className={dark ? 'hover:bg-[#14223D]/60' : 'hover:bg-[#F8FAFC]'}>
                      <td className="py-2.5 pr-3">
                        <div className={`font-black ${dark ? 'text-white' : 'text-[#0F172A]'}`}>{n.school_name}</div>
                        <div className={`text-[11px] ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>
                          {n.venue_name} · {n.org_code}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className={`font-mono text-[11.5px] font-bold ${dark ? 'text-slate-200' : 'text-[#334155]'}`}>
                          {n.server_serial}
                        </div>
                        <span
                          className={`mt-0.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            n.device_auth_mode === 'strict_hmac'
                              ? dark
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-emerald-50 text-emerald-700'
                              : dark
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          <ShieldCheck className="h-3 w-3" />
                          {n.device_auth_mode}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        {n.live_redis_online ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-black text-emerald-500">
                            <span className="h-2 w-2 animate-ping rounded-full bg-emerald-400" />
                            实时在线
                          </span>
                        ) : n.network_status === 'online' ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-500">
                            <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                            已联网
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              dark ? 'bg-slate-700/60 text-slate-400' : 'bg-[#F1F5F9] text-[#64748B]'
                            }`}
                          >
                            <WifiOff className="h-3 w-3" />
                            离线
                          </span>
                        )}
                        {n.cloud_locked ? (
                          <span className="ml-1 inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-black text-rose-500">
                            <Lock className="h-2.5 w-2.5" />
                            已锁机
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="w-24">
                          <div className={`flex justify-between font-mono text-[11px] ${dark ? 'text-slate-300' : 'text-[#334155]'}`}>
                            <span>{n.online_seats}</span>
                            <span className="opacity-60">/{n.authorized_seats}</span>
                          </div>
                          <div className={`mt-1 h-1.5 w-full overflow-hidden rounded-full ${dark ? 'bg-[#1A2844]' : 'bg-[#E2E8F0]'}`}>
                            <div
                              className="h-full rounded-full bg-sky-500"
                              style={{ width: `${Math.min(100, Math.max(4, n.seat_usage_pct))}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className={`font-mono text-[11px] font-bold ${dark ? 'text-slate-200' : 'text-[#0F172A]'}`}>{n.sku}</div>
                        <div
                          className={`text-[10.5px] font-bold ${
                            n.license_status === 'active'
                              ? 'text-emerald-500'
                              : n.license_status === 'expiring'
                              ? 'text-amber-500'
                              : 'text-rose-500'
                          }`}
                        >
                          {n.license_status === 'active'
                            ? '授权有效'
                            : n.license_status === 'expiring'
                            ? `即将到期 (${n.days_until_expiry ?? '?'}天)`
                            : n.license_status}
                        </div>
                      </td>
                      <td className={`py-2.5 text-right font-mono text-[11px] ${dark ? 'text-slate-300' : 'text-[#475569]'}`}>
                        {formatRelativeAge(n.heartbeat_age_sec)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 近期 API 实时链路追踪流 */}
          <div
            className={`flex flex-col rounded-2xl border p-5 xl:col-span-4 ${
              dark ? 'border-[#1E2E4A] bg-[#0F182B]/90' : 'border-[#E2E8F0] bg-white shadow-2xs'
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className={`h-4.5 w-4.5 ${dark ? 'text-indigo-400' : 'text-[#0E3386]'}`} />
                <h2 className={`text-[15px] font-black ${dark ? 'text-white' : 'text-[#0F172A]'}`}>
                  实时 API 链路追踪流
                </h2>
              </div>
              <span className={`font-mono text-[11px] font-bold ${dark ? 'text-slate-400' : 'text-[#64748B]'}`}>
                均耗时 {tr?.avg_latency_ms ?? 0}ms · 峰 {tr?.max_latency_ms ?? 0}ms
              </span>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto max-h-[300px] pr-1 font-mono text-[11px]">
              {(tr?.recent_requests ?? []).length === 0 ? (
                <div className={`py-10 text-center text-xs ${dark ? 'text-slate-500' : 'text-[#94A3B8]'}`}>
                  暂无近期业务请求记录
                </div>
              ) : (
                (tr?.recent_requests ?? []).map((r, idx) => {
                  const ok = r.status < 400;
                  const warn = r.status >= 400 && r.status < 500;
                  return (
                    <div
                      key={`${r.trace_id}-${idx}`}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                        dark ? 'border-[#1B2A45] bg-[#0A1120]' : 'border-[#F1F5F9] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-black ${
                              ok
                                ? 'bg-emerald-500/20 text-emerald-500'
                                : warn
                                ? 'bg-amber-500/20 text-amber-500'
                                : 'bg-rose-500/20 text-rose-500'
                            }`}
                          >
                            {r.status}
                          </span>
                          <span className={`font-black ${dark ? 'text-sky-300' : 'text-[#0E3386]'}`}>{r.method}</span>
                          <span className={`truncate ${dark ? 'text-slate-200' : 'text-[#334155]'}`}>{r.path}</span>
                        </div>
                        <div className={`mt-0.5 flex items-center gap-2 text-[10px] ${dark ? 'text-slate-500' : 'text-[#94A3B8]'}`}>
                          <span>trace:{r.trace_id}</span>
                          <span>{formatTimeShort(r.ts).slice(-8)}</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-bold tabular-nums ${
                          r.cost_ms > 200 ? 'text-amber-500' : dark ? 'text-slate-300' : 'text-[#475569]'
                        }`}
                      >
                        {r.cost_ms}ms
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
