import React from 'react';
import { Hand, Medal } from 'lucide-react';
import type { SeatDashboardItem } from '@yq-edu/shared';
import {
  classifySeatHeat,
  HEAT_STYLE,
  type HeatVisual,
  type ShowcaseLiveResponse,
} from './showcase-types';

export interface ShowcaseSeatStats {
  counts: Record<HeatVisual, number>;
  activeTotal: number;
  helpSeats: SeatDashboardItem[];
  leaderboard: SeatDashboardItem[];
}

export interface ShowcaseSeatMatrixProps {
  data: ShowcaseLiveResponse | null;
  seats: SeatDashboardItem[];
  seatStats: ShowcaseSeatStats;
  seatFilter: 'all' | 'active';
  setSeatFilter: (v: 'all' | 'active') => void;
  visibleSeats: SeatDashboardItem[];
  gridColsClass: string;
  glowSeats: Record<number, number>;
  activeSeatNo: number | null;
  onSelectSeat: (seatNo: number) => void;
}

export const ShowcaseSeatMatrix: React.FC<ShowcaseSeatMatrixProps> = React.memo(({
  data,
  seats,
  seatStats,
  seatFilter,
  setSeatFilter,
  visibleSeats,
  gridColsClass,
  glowSeats,
  activeSeatNo,
  onSelectSeat,
}) => (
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
                  {seatStats.counts.submitted > 0 && (
                    <div className="h-full bg-violet-400 transition-all duration-500"
                      style={{ width: `${(seatStats.counts.submitted / seatStats.activeTotal) * 100}%` }} />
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
                        ['submitted', seatStats.counts.submitted],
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
                            onClick={() => onSelectSeat(hs.seat_no)}
                            className="rounded-md border border-rose-500/60 bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-rose-200 transition hover:bg-rose-500/40 cursor-pointer"
                          >
                            {String(hs.seat_no).padStart(2, '0')}号
                          </button>
                        ))}
                      </>
                    )}
                    {data?.session?.paused && (
                      <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                        课堂已暂停
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 45-Seat Architectural Heatmap Grid */}
            <div className={`yq-showcase-scroll yq-contain-pane grid min-h-0 flex-1 ${gridColsClass} gap-2 overflow-y-auto pr-0.5`}>
              {visibleSeats.map((seat, seatIdx) => {
                const heat = classifySeatHeat(seat);
                const st = HEAT_STYLE[heat];
                const isSelected = activeSeatNo === seat.seat_no;
                const isGlowing = Boolean(glowSeats[seat.seat_no]);
                const deferCls = seatIdx >= 15 ? 'yq-defer-tile ' : '';

                if (heat === 'empty') {
                  return (
                    <button
                      key={seat.seat_no}
                      type="button"
                      data-testid={`showcase-seat-${seat.seat_no}`}
                      onClick={() => onSelectSeat(seat.seat_no)}
                      className={`${deferCls}group relative flex flex-col items-center justify-center rounded-xl border transition cursor-pointer ${st.tile} ${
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
                    onClick={() => onSelectSeat(seat.seat_no)}
                    className={`${deferCls}relative flex flex-col justify-between overflow-hidden rounded-xl border text-left transition cursor-pointer ${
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
                        <span className="shrink-0 rounded bg-white/15 px-1 py-0.5 text-[9px] font-bold leading-none text-white">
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
                        onClick={() => onSelectSeat(s.seat_no)}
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
));
