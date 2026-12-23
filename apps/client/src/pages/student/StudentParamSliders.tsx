import React from 'react';
import { RotateCcw, Scale, Sliders } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { JoinResponse } from './student-types';

export interface StudentParamSlidersProps {
  ctx: JoinResponse;
  showWeights: boolean;
  lockedBySubmit: boolean;
  weights: Record<string, number>;
  handleWeightChange: (name: string, pct: number) => void;
  params: Record<string, number>;
  setParams: React.Dispatch<React.SetStateAction<Record<string, number>>>;
}

export const StudentParamSliders: React.FC<StudentParamSlidersProps> = ({
  ctx,
  showWeights,
  lockedBySubmit,
  weights,
  handleWeightChange,
  params,
  setParams,
}) => {
  const { locale, tx, tAnchor, tBlockParam, tBlockUnit } = useI18n();
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const totalWeightPct = Math.round(Object.values(weights).reduce((a, b) => a + b, 0) * 100);

  return (
    <div className="shrink-0 yq-panel px-4 py-3">
      {showWeights && ctx.level === 4 ? (
        <div>
          <div className="mb-2 flex items-center justify-between text-sm font-bold text-[#0E3386]">
            <span className="flex items-center gap-1.5">
              <Scale className="h-4 w-4" />
              {tx(
                '第四档 · 自定义评分权重（总和严格 100%）',
                'Nível 4 · Pesos de Pontuação (total = 100%)',
                'Level 4 · Custom Scoring Weights (total = 100%)',
              )}
            </span>
            <span>
              {tx(`合计 ${totalWeightPct}%`, `Total ${totalWeightPct}%`, `Total ${totalWeightPct}%`)}
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {Object.entries(weights).map(([name, val]) => {
              const r = ctx.weight_ranges?.[name] ?? { min: 0.1, max: 0.8 };
              const pct = Math.round(val * 100);
              return (
                <div key={name}>
                  <div className="flex justify-between text-base font-bold text-[#0F172A]">
                    <span>{tAnchor(name)}</span>
                    <span className="text-[#0E3386]">{pct}%</span>
                  </div>
                  <input
                    type="range"
                    min={Math.round(r.min * 100)}
                    max={Math.round(r.max * 100)}
                    step={5}
                    disabled={lockedBySubmit}
                    value={pct}
                    onChange={(e) => handleWeightChange(name, Number(e.target.value))}
                    className="yq-slider mt-1.5 w-full disabled:opacity-45"
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : ctx.task.params.length > 0 ? (
        <div>
          {ctx.task.params.some((p) => Math.abs((params[p.name] ?? p.default) - p.default) > 1e-4) && !lockedBySubmit && (
            <div className="mb-1.5 flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  const defaults: Record<string, number> = {};
                  for (const p of ctx.task.params) defaults[p.name] = p.default;
                  setParams((prev) => ({ ...prev, ...defaults }));
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#475569] transition hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                {tx('恢复默认参数', 'Repor predefinições', 'Reset defaults', '恢復預設參數')}
              </button>
            </div>
          )}
          <div className={`grid gap-5 ${ctx.task.params.length >= 2 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
            {ctx.task.params.map((p) => {
              const val = params[p.name] ?? p.default;
              const unitLabel = isZh
                ? p.unit === 'm/s'
                  ? '米/秒'
                  : p.unit === 'm'
                    ? '米'
                    : p.unit === 'cm'
                      ? '厘米'
                      : tBlockUnit(p.unit)
                : tBlockUnit(p.unit);
              const label = tBlockParam(p.name, p.label);
              return (
                <div key={p.name}>
                  <div className="flex items-center justify-between text-[18px] font-bold text-[#0F172A]">
                    <span className="flex items-center gap-1.5">
                      <Sliders className="h-4 w-4 text-[#0E3386]" />
                      {label}
                    </span>
                    <span className="rounded-lg bg-[#EAEFFA] px-2.5 py-0.5 text-[#0E3386]">
                      {val} {unitLabel}
                    </span>
                  </div>
                  <input
                    type="range"
                    disabled={lockedBySubmit}
                    min={p.min}
                    max={p.max}
                    step={p.step}
                    value={val}
                    onChange={(e) =>
                      setParams((prev) => ({ ...prev, [p.name]: Number(e.target.value) }))
                    }
                    className="yq-slider mt-2 w-full"
                  />
                  <div className="mt-0.5 flex justify-between text-xs text-[#616E7C]">
                    <span>{p.min} {unitLabel}</span>
                    <span>{p.max} {unitLabel}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="text-center text-base text-[#475569]">
          {tx(
            '本节未开放额外参数滑块，直接拼积木运行即可。',
            'Esta aula não tem parâmetros extra. Monta os blocos e executa!',
            'No extra parameter sliders in this lesson — just snap blocks and run!',
          )}
        </div>
      )}
    </div>
  );
};
