import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { programToPythonLines } from '@yq-edu/shared';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { apiRequest } from '../../api/client';
import { useI18n } from '../../i18n';
import { interpolateFrame } from '../../sim3d/sim-math';
import { SimViewport3D } from '../../sim3d/SimViewport3D';
import type { ReplayPayload, ReviewTarget } from './teacher-types';

/** Read-only simulation of a specific hand-in or historical run. Never submits a new run. */
export default function TeacherWorkReview({ target, onClose }: { target: ReviewTarget; onClose: () => void }) {
  const { tx, tUnit, tOutcome, locale } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ReplayPayload | null>(null);
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const clock = useRef(0);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ seat_no: String(target.seat_no), unit_id: target.unit_id });
    if (target.run_id) q.set('run_id', target.run_id);
    apiRequest<ReplayPayload>(`/api/v1/sessions/${encodeURIComponent(target.session_id)}/replay?${q}`, { role: 'teacher' })
      .then((res) => {
        if (cancelled) return;
        const record = target.run_id ? res.selected_run : res.work;
        if (!record || record.session_id !== target.session_id || record.unit_id !== target.unit_id ||
            record.seat_no !== target.seat_no || (target.student_no && !record.student_nos.includes(target.student_no)) ||
            (target.work_id && res.work?.work_id !== target.work_id) ||
            (target.run_id && res.selected_run?.run_id !== target.run_id)) {
          setError(true);
          return;
        }
        setData(res);
      }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [target]);
  const record = target.run_id ? data?.selected_run : data?.work;
  const preview = useMemo(() => {
    if (!data || !record || !Array.isArray(record.program?.blocks)) return null;
    try {
      const engine = new LightweightKinematicBackend();
      engine.loadScene(data.scene, data.task.scene.anchors);
      const result = engine.executeProgram(data.task, record.program, record.params, {
        allowedBlocks: data.task.blocks.whitelist, customWeights: record.weights,
        seed: 'seed' in record ? record.seed : data.task.seed,
      });
      return { result, lines: programToPythonLines(record.program, record.params).slice(3) };
    } catch {
      return null;
    }
  }, [data, record]);
  const duration = preview?.result.durationS ?? 0;
  const seek = (next: number) => {
    clock.current = next;
    setTime(next);
  };
  useEffect(() => {
    if (!playing || !duration) return;
    let last = performance.now();
    let lastUi = last;
    let frame = 0;
    const tick = (now: number) => {
      clock.current = Math.min(duration, clock.current + Math.min(now - last, 100) / 500);
      last = now;
      if (clock.current >= duration) {
        setTime(duration);
        setPlaying(false);
        return;
      }
      if (now - lastUi > 70) {
        setTime(clock.current);
        lastUi = now;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration, playing]);
  const activeBlock = preview && interpolateFrame(preview.result.frames, time)?.blockId;
  const activeLine = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeLine.current?.scrollIntoView({ block: 'nearest' });
  }, [activeBlock]);
  return (
    <dialog ref={dialog} aria-labelledby="review-heading" onCancel={onClose}
      className="m-auto max-h-[92vh] w-[min(94vw,1120px)] overflow-auto rounded-2xl bg-white p-0 text-[#0F172A] shadow-xl backdrop:bg-slate-950/55">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
        <h2 id="review-heading" className="text-xl font-black">
          {target.run_id ? tx('历史运行回放', 'Rever execução', 'Run replay', '歷史執行回放') : tx('作品复盘', 'Rever trabalho', 'Review work', '作品複盤')}
          <span className="ml-3 text-sm font-medium text-slate-600">
            {String(target.seat_no).padStart(2, '0')} · {tUnit(target.unit_id, data?.task.title ?? target.unit_id)}
          </span>
        </h2>
        <button type="button" aria-label={tx('关闭复盘', 'Fechar', 'Close review', '關閉複盤')} className="rounded-lg p-2 hover:bg-slate-100" onClick={onClose}><X className="h-5 w-5" /></button>
      </header>
      {error || (data && !preview) ? (
        <p role="alert" className="p-8 text-center text-orange-800">{tx('无法读取这份记录，请刷新档案后重试。', 'Atualize o portefólio e tente novamente.', 'Record unavailable. Refresh the portfolio and try again.')}</p>
      ) : data && record && preview ? (
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="font-bold">{new Date('started_at' in record ? record.started_at : record.saved_at).toLocaleString(locale)}</span>
            {'outcome' in record
              ? <span>{tOutcome(record.outcome)} · {record.duration_s} s · {record.auto_score}/100</span>
              : <span>{tx('按保存的程序试播，不计入学生成绩或运行次数。', 'Simulação do trabalho guardado, sem alterar notas nem execuções.', 'Previewing saved work. Scores and run counts stay unchanged.', '按儲存的程式試播，不計入學生成績或執行次數。')}</span>}
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
            <div className="aspect-[16/10] min-h-64 overflow-hidden rounded-xl bg-slate-100">
              <SimViewport3D scene={data.scene} taskAnchors={data.task.scene.anchors} modelId={data.task.robot.model_id}
                frames={preview.result.frames} currentTime={time} liveTimeRef={clock} totalDurationS={duration}
                isPlaying={playing} collisionPos={preview.result.collisionPos} showFpsBadge={false} />
            </div>
            <div className="flex min-h-48 flex-col overflow-hidden rounded-xl bg-[#0F1C33] text-white">
              <div className="border-b border-slate-600 px-4 py-3 text-xs font-bold">Python · {tx('只读对照', 'Só de leitura', 'Read only', '唯讀對照')}</div>
              <div className="h-0 min-h-36 flex-1 overflow-auto py-2 font-mono text-xs leading-6">
                {preview.lines.map((row, i) => {
                  const active = Boolean(row.blockId && activeBlock === row.blockId);
                  return <div key={i} ref={active ? activeLine : null} className={`whitespace-pre px-4 ${active ? 'bg-[#254F87] text-white' : 'text-slate-200'}`}>
                    <span className="mr-3 select-none text-slate-400">{String(i + 1).padStart(2, '0')}</span>{row.line}
                  </div>;
                })}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" disabled={!duration} className="inline-flex items-center gap-1 rounded-lg bg-[#0E3386] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              onClick={() => { if (time >= duration) seek(0); setPlaying(!playing); }}>
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {playing ? tx('暂停', 'Pausa', 'Pause') : tx('播放', 'Reproduzir', 'Play')}
            </button>
            <button type="button" aria-label={tx('回到起点', 'Reiniciar', 'Restart')} onClick={() => { setPlaying(false); seek(0); }}><RotateCcw className="h-4 w-4" /></button>
            <input aria-label={tx('回放进度', 'Progresso', 'Playback position')} type="range" className="min-w-12 flex-1 accent-[#0E3386]"
              min={0} max={duration || 1} step={0.02} value={time} disabled={!duration} onChange={(ev) => seek(Number(ev.target.value))} />
            <span className="font-mono text-xs tabular-nums">{time.toFixed(1)} / {duration.toFixed(1)} s · 2×</span>
          </div>
        </div>
      ) : <p className="p-8 text-center">{tx('正在载入…', 'A carregar…', 'Loading…')}</p>}
    </dialog>
  );
}
