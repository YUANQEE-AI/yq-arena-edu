import React from 'react';
import {
  Delete,
  ChevronLeft,
  Film,
  ShieldCheck,
  Sliders,
  ZoomIn,
  CloudOff,
  CloudUpload,
  Scale,
  Rocket,
} from 'lucide-react';
import { type ErrorCode } from '@yq-edu/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { playTapSound } from '../../utils/sound';

import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Compass,
  Copy,
  Cpu,
  Download,
  Eye,
  Flag,
  Hand,
  HelpCircle,
  Lightbulb,
  Lock,
  Monitor,
  Navigation,
  Pause,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  StepForward,
  Target,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  ERROR_CATALOG,
  formatErrorMessage,
  tOutcome,
  type DifficultyLevel,
  type Program,
  type RunRecord,
} from '@yq-edu/shared';
import type { SimExecutionResult } from '@yq-edu/sim-engine';
import { AppTopBar, SpeakButton, StatusPill } from '../../components/AppChrome';
import { AudioSettingsPopover } from '../../components/AudioSettingsPopover';
import { ToastBanner } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { SafetyMascotBanner } from '../../components/SafetyMascotBanner';
import { SceneIllustration } from '../../components/SceneIllustration';
import { SeatSwipeCheckin } from '../../components/SeatSwipeCheckin';
import { Step, Stepper } from '../../components/Stepper';
import { playGentleRetrySound, playSuccessChord } from '../../utils/sound';
import { speakAuto, speakOffline, stopSpeaking } from '../../utils/tts';
import {
  downloadStudentReportPng,
  openPrintableStudentReport,
  type StudentReportData,
} from '../../utils/student-report';
import {
  formatClock,
  STUDENT_MASCOTS,
  WorkspaceModuleFallback,
} from './student-helpers';
import { useI18n } from '../../i18n';
import { ExitConfirmModal, PauseOverlay } from './StudentOverlays';
import type {
  CapturedPhoto,
  JoinResponse,
  SeatIdentifyResp,
  StudentScreen,
  StudentToast,
} from './student-types';

const ipCheerImg = STUDENT_MASCOTS.cheer;
const ipConfusedImg = STUDENT_MASCOTS.confused;
const ipEncourageImg = STUDENT_MASCOTS.encourage;
const ipGuideImg = STUDENT_MASCOTS.guide;
const ipInspectImg = STUDENT_MASCOTS.inspect;
const ipOopsImg = STUDENT_MASCOTS.oops;
const ipPassImg = STUDENT_MASCOTS.pass;
const ipWaitImg = STUDENT_MASCOTS.wait;

const SimViewport3D = React.lazy(() =>
  import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })),
);

export interface StudentReplayScreenProps {
  ctx: JoinResponse;
  isPreview: boolean;
  workStatus: 'editing' | 'submitted' | 'returned' | 'pending_sync';
  wsConnected: boolean;
  recentRuns: RunRecord[];
  bestRun: RunRecord | null;
  selectedReplayRun: RunRecord | null;
  studentReplaySim: SimExecutionResult | null;
  maxReplayDuration: number;
  replayTime: number;
  replayTimeRef: React.MutableRefObject<number>;
  replayPlaying: boolean;
  setReplayRunId: (v: string | null) => void;
  setReplayTime: (t: number) => void;
  setReplayPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setScreen: (s: StudentScreen) => void;
  classPaused: boolean;
  seatLocked: boolean;
  blackScreen: boolean;
  blackScreenMsg: string;
  inputLocked: boolean;
  powerNotice: { mode: 'reboot' | 'shutdown'; delayS: number } | null;
}

export const StudentReplayScreen: React.FC<StudentReplayScreenProps> = ({
  ctx,
  isPreview,
  workStatus,
  wsConnected,
  recentRuns,
  bestRun,
  selectedReplayRun,
  studentReplaySim,
  maxReplayDuration,
  replayTime,
  replayTimeRef,
  replayPlaying,
  setReplayRunId,
  setReplayTime,
  setReplayPlaying,
  setScreen,
  classPaused,
  seatLocked,
  blackScreen,
  blackScreenMsg,
  inputLocked,
  powerNotice,
}) => {
    const { tx, tUnit, tOutcome: localizeOutcome, messages } = useI18n();
    const trained = ctx.trained_replay;
    const myIdx = selectedReplayRun ? recentRuns.findIndex((r) => r.run_id === selectedReplayRun.run_id) + 1 : 0;
    const unitTitle = tUnit(ctx.task.unit_id, ctx.task.title);

    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={
            isPreview
              ? tx('教师预览 · 看回放', 'Pré-visualização · Repetição', 'Teacher Preview · Replay')
              : tx('学生端 · 看回放', 'Aluno · Repetição', 'Student · Replay')
          }
          subtitle={unitTitle}
          connected={wsConnected}
          onGoHome={() => setScreen(workStatus === 'submitted' ? 'submitted' : 'workspace')}
        />

        <div className="flex flex-1 flex-col gap-4 overflow-hidden p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src={ipInspectImg}
                alt=""
                className="h-16 w-16 shrink-0 object-contain select-none"
              />
              <h1 className="text-[26px] font-black text-[#0F172A]">
                {tx(
                  '看回放　训练好的结果和我的结果',
                  'Repetição · Referência vs. Meu Resultado',
                  'Replay · Reference vs. My Run',
                )}
              </h1>
            </div>
            <div className="flex items-center gap-3">
              {recentRuns.length > 0 && (
                <Select
                  value={selectedReplayRun?.run_id ?? ''}
                  onValueChange={(next) => {
                    setReplayRunId(next);
                    setReplayTime(0);
                    setReplayPlaying(true);
                  }}
                >
                  <SelectTrigger className="student-btn rounded-xl border-2 border-[#E2E8F0] bg-white px-4 font-bold text-[#0F172A]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {recentRuns.map((r, i) => (
                      <SelectItem key={r.run_id} value={r.run_id}>
                        {tx(
                          `第 ${i + 1} 次（${localizeOutcome(r.outcome)} ${r.duration_s} 秒）`,
                          `Execução #${i + 1} (${localizeOutcome(r.outcome)} · ${r.duration_s}s)`,
                          `Run #${i + 1} (${localizeOutcome(r.outcome)} · ${r.duration_s}s)`,
                        )}
                        {bestRun?.run_id === r.run_id ? tx(' ★最好', ' ★Melhor', ' ★Best') : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <button
                type="button"
                onClick={() => setScreen(workStatus === 'submitted' ? 'submitted' : 'workspace')}
                className="yq-btn-primary student-btn rounded-xl bg-[#252C34] px-6 font-bold text-white hover:bg-[#EA5B18] cursor-pointer"
              >
                {workStatus === 'submitted'
                  ? tx('返回复盘页', 'Voltar ao Resumo', 'Back to Review', '返回覆盤頁')
                  : tx('返回编辑区', 'Voltar ao Editor', 'Back to Editor')}
              </button>
            </div>
          </div>

          {/* 左右双 3D 同步视窗 */}
          <div className="grid flex-1 min-h-0 gap-4 md:grid-cols-2">
            <div className="flex flex-col rounded-2xl border-2 border-[#E2E8F0] bg-white p-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[19px] font-extrabold text-[#0E3386]">
                  {tx('训练好的结果', 'Resultado de Referência', 'Reference Run')}
                </span>
                <span className="text-sm text-[#475569]">
                  {tx('完整仿真参考轨迹', 'Trajetória de referência completa', 'Full reference trajectory')}
                </span>
              </div>
              <div className="flex-1 min-h-0">
                <React.Suspense
                  fallback={<WorkspaceModuleFallback label={tx('正在载入 3D 视口...', 'A carregar vista 3D...', 'Loading 3D viewport...')} />}
                >
                  <SimViewport3D
                    scene={ctx.scene}
                    taskAnchors={ctx.task.scene.anchors}
                    modelId={ctx.task.robot.model_id}
                    frames={trained?.frames ?? []}
                    currentTime={replayTime}
                    liveTimeRef={replayTimeRef}
                    isPlaying={replayPlaying}
                    cameraMode="top"
                    showCameraControls={false}
                    showFpsBadge={false}
                    compact
                  />
                </React.Suspense>
              </div>
            </div>

            <div className="flex flex-col rounded-2xl border-2 border-[#0E3386]/40 bg-white p-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[19px] font-extrabold text-[#0F172A]">
                  {tx('我的结果', 'Meu Resultado', 'My Run')}
                  {myIdx > 0 ? tx(`（第 ${myIdx} 次）`, ` (#${myIdx})`, ` (#${myIdx})`) : ''}
                </span>
                <span className="text-sm text-[#475569]">
                  {selectedReplayRun
                    ? `${localizeOutcome(selectedReplayRun.outcome)} · ${selectedReplayRun.duration_s} ${tx('秒', 's', 's')}`
                    : tx('还没有运行记录', 'Ainda sem execuções', 'No runs yet', '還沒有執行記錄')}
                </span>
              </div>
              <div className="flex-1 min-h-0">
                <React.Suspense
                  fallback={<WorkspaceModuleFallback label={tx('正在载入 3D 视口...', 'A carregar vista 3D...', 'Loading 3D viewport...')} />}
                >
                  <SimViewport3D
                    scene={ctx.scene}
                    taskAnchors={ctx.task.scene.anchors}
                    modelId={ctx.task.robot.model_id}
                    frames={studentReplaySim?.frames ?? []}
                    currentTime={replayTime}
                    liveTimeRef={replayTimeRef}
                    isPlaying={replayPlaying}
                    collisionPos={studentReplaySim?.collisionPos ?? null}
                    cameraMode="top"
                    showCameraControls={false}
                    showFpsBadge={false}
                    compact
                  />
                </React.Suspense>
              </div>
            </div>
          </div>

          {/* 统一同步播放进度条 */}
          <div className="flex items-center gap-4 rounded-2xl border-2 border-[#E2E8F0] bg-white px-5 py-3">
            <button
              type="button"
              onClick={() => {
                if (replayTime >= maxReplayDuration - 0.05) setReplayTime(0);
                setReplayPlaying((p) => !p);
              }}
              className="student-btn inline-flex items-center gap-2 rounded-xl bg-[#EA5B18] px-6 font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
            >
              {replayPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
              {replayPlaying ? messages.student.pause : tx('播放', 'Reproduzir', 'Play')}
            </button>
            <input
              type="range"
              min={0}
              max={maxReplayDuration}
              step={0.1}
              value={replayTime}
              onChange={(e) => {
                setReplayPlaying(false);
                setReplayTime(Number(e.target.value));
              }}
              className="yq-slider flex-1"
            />
            <span className="shrink-0 whitespace-nowrap text-right font-mono text-[18px] font-bold text-[#0F172A]">
              {formatClock(replayTime)} / {formatClock(maxReplayDuration)}
            </span>
          </div>

          {/* 底部 3 个指标对比卡（线框图 W05） */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#475569]">{tx('用时', 'Tempo', 'Time')}</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#0F172A]">
                <span className="whitespace-nowrap text-[#0E3386]">
                  {tx(`训练好的 ${trained?.duration_s ?? '--'} 秒`, `Referência ${trained?.duration_s ?? '--'} s`, `Reference ${trained?.duration_s ?? '--'}s`)}
                </span>
                <span className="whitespace-nowrap">
                  {tx(`我的 ${selectedReplayRun?.duration_s ?? '--'} 秒`, `Meu ${selectedReplayRun?.duration_s ?? '--'} s`, `Mine ${selectedReplayRun?.duration_s ?? '--'}s`)}
                </span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#475569]">{tx('碰撞', 'Colisões', 'Collisions')}</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#0F172A]">
                <span className="whitespace-nowrap text-[#0E3386]">
                  {tx(`训练好的 ${trained?.collisions ?? 0} 次`, `Referência ${trained?.collisions ?? 0}`, `Reference ${trained?.collisions ?? 0}`)}
                </span>
                <span className="whitespace-nowrap">
                  {tx(`我的 ${selectedReplayRun?.outcome === 'collision' ? 1 : 0} 次`, `Meu ${selectedReplayRun?.outcome === 'collision' ? 1 : 0}`, `Mine ${selectedReplayRun?.outcome === 'collision' ? 1 : 0}`)}
                </span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#475569]">{tx('拍照', 'Fotos', 'Photos')}</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#0F172A]">
                <span className="whitespace-nowrap text-[#0E3386]">
                  {tx(`训练好的 ${trained?.photos ?? 0} 张`, `Referência ${trained?.photos ?? 0}`, `Reference ${trained?.photos ?? 0}`)}
                </span>
                <span className="whitespace-nowrap">
                  {tx(`我的 ${selectedReplayRun?.photos_count ?? 0} 张`, `Meu ${selectedReplayRun?.photos_count ?? 0}`, `Mine ${selectedReplayRun?.photos_count ?? 0}`)}
                </span>
              </div>
            </div>
          </div>
        </div>
        {(classPaused || seatLocked || blackScreen || inputLocked || powerNotice) && (
          <PauseOverlay
            seatLocked={seatLocked && !classPaused}
            blackScreen={blackScreen}
            blackScreenMessage={blackScreenMsg}
            inputLocked={inputLocked}
            powerNotice={powerNotice}
          />
        )}
      </div>
    );
};
