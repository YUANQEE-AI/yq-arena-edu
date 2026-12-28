import React, { useState } from 'react';
import { FileCheck2, RefreshCw, UserRound } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { TeacherPortalCtx } from './TeacherPortal';
import type { WorkSummary } from '@yq-edu/shared';

export function useWorkLabel() {
  const { tx, tWorkStatus } = useI18n();
  return (work: Pick<WorkSummary, 'auto_submitted' | 'synced_after_end' | 'status'>) => {
    if (work.synced_after_end) return tx('课后补传', 'Sincronizado após a aula', 'Synced after class', '課後補傳');
    if (work.auto_submitted) return tx('下课自动提交', 'Recolha automática', 'Auto-collected', '下課自動提交');
    return tWorkStatus(work.status);
  };
}

export function TeacherCollection({ ctx }: { ctx: TeacherPortalCtx }) {
  const { lastCollection: last, loadActiveSession, notify, handleTeacherAuthErr } = ctx;
  const { tx, tUnit, tDyn, locale } = useI18n();
  const workLabel = useWorkLabel();
  const [loading, setLoading] = useState(false);
  if (!last) return null;
  const count = last.works.length;
  const order = new Map(last.units.map((unit, i) => [unit.unit_id, i]));
  const works = last.works.slice().sort((a, b) => (order.get(a.unit_id) ?? Infinity) - (order.get(b.unit_id) ?? Infinity));
  const outstanding = last.units.map((unit) => {
    const received = new Set(works.filter((w) => w.unit_id === unit.unit_id).map((w) => w.seat_no));
    return { ...unit, missing: last.assigned_seats.filter((seat) => !received.has(seat)) };
  }).filter((unit) => unit.missing.length);
  const late = last.works.filter((w) => w.synced_after_end).length;
  const auto = last.works.filter((w) => w.auto_submitted && !w.synced_after_end).length;
  return (
    <section className="overflow-hidden rounded-2xl border border-[#DCE4EE] bg-white text-sm" aria-labelledby="last-collection">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
        <div>
          <h2 id="last-collection" className="flex items-center gap-2 text-lg font-black text-[#0F172A]">
            <FileCheck2 className="h-5 w-5 text-[#0E3386]" />
            {tx('上节课收取记录', 'Trabalhos da última aula', 'Last class submissions', '上節課收取記錄')}
          </h2>
          <p className="mt-1 text-xs text-[#475569]">
            {tDyn(last.class_name)} · {tDyn(last.plan_title ?? '')} · {new Date(last.ended_at).toLocaleString(locale)}
          </p>
        </div>
        <button type="button" disabled={loading} className="yq-btn-secondary inline-flex items-center gap-1.5 text-xs font-bold"
          onClick={async () => {
            setLoading(true);
            try { await loadActiveSession(); } catch (err) {
              if (!handleTeacherAuthErr(err)) notify(tx('刷新失败，请重试', 'Tente atualizar de novo', 'Refresh failed. Please retry.'), 'warn');
            } finally { setLoading(false); }
          }}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {tx('刷新收取记录', 'Atualizar', 'Refresh submissions', '重新整理收取記錄')}
        </button>
      </header>
      <div className="flex flex-wrap gap-x-5 gap-y-1 bg-[#F1F5FA] px-5 py-3 text-xs tabular-nums text-[#475569]">
        <strong className="text-[#0E3386]">{tx('已收作品', 'Recolhidos', 'Collected', '已收作品')} {count}</strong>
        <span>{tx('主动提交', 'Submetidos', 'Handed in', '主動提交')} {count - auto - late}</span>
        <span>{tx('自动收取', 'Automáticos', 'Auto-collected', '自動收取')} {auto}</span>
        <span>{tx('课后补传', 'Após a aula', 'Synced after class', '課後補傳')} {late}</span>
      </div>
      {outstanding.length > 0 && (
        <details className="border-b border-[#E2E8F0] px-5 py-3 text-xs text-slate-600">
          <summary className="cursor-pointer font-bold text-[#89400C]">
            {tx('核对未收到作品的座位', 'Ver lugares sem trabalhos', 'Check missing submissions', '核對未收到作品的座位')}
            <span className="ml-3 font-normal">{tx('已排除缺勤学生，离线作品可补传', 'Não inclui ausentes. Trabalhos offline podem sincronizar depois.', 'Absences excluded. Offline work may still sync.', '已排除缺勤學生，離線作品可補傳')}</span>
          </summary>
          {outstanding.map((unit) => (
            <div key={unit.unit_id} className="mt-2 flex flex-wrap items-baseline gap-2">
              <strong>{tUnit(unit.unit_id, unit.title)} ({unit.missing.length})</strong>
              <span className="font-mono">{unit.missing.map((n) => String(n).padStart(2, '0')).join('  ')}</span>
            </div>
          ))}
        </details>
      )}
      <div className="max-h-[min(46vh,480px)] divide-y divide-[#EDF1F6] overflow-auto">
        {works.map((work) => (
          <div key={work.work_id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <span className="rounded-md bg-[#EAF0FB] px-2 py-1 font-mono font-bold text-[#0E3386]">{String(work.seat_no).padStart(2, '0')}</span>
            <div className="min-w-32 flex-1">
              <div className="font-bold">{tUnit(work.unit_id, work.unit_title)}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {workLabel({ ...work, status: 'submitted' })} · {work.completed
                  ? tx('已达标', 'Concluído', 'Passed', '已達標')
                  : tx('未达标', 'Por concluir', 'Not passed', '未達標')}
              </div>
            </div>
            <button type="button" className="font-bold text-[#0E3386] hover:underline"
              onClick={() => ctx.setReviewTarget({ session_id: last.session_id, unit_id: work.unit_id, seat_no: work.seat_no, work_id: work.work_id })}>
              {tx('查看作品', 'Ver trabalho', 'Review work', '檢視作品')}
            </button>
            {!last.is_batch && work.student_nos.map((no) => (
              <button key={no} type="button" className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50"
                onClick={() => {
                  ctx.setSelectedClassId(last.class_id);
                  ctx.setPfStudentNo(no);
                  ctx.setEvalUnitId(work.unit_id);
                  ctx.setTab('portfolio');
                }}>
                <UserRound className="h-3.5 w-3.5" />
                {no} · {tx('评价', 'Avaliar', 'Assess', '評價')}
              </button>
            ))}
          </div>
        ))}
        {!count && <p className="p-5 text-slate-500">{tx('暂未收到作品。离线座位重新连接并补传后，可在这里查看。', 'Ainda sem trabalhos. Os trabalhos offline aparecem após a sincronização.', 'No work received yet. Offline work will appear after syncing.')}</p>}
      </div>
    </section>
  );
}
