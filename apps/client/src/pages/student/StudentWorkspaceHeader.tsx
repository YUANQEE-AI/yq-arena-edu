import React from 'react';
import {
  BookOpen,
  CheckCircle2,
  Code2,
  Film,
  Hand,
  Scale,
  Send,
  Sparkles,
} from 'lucide-react';
import type { Program, RunRecord } from '@yq-edu/shared';
import { StatusPill } from '../../components/AppChrome';
import type { BlocklyEditorHandle } from '../../blockly/BlocklyEditor';
import type { JoinResponse, StudentScreen } from './student-types';

export interface StudentWorkspaceHeaderProps {
  ctx: JoinResponse;
  isPreview: boolean;
  previewReferenceProgram?: Program;
  hotUpdateVersion: string | null;
  workStatus: 'editing' | 'submitted' | 'returned' | 'pending_sync';
  lockedBySubmit: boolean;
  recentRuns: RunRecord[];
  bestRun: RunRecord | null;
  showPython: boolean;
  setShowPython: React.Dispatch<React.SetStateAction<boolean>>;
  showWeights: boolean;
  setShowWeights: React.Dispatch<React.SetStateAction<boolean>>;
  showLessonDrawer: boolean;
  setShowLessonDrawer: React.Dispatch<React.SetStateAction<boolean>>;
  helpActive: boolean;
  toggleHelp: () => Promise<void>;
  editorRef: React.RefObject<BlocklyEditorHandle | null>;
  setReplayRunId: (v: string | null) => void;
  setReplayTime: (v: number) => void;
  setReplayPlaying: (v: boolean) => void;
  setScreen: (s: StudentScreen) => void;
  setShowSubmitConfirm: (v: boolean) => void;
}

export const StudentWorkspaceHeader: React.FC<StudentWorkspaceHeaderProps> = ({
  ctx,
  isPreview,
  previewReferenceProgram,
  hotUpdateVersion,
  workStatus,
  lockedBySubmit,
  recentRuns,
  bestRun,
  showPython,
  setShowPython,
  showWeights,
  setShowWeights,
  showLessonDrawer,
  setShowLessonDrawer,
  helpActive,
  toggleHelp,
  editorRef,
  setReplayRunId,
  setReplayTime,
  setReplayPlaying,
  setScreen,
  setShowSubmitConfirm,
}) => (
  <>
    {hotUpdateVersion && (
      <div className="flex items-center justify-center gap-3 bg-[#EAEFFA] border-b border-[#C5D6F5] px-4 py-1.5 text-xs font-bold text-[#0E3386]">
        <Sparkles className="h-4 w-4" />
        <span>系统已更新至 v{hotUpdateVersion}，请刷新页面</span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-[#0E3386] px-2.5 py-0.5 text-white hover:bg-[#0B286B] cursor-pointer"
        >
          立即刷新
        </button>
      </div>
    )}

    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#E2E8F0]/70 bg-white/85 px-4 py-2 backdrop-blur-xl sm:px-5">
      <div className="flex items-center gap-2.5 min-w-0">
        <h1 className="truncate text-[21px] font-black tracking-tight text-[#0F172A] sm:text-[23px]">
          {ctx.task.title}
        </h1>
        <StatusPill tone={lockedBySubmit ? 'green' : workStatus === 'returned' ? 'orange' : 'blue'}>
          {lockedBySubmit ? '已提交' : workStatus === 'returned' ? '老师已退回' : workStatus === 'pending_sync' ? '暂存本机' : '编辑中'}
        </StatusPill>
        {recentRuns.length > 0 && (
          <span className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-xs font-bold text-[#475569] tabular-nums sm:inline-flex">
            已试 <strong className="text-[#0F172A]">{recentRuns.length}</strong> 次
            {bestRun?.outcome === 'completed' && (
              <span className="text-[#1D5C3B]">· 最快 {bestRun.duration_s}s</span>
            )}
          </span>
        )}
        {isPreview && previewReferenceProgram && (
          <button
            type="button"
            onClick={() => editorRef.current?.loadProgram(previewReferenceProgram)}
            className="rounded-xl border border-[#0E3386] bg-[#EAEFFA] px-3 py-1 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
          >
            载入参考程序
          </button>
        )}
      </div>

      <div className="yq-btn-group flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowPython((v) => !v)}
          className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
            showPython
              ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
              : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
          }`}
          title="打开积木 ↔ Python 代码双视图"
        >
          <Code2 className="h-4 w-4" />
          Python
        </button>
        {ctx.level === 4 && (
          <button
            type="button"
            onClick={() => setShowWeights((v) => !v)}
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
              showWeights
                ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
            }`}
          >
            <Scale className="h-4 w-4" />
            评分权重
          </button>
        )}
        {ctx.trained_replay && recentRuns.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setReplayRunId(bestRun?.run_id ?? null);
              setReplayTime(0);
              setReplayPlaying(true);
              setScreen('replay');
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-white px-3.5 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
          >
            <Film className="h-4 w-4" />
            看回放
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowLessonDrawer((v) => !v)}
          className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
            showLessonDrawer
              ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
              : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
          }`}
        >
          <BookOpen className="h-4 w-4 text-[#0E3386]" />
          课程指南
        </button>
        <button
          type="button"
          onClick={() => void toggleHelp()}
          className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
            helpActive
              ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
              : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
          }`}
        >
          <Hand className="h-4 w-4" />
          {helpActive ? '已举手' : '举手求助'}
        </button>
        {!isPreview && (
          lockedBySubmit ? (
            <button
              type="button"
              onClick={() => setScreen('submitted')}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#236B46] px-5 text-sm font-extrabold text-white transition hover:bg-[#1D5C3B] cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              返回复盘与测验
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowSubmitConfirm(true)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-5 text-sm font-extrabold text-white shadow-xs transition cursor-pointer ${
                bestRun?.outcome === 'completed'
                  ? 'bg-[#236B46] ring-2 ring-[#236B46]/25 hover:bg-[#1D5C3B]'
                  : 'bg-[#252C34] hover:bg-[#EA5B18]'
              }`}
            >
              <Send className="h-4 w-4" />
              提交作品
            </button>
          )
        )}
      </div>
    </div>
  </>
);
