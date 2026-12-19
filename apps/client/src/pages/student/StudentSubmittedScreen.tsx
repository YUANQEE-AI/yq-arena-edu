import { apiRequest } from '../../api/client';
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


export interface StudentSubmittedScreenProps {
  ctx: JoinResponse;
  isPreview: boolean;
  onExitPreview?: () => void;
  wsConnected: boolean;
  simOffline: boolean;
  sessionEnded: boolean;
  helpActive: boolean;
  toggleHelp: () => void;
  workStatus: 'editing' | 'submitted' | 'returned' | 'pending_sync';
  recentRuns: RunRecord[];
  bestRun: RunRecord | null;
  activeQuizIdx: number;
  setActiveQuizIdx: React.Dispatch<React.SetStateAction<number>>;
  quizAnswers: Record<number, number>;
  setQuizAnswers: React.Dispatch<React.SetStateAction<Record<number, number>>>;
  setReplayRunId: (v: string | null) => void;
  setReplayTime: (t: number) => void;
  setReplayPlaying: (v: boolean) => void;
  setScreen: (s: StudentScreen) => void;
  showExitConfirm: boolean;
  setShowExitConfirm: (v: boolean) => void;
  returnToStart: () => void;
  toast: StudentToast | null;
  setToast: (t: StudentToast | null) => void;
  showToast: (text: string, tone?: 'info' | 'ok' | 'warn') => void;
  classPaused: boolean;
  seatLocked: boolean;
  blackScreen: boolean;
  blackScreenMsg: string;
  inputLocked: boolean;
  powerNotice: { mode: 'reboot' | 'shutdown'; delayS: number } | null;
  antiEscapeActive: boolean;
}

export const StudentSubmittedScreen: React.FC<StudentSubmittedScreenProps> = ({
  ctx,
  isPreview,
  onExitPreview,
  wsConnected,
  simOffline,
  sessionEnded,
  helpActive,
  toggleHelp,
  workStatus,
  recentRuns,
  bestRun,
  activeQuizIdx,
  setActiveQuizIdx,
  quizAnswers,
  setQuizAnswers,
  setReplayRunId,
  setReplayTime,
  setReplayPlaying,
  setScreen,
  showExitConfirm,
  setShowExitConfirm,
  returnToStart,
  toast,
  setToast,
  showToast,
  classPaused,
  seatLocked,
  blackScreen,
  blackScreenMsg,
  inputLocked,
  powerNotice,
  antiEscapeActive,
}) => {
    const doneRuns = recentRuns.filter((r) => r.outcome === 'completed');
    const fastestDur = doneRuns.length > 0 ? Math.min(...doneRuns.map((r) => r.duration_s)) : null;
    const totalPhotos = recentRuns.reduce((acc, r) => Math.max(acc, r.photos_count ?? 0), 0);
    const lesson = ctx.task.meta.lesson;
    const quizList = lesson?.quiz ?? [];
    const safeQuizIdx = Math.min(activeQuizIdx, Math.max(0, quizList.length - 1));
    const currentQuiz = quizList[safeQuizIdx];
    const correctCount = quizList.filter((q, idx) => quizAnswers[idx] === q.answer_index).length;
    const allCorrect = quizList.length > 0 && correctCount === quizList.length;

    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={`学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座（${ctx.display_names.join(' ')}）`}
          subtitle={sessionEnded ? '已下课' : '作品已提交'}
          connected={wsConnected && !simOffline}
          onGoHome={antiEscapeActive ? undefined : () => setShowExitConfirm(true)}
          rightSlot={
            <div className="flex items-center gap-2">
              {antiEscapeActive && (
                <StatusPill tone="blue">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  专注课堂中
                </StatusPill>
              )}
              <AudioSettingsPopover />
            </div>
          }
        />

        <div className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center p-4 sm:p-6">
          <div className="w-full overflow-hidden rounded-[28px] border border-[#E2E8F0] bg-white shadow-[0_24px_60px_-28px_rgba(15,23,42,0.22)]">
            {/* 紧凑顶部横幅 */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-[#0E3386] via-[#1746A2] to-[#EA5B18] px-6 py-4 text-white sm:px-8">
              <div className="flex items-center gap-3.5">
                <img
                  src={allCorrect ? ipCheerImg : ipPassImg}
                  alt=""
                  className="-my-2.5 h-16 w-16 shrink-0 object-contain select-none drop-shadow-sm"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-[22px] font-black tracking-tight sm:text-[25px]">
                      {sessionEnded ? '本节课已结束，作品已自动保存' : '作品已提交'}
                    </h1>
                    <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-extrabold">
                      {sessionEnded ? '已下课' : '在线待命'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-white/85">
                    {ctx.plan_title} · {ctx.task.title}
                  </p>
                </div>
              </div>
              <span className="rounded-xl bg-black/15 px-3 py-1.5 font-mono text-xs font-bold text-white/95">
                {String(ctx.seat_no).padStart(2, '0')} 号座 · {ctx.display_names.join(' / ')}
              </span>
            </div>

            {/* 主体双栏网格 */}
            <div className="grid gap-5 p-6 lg:grid-cols-12">
              {/* 左栏（5列）：核心成绩 + 素养徽章 + 状态与快捷按钮 */}
              <div className="flex flex-col justify-between gap-4 lg:col-span-5">
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-center">
                      <div className="text-[11px] font-bold text-[#64748B]">仿真尝试</div>
                      <div className="mt-1 text-[22px] font-black text-[#0F172A] tabular-nums">
                        {recentRuns.length}<span className="ml-0.5 text-xs font-bold text-[#64748B]">次</span>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE]/75 p-3 text-center">
                      <div className="text-[11px] font-bold text-[#1D5C3B]">最好用时</div>
                      <div className="mt-1 text-[22px] font-black text-[#1D5C3B] tabular-nums">
                        {fastestDur !== null ? `${fastestDur}s` : '已交'}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-center">
                      <div className="text-[11px] font-bold text-[#64748B]">拍照记录</div>
                      <div className="mt-1 text-[22px] font-black text-[#0E3386] tabular-nums">
                        {totalPhotos}<span className="ml-0.5 text-xs font-bold text-[#64748B]">张</span>
                      </div>
                    </div>
                  </div>

                  {lesson && (
                    <div
                      className={`rounded-2xl border p-4 transition ${
                        allCorrect
                          ? 'border-[#B6DFC7] bg-gradient-to-br from-[#E9F5EE] to-[#F0FDF4]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                            allCorrect ? 'bg-[#236B46] text-white shadow-sm' : 'bg-[#E2E8F0] text-[#64748B]'
                          }`}
                        >
                          <Award className="h-6 w-6" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-black text-[#0F172A]">{lesson.badge.name}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                                allCorrect
                                  ? 'bg-[#236B46] text-white'
                                  : 'bg-white text-[#64748B] ring-1 ring-[#CBD5E1]'
                              }`}
                            >
                              {allCorrect ? '已点亮' : `进度 ${correctCount}/${quizList.length}`}
                            </span>
                          </div>
                          <p className="mt-1 text-xs font-semibold text-[#475569]">
                            {allCorrect ? lesson.badge.tagline : '完成右侧原理测验即可获取本课徽章'}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-start gap-2.5 rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA]/70 px-4 py-3 text-xs text-[#0E3386]">
                    <span className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#236B46]" />
                    <div className="leading-relaxed">
                      <div className="font-extrabold">
                        {sessionEnded ? '作品与运行记录已保存' : '等待老师讲评或下发下一个任务'}
                      </div>
                      <div className="mt-0.5 text-[#334155]">
                        {sessionEnded
                          ? '可留在当前页查看作品或回放，换人上机请点「退出当前座位」。'
                          : '老师下发新任务或退回修改时，画面会自动更新。'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 操作按钮组 */}
                <div className="space-y-2 border-t border-[#EEF2F6] pt-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setScreen('workspace')}
                      className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#0E3386] px-3 text-sm font-bold text-white shadow-xs transition hover:bg-[#0B286B] cursor-pointer"
                    >
                      <BookOpen className="h-4 w-4" />
                      查看作品
                    </button>
                    {ctx.trained_replay && recentRuns.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReplayRunId(bestRun?.run_id ?? null);
                          setReplayTime(0);
                          setReplayPlaying(true);
                          setScreen('replay');
                        }}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[#0E3386]/30 bg-[#EAEFFA] px-3 text-sm font-bold text-[#0E3386] transition hover:bg-[#dce7fa] cursor-pointer"
                      >
                        <Film className="h-4 w-4" />
                        双屏回放
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setScreen('task_card')}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm font-bold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                      >
                        <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                        回看原理
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {!sessionEnded ? (
                      <button
                        type="button"
                        onClick={() => void toggleHelp()}
                        className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition cursor-pointer ${
                          helpActive
                            ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                            : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <Hand className="h-3.5 w-3.5" />
                        {helpActive ? '已举手（请求退回修改）' : '举手请老师退回'}
                      </button>
                    ) : (
                      <span />
                    )}
                    {!antiEscapeActive && (
                      <button
                        type="button"
                        onClick={() => setShowExitConfirm(true)}
                        className="h-9 rounded-xl border border-[#E2E8F0] px-3 text-xs font-bold text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A] cursor-pointer"
                      >
                        退出座位
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 右栏（7列）：聚焦原理快问快答 + 生活与安全思考 */}
              <div className="flex flex-col justify-between gap-4 lg:col-span-7">
                {lesson && currentQuiz ? (
                  <>
                    <div className="flex-1 rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-black text-[#0F172A]">
                          <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                          原理巩固测验
                        </span>
                        <div className="flex items-center gap-1.5">
                          {quizList.map((q, idx) => {
                            const right = quizAnswers[idx] === q.answer_index;
                            const active = safeQuizIdx === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setActiveQuizIdx(idx)}
                                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                                  active
                                    ? 'bg-[#0E3386] text-white'
                                    : right
                                      ? 'bg-[#E9F5EE] text-[#1D5C3B] ring-1 ring-[#B6DFC7]'
                                      : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                                }`}
                              >
                                {right && <span>✓</span>}
                                第 {idx + 1} 题
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mt-4 text-[16px] font-extrabold leading-snug text-[#0F172A]">
                        {safeQuizIdx + 1}. {currentQuiz.question}
                      </div>

                      <div className="mt-3 space-y-2">
                        {currentQuiz.options.map((opt, oIdx) => {
                          const picked = quizAnswers[safeQuizIdx];
                          const selected = picked === oIdx;
                          let cls = 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#0E3386]/60';
                          if (selected && oIdx === currentQuiz.answer_index) {
                            cls = 'border-[#236B46] bg-[#E9F5EE] text-[#1D5C3B]';
                          } else if (selected && oIdx !== currentQuiz.answer_index) {
                            cls = 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412]';
                          }
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() => {
                                const wasAllCorrect =
                                  quizList.length > 0 && quizList.every((q, idx) => quizAnswers[idx] === q.answer_index);
                                const nextAns = { ...quizAnswers, [safeQuizIdx]: oIdx };
                                const nowAllCorrect =
                                  quizList.length > 0 && quizList.every((q, idx) => nextAns[idx] === q.answer_index);
                                if (oIdx === currentQuiz.answer_index) playSuccessChord();
                                else playTapSound();
                                setQuizAnswers(nextAns);
                                if (nowAllCorrect && !wasAllCorrect && lesson?.badge.name) {
                                  showToast(`已点亮本课徽章「${lesson.badge.name}」并同步至学习档案`, 'ok');
                                }
                                if (!isPreview && ctx) {
                                  void apiRequest('/api/v1/student/quiz', {
                                    method: 'POST',
                                    body: {
                                      session_id: ctx.session_id,
                                      seat_no: ctx.seat_no,
                                      unit_id: ctx.task.unit_id,
                                      answers: nextAns,
                                    },
                                  }).catch(() => {});
                                }
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-xl border-2 px-4 py-2.5 text-left text-[13.5px] font-bold transition cursor-pointer ${cls}`}
                            >
                              <span>
                                <span className="mr-2 font-mono text-xs opacity-70">{String.fromCharCode(65 + oIdx)}.</span>
                                {opt}
                              </span>
                              {selected && (
                                <span className="shrink-0 text-xs font-black">
                                  {oIdx === currentQuiz.answer_index ? '✓ 正确' : '未答对'}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {quizAnswers[safeQuizIdx] !== undefined && (
                        <div
                          className={`mt-3 flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs font-semibold leading-relaxed ${
                            quizAnswers[safeQuizIdx] === currentQuiz.answer_index
                              ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                              : 'bg-[#FFF3EC] text-[#9A3412]'
                          }`}
                        >
                          <span>
                            {quizAnswers[safeQuizIdx] === currentQuiz.answer_index ? '答对了：' : '提示：'}
                            {currentQuiz.explanation}
                          </span>
                          {quizAnswers[safeQuizIdx] === currentQuiz.answer_index && safeQuizIdx < quizList.length - 1 && (
                            <button
                              type="button"
                              onClick={() => setActiveQuizIdx(safeQuizIdx + 1)}
                              className="shrink-0 rounded-lg bg-[#236B46] px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-[#1D5C3B] cursor-pointer"
                            >
                              下一题 →
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-[#F4C4AC] bg-[#FFF9F5] px-5 py-3.5 text-xs leading-relaxed">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[#9A3412]">生活与安全思考</span>
                        <span className="rounded bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#0E3386] ring-1 ring-[#F4C4AC]">
                          {lesson.module_name}
                        </span>
                      </div>
                      <p className="mt-1 font-bold text-[#0F172A]">{lesson.reflection}</p>
                      <p className="mt-1 text-[#64748B]">安全边界：{lesson.real_world.safety_ethics}</p>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-sm text-[#475569]">
                    <CheckCircle2 className="h-10 w-10 text-[#236B46]" />
                    <div className="mt-2 font-extrabold text-[#0F172A]">本课实训任务已提交</div>
                    <p className="mt-1 text-xs">可点击左侧按钮查看作品或观看双屏回放。</p>
                  </div>
                )}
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
        {showExitConfirm && (
          <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
            <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl">
              <h3 className="text-[22px] font-black text-[#0F172A]">要离开当前座位吗？</h3>
              <p className="mt-2 text-sm text-[#475569]">
                {workStatus === 'submitted'
                  ? '作品已保存。退出后将回到选座页面。'
                  : '退出后将离开当前座位并回到选座页面。'}
              </p>
              <div className="mt-6 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowExitConfirm(false)}
                  className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
                >
                  留在课堂
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExitConfirm(false);
                    returnToStart();
                  }}
                  className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
                >
                  确认退出座位
                </button>
              </div>
            </div>
          </div>
        )}
        {toast && <ToastBanner text={toast.text} tone={toast.tone} position="bottom-center" large onClose={() => setToast(null)} />}
      </div>
    );
};
