import React from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Pause,
  Play,
  RotateCcw,
  StepForward,
} from 'lucide-react';
import type { RunRecord } from '@yq-edu/shared';
import type { SimExecutionResult } from '@yq-edu/sim-engine';
import { RubberSegment } from '../../components/RubberSegment';
import type { BlocklyEditorHandle } from '../../blockly/BlocklyEditor';
import { useI18n } from '../../i18n';
import type { StudentReportData } from '../../utils/student-report';
import { renderPythonSyntax } from './student-helpers';

export interface StudentPythonMirrorProps {
  pythonLines: Array<{ line: string; blockId?: string | null }>;
  copiedPy: boolean;
  setCopiedPy: (v: boolean) => void;
  stepStatusText: string | null;
  activeBlockId: string | null;
  selectedBlockId: string | null;
  highlightedBlockId: string | null;
  pyScrollRef: React.RefObject<HTMLDivElement | null>;
  setSelectedBlockId: (id: string | null) => void;
  editorRef: React.RefObject<BlocklyEditorHandle | null>;
}

export const StudentPythonMirror: React.FC<StudentPythonMirrorProps> = ({
  pythonLines,
  copiedPy,
  setCopiedPy,
  stepStatusText,
  activeBlockId,
  selectedBlockId,
  highlightedBlockId,
  pyScrollRef,
  setSelectedBlockId,
  editorRef,
}) => {
  const { tx } = useI18n();
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-[#16202A] bg-[#16202A] text-slate-100 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
        <span className="flex items-center gap-2 text-sm font-bold">
          <Code2 className="h-4 w-4 text-emerald-400" />
          {tx(
            'Python 双视图（点击代码行定位积木）',
            'Vista Python (clica numa linha para localizar o bloco)',
            'Python View (click a line to locate block)',
            'Python 雙視圖（點擊程式碼行定位積木）',
          )}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const txt = pythonLines.map((x) => x.line).join('\n');
              void navigator.clipboard?.writeText(txt).then(() => {
                setCopiedPy(true);
                window.setTimeout(() => setCopiedPy(false), 1500);
              });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2 py-0.5 text-[11px] font-bold text-slate-200 transition hover:bg-white/15 cursor-pointer"
          >
            {copiedPy ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
            {copiedPy
              ? tx('已复制', 'Copiado', 'Copied', '已複製')
              : tx('复制代码', 'Copiar', 'Copy', '複製程式碼')}
          </button>
          <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300 ring-1 ring-emerald-400/30">
            {stepStatusText ??
              (activeBlockId
                ? tx('运行中', 'A executar', 'Running', '執行中')
                : selectedBlockId
                  ? tx('已定位', 'Selecionado', 'Located')
                  : tx('同步中', 'Sincronizado', 'Synced'))}
          </span>
        </div>
      </div>
      <div ref={pyScrollRef} className="flex-1 overflow-auto p-3 font-mono text-[13.5px] leading-relaxed select-text">
        {pythonLines.map((item, idx) => {
          const isHi = Boolean(highlightedBlockId && item.blockId === highlightedBlockId);
          return (
            <div
              key={idx}
              data-block-id={item.blockId ?? undefined}
              onClick={() => {
                if (!item.blockId) return;
                setSelectedBlockId(item.blockId);
                editorRef.current?.selectBlock(item.blockId);
              }}
              className={`flex rounded-md px-2 py-0.5 transition-colors duration-150 ${
                item.blockId ? 'cursor-pointer hover:bg-white/[0.06]' : ''
              } ${isHi ? 'bg-[#EA5B18]/30 text-amber-100 ring-1 ring-[#EA5B18]/60' : ''}`}
            >
              <span className="mr-3 w-6 shrink-0 select-none text-right text-xs text-slate-500 tabular-nums">
                {idx + 1}
              </span>
              <span className="whitespace-pre">{renderPythonSyntax(item.line)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface StudentSimControlsBarProps {
  isPlaying: boolean;
  isPausedRun: boolean;
  recentRuns: RunRecord[];
  speedMult: 1 | 2 | 4;
  setSpeedMult: (v: 1 | 2 | 4) => void;
  handleRun: () => Promise<void>;
  handleStep: () => void;
  stepStopTimeRef: React.MutableRefObject<number | null>;
  setStepStatusText: (v: string | null) => void;
  setIsPlaying: (v: boolean) => void;
  setIsPausedRun: (v: boolean) => void;
  setPlayTime: (t: number) => void;
  setSimResult: (r: SimExecutionResult | null) => void;
  setActiveOverlayLabel: (v: string | null) => void;
  wsRef: React.RefObject<{ send: (d: Record<string, unknown>) => void; close: () => void } | null>;
  showToast: (text: string, tone: 'info' | 'warn' | 'ok') => void;
  buildStudentReportData: () => StudentReportData | null;
  setShowResultModal: (v: boolean) => void;
}

export const StudentSimControlsBar: React.FC<StudentSimControlsBarProps> = ({
  isPlaying,
  isPausedRun,
  recentRuns,
  speedMult,
  setSpeedMult,
  handleRun,
  handleStep,
  stepStopTimeRef,
  setStepStatusText,
  setIsPlaying,
  setIsPausedRun,
  setPlayTime,
  setSimResult,
  setActiveOverlayLabel,
  wsRef,
  showToast,
  buildStudentReportData,
  setShowResultModal,
}) => {
  const { tx, tErr, messages } = useI18n();
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 yq-panel px-2.5 py-2">
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => void handleRun()}
          disabled={isPlaying && !isPausedRun}
          title={tx('快捷键：Ctrl+Enter / 空格', 'Atalho: Ctrl+Enter / Espaço', 'Shortcut: Ctrl+Enter / Space')}
          className="yq-btn-primary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EA5B18] px-3 text-[13px] font-extrabold text-white shadow-xs transition hover:bg-[#D44D0F] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          {isPlaying
            ? isPausedRun
              ? messages.student.resume
              : tx('运行中', 'A executar', 'Running', '執行中')
            : recentRuns.length > 0
              ? tx('再运行', 'Executar', 'Run Again', '再執行')
              : messages.student.run}
        </button>
        <button
          type="button"
          disabled={isPlaying && !isPausedRun}
          onClick={handleStep}
          title={tx(
            '逐块单步调试，观察当前积木与 3D 传感器响应',
            'Executar bloco a bloco para observar os sensores 3D',
            'Step one block at a time to inspect 3D sensors',
            '逐塊單步除錯，觀察目前積木與 3D 感測器回應',
          )}
          className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#0E3386]/35 bg-[#EAEFFA] px-2.5 text-[13px] font-bold text-[#0E3386] hover:bg-[#dce7fa] disabled:opacity-40 cursor-pointer"
        >
          <StepForward className="h-3.5 w-3.5" />
          {tx('单步', 'Passo', 'Step', '單步')}
        </button>
        <button
          type="button"
          disabled={!isPlaying || isPausedRun}
          onClick={() => {
            stepStopTimeRef.current = null;
            setIsPausedRun(true);
          }}
          className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-[13px] font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
        >
          <Pause className="h-3.5 w-3.5" />
          {messages.student.pause}
        </button>
        <button
          type="button"
          onClick={() => {
            const wasRunning = isPlaying;
            stepStopTimeRef.current = null;
            setStepStatusText(null);
            setIsPlaying(false);
            setIsPausedRun(false);
            setPlayTime(0);
            setSimResult(null);
            setActiveOverlayLabel(null);
            wsRef.current?.send({ type: 'running_state', running: false });
            if (wasRunning) showToast(tErr('E207', 'student'), 'info');
          }}
          className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-[13px] font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {messages.student.reset}
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <RubberSegment
          aria-label={tx('仿真倍速', 'Velocidade da simulação', 'Simulation speed')}
          value={String(speedMult)}
          onChange={(v) => setSpeedMult(Number(v) as 1 | 2 | 4)}
          items={[
            { value: '1', label: '1×' },
            { value: '2', label: '2×' },
            { value: '4', label: '4×' },
          ]}
          size="sm"
          radius={999}
          inset={3}
          equalSlots
          trackColor="#F1F5F9"
          thumbColor="#0F172A"
          textColor="#334155"
          activeTextColor="#FFFFFF"
        />
        {recentRuns.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => {
                const d = buildStudentReportData();
                if (d) {
                  void import('../../utils/student-report').then(({ downloadStudentReportPng }) =>
                    downloadStudentReportPng(d),
                  );
                }
              }}
              className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#159957]/40 bg-[#EDF9F2] px-2.5 text-xs font-extrabold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
              title={tx(
                '一键下载高清成果海报（PNG）',
                'Transferir póster de resultados em HD (PNG)',
                'Download HD achievement poster (PNG)',
              )}
            >
              <Download className="h-3.5 w-3.5" />
              {tx('报告', 'Relatório', 'Report')}
            </button>
            <button
              type="button"
              onClick={() => setShowResultModal(true)}
              className="yq-btn-secondary h-9 whitespace-nowrap rounded-xl border border-[#0E3386]/30 bg-[#EAEFFA] px-2.5 text-xs font-extrabold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
            >
              {tx(`对比(${recentRuns.length})`, `Comparar (${recentRuns.length})`, `Compare (${recentRuns.length})`)}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
