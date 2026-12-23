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


export interface StudentResultModalProps {
  ctx: JoinResponse;
  isPreview: boolean;
  showScore: boolean;
  lockedBySubmit: boolean;
  simResult: SimExecutionResult;
  recentRuns: RunRecord[];
  bestRun: RunRecord | null;
  capturedPhotos: CapturedPhoto[];
  compareRuns: RunRecord[];
  buildStudentReportData: (res?: SimExecutionResult | null) => StudentReportData | null;
  replaySpecificRun: (rec: RunRecord) => void;
  setShowResultModal: (v: boolean) => void;
  setShowSubmitConfirm: (v: boolean) => void;
  setShowLessonDrawer: (v: boolean) => void;
  setGuideTab: (t: 'mission' | 'principles' | 'context') => void;
  setLightboxPhoto: (p: { label: string; t: number; url: string } | null) => void;
  setReplayRunId: (v: string | null) => void;
  setReplayTime: (t: number) => void;
  setReplayPlaying: (v: boolean) => void;
  setScreen: (s: StudentScreen) => void;
}

export const StudentResultModal: React.FC<StudentResultModalProps> = ({
  ctx,
  isPreview,
  showScore,
  lockedBySubmit,
  simResult,
  recentRuns,
  bestRun,
  capturedPhotos,
  compareRuns,
  buildStudentReportData,
  replaySpecificRun,
  setShowResultModal,
  setShowSubmitConfirm,
  setShowLessonDrawer,
  setGuideTab,
  setLightboxPhoto,
  setReplayRunId,
  setReplayTime,
  setReplayPlaying,
  setScreen,
}) => {
  return (
        <div className="yq-fade-in fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="本次运行结果"
            className="yq-scale-in flex max-h-[88vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[24px] border border-[#E2E8F0] bg-white shadow-[0_28px_70px_-24px_rgba(15,23,42,0.3)]"
          >
            {(() => {
              const latest = simResult;
              const fallbackRun = recentRuns[recentRuns.length - 1];
              const prevRun = recentRuns.length >= 2 ? recentRuns[recentRuns.length - 2] : null;
              const outcome = latest?.outcome ?? fallbackRun?.outcome ?? 'incomplete';
              const errCode = (latest?.errorCode ?? fallbackRun?.error_code ?? 'E206') as ErrorCode;
              const dur = latest?.durationS ?? fallbackRun?.duration_s ?? 0;
              const score = latest?.autoScore ?? fallbackRun?.auto_score ?? 0;
              const headline = formatErrorMessage(errCode, 'student');
              const isNewBest =
                outcome === 'completed' &&
                bestRun?.outcome === 'completed' &&
                dur <= bestRun.duration_s + 0.01;
              const fasterDelta =
                outcome === 'completed' && prevRun && prevRun.outcome === 'completed'
                  ? Math.round((prevRun.duration_s - dur) * 10) / 10
                  : null;
              const mascotSrc =
                outcome === 'completed'
                  ? isNewBest
                    ? ipCheerImg
                    : ipPassImg
                  : outcome === 'collision' || outcome === 'timeout'
                    ? ipOopsImg
                    : ipConfusedImg;
              const heroSoft =
                outcome === 'completed'
                  ? 'bg-[#E9F5EE] text-[#1D5C3B] border-[#B6DFC7]'
                  : outcome === 'collision' || outcome === 'timeout'
                    ? 'bg-[#FFF3EC] text-[#9A3412] border-[#F4C4AC]'
                    : 'bg-[#EAEFFA] text-[#0E3386] border-[#C5D6F5]';

              const paramKeys = ctx.task.params.map((p) => ({
                name: p.name,
                label:
                  p.label ??
                  (p.name === 'speed' ? '速度' : p.name === 'safety_distance' ? '安全距离' : p.name === 'grasp_height_cm' ? '抓取高度' : p.name),
                unit: p.unit === 'm/s' ? '米/秒' : p.unit === 'm' ? '米' : p.unit === 'cm' ? '厘米' : p.unit,
              }));

              const insight = ctx.task.meta.lesson
                ? (ctx.task.meta.lesson.failure_insights[errCode] ??
                    (outcome === 'completed'
                      ? ctx.task.meta.lesson.failure_insights['E200'] ?? ctx.task.meta.lesson.failure_insights['E000']
                      : ctx.task.meta.lesson.failure_insights['E206'] ??
                        Object.values(ctx.task.meta.lesson.failure_insights)[0]))
                : null;

              return (
                <>
                  {/* 固定顶部结果横幅（YuanQee IP 形象 + 清晰编辑排版） */}
                  <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#EEF2F6] bg-white px-6 py-4 text-[#0F172A]">
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <img
                        src={mascotSrc}
                        alt=""
                        className="-my-2.5 h-[96px] w-[96px] shrink-0 object-contain select-none drop-shadow-xs"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[21px] font-black leading-tight text-[#0F172A]">{headline}</h2>
                          {isNewBest && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F0FDF4] px-2.5 py-0.5 text-[11px] font-bold text-[#15803D]">
                              <Trophy className="h-3 w-3" />
                              最好成绩
                            </span>
                          )}
                          {fasterDelta !== null && fasterDelta > 0.2 && (
                            <span className="shrink-0 rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-bold text-[#0E3386]">
                              快了 {fasterDelta}s
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs font-medium text-[#64748B]">
                          {outcome === 'collision'
                            ? '发生碰撞 · 调整安全距离或速度再试试'
                            : outcome === 'timeout'
                              ? '运行超时 · 检查路线或提升合理速度'
                              : outcome === 'completed'
                                ? '安全完成 · 无碰撞'
                                : '暂未完成全部目标 · 检查积木顺序'}
                          {bestRun?.outcome === 'completed' ? ` · 历史最快 ${bestRun.duration_s} 秒` : ''}
                          {showScore ? ` · 参考得分 ${score} 分` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4">
                      <div className="text-right">
                        <div className="text-[11px] font-bold text-[#94A3B8]">本次用时</div>
                        <div className="flex items-baseline justify-end gap-1">
                          <span className="text-[28px] font-black leading-none text-[#0F172A] tabular-nums">{dur}</span>
                          <span className="text-xs font-bold text-[#64748B]">秒</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 border-l border-[#EEF2F6] pl-4">
                        <SpeakButton text={`${headline}，用时${dur}秒`} label="读" size="sm" />
                        <button
                          type="button"
                          onClick={() => setShowResultModal(false)}
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
                          aria-label="关闭"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 可滚动内容区 */}
                  <div className="flex-1 space-y-3 overflow-y-auto p-5">
                    {/* 并排卡片：左原理小发现 + 右目标完成情况 */}
                    <div className={`grid gap-3 ${insight && latest ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
                      {insight && (
                        <div className="flex flex-col justify-between rounded-2xl border border-[#C5D6F5] bg-[#F3F7FE] p-4">
                          <div className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#0E3386] text-white">
                              <Lightbulb className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-extrabold text-[#0E3386]">
                                原理解析 · {insight.title.replace(/^原理小发现[：:]\s*/, '')}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed font-semibold text-[#334155]">
                                {insight.body}
                              </p>
                            </div>
                          </div>
                          <div className="mt-2.5 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setShowResultModal(false);
                                setGuideTab('principles');
                                setShowLessonDrawer(true);
                              }}
                              className="text-[11.5px] font-extrabold text-[#0E3386] hover:underline cursor-pointer"
                            >
                              回看本课原理 →
                            </button>
                          </div>
                        </div>
                      )}

                      {latest && (
                        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-[#0F172A]">
                              <Target className="h-4 w-4 text-[#0E3386]" />
                              目标完成情况
                            </span>
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${heroSoft}`}>
                              {latest.goalSummary.completedSteps}/{latest.goalSummary.totalSteps} 已完成
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
                            {ctx.task.goal.anchors.map((aid, idx) => {
                              const done = latest.visitedAnchors.includes(aid);
                              const lbl = ctx.task.scene.anchors.find((a) => a.id === aid)?.label ?? aid;
                              return (
                                <span
                                  key={`${aid}-${idx}`}
                                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${
                                    done ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#EFF3F8] text-[#616E7C]'
                                  }`}
                                >
                                  <span>{done ? '✓' : '○'}</span>
                                  {lbl}
                                </span>
                              );
                            })}
                            {ctx.task.goal.photo_at.length > 0 && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${
                                  latest.photosCount >= ctx.task.goal.photo_at.length
                                    ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                                    : 'bg-[#FFF3EC] text-[#9A3412]'
                                }`}
                              >
                                <Camera className="h-3 w-3" />
                                拍照 {Math.min(latest.photosCount, ctx.task.goal.photo_at.length)}/{ctx.task.goal.photo_at.length}
                              </span>
                            )}
                          </div>
                          {latest.outcome !== 'completed' && latest.goalSummary.missingHints.length > 0 && (
                            <div className="mt-2 rounded-xl bg-[#FFF3EC] px-3 py-1.5 text-xs font-semibold text-[#9A3412]">
                              小提示：{latest.goalSummary.missingHints.slice(0, 2).join('；')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 机器人前置相机真实拍照缩略图 */}
                    {capturedPhotos.length > 0 && (
                      <div className="rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-[#0F172A]">
                            <Camera className="h-4 w-4 text-[#EA5B18]" />
                            机器人拍到的照片
                          </span>
                          <span className="text-[11px] font-semibold text-[#475569]">{capturedPhotos.length} 张 · 点击放大</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {capturedPhotos.slice(0, 3).map((ph, idx) => (
                            <button
                              key={idx}
                              type="button"
                              disabled={!ph.url}
                              onClick={() => ph.url && setLightboxPhoto({ label: ph.label, t: ph.t, url: ph.url })}
                              className="group relative overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#EFF3F8] text-left transition hover:border-[#0E3386] cursor-pointer"
                            >
                              {ph.url ? (
                                <>
                                  <img src={ph.url} alt={ph.label} className="h-16 w-full object-cover transition group-hover:scale-105" />
                                  <span className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition group-hover:opacity-100">
                                    <ZoomIn className="h-3.5 w-3.5" />
                                  </span>
                                </>
                              ) : (
                                <div className="flex h-16 items-center justify-center text-xs text-[#475569]">相机画面</div>
                              )}
                              <div className="truncate bg-white px-2 py-1 text-center text-xs font-semibold text-[#0F172A]">
                                {ph.label} ({ph.t}s)
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 尝试记录对比表 */}
                    {compareRuns.length > 0 && (
                      <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white">
                        <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2">
                          <span className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-[#0F172A]">
                            <Sliders className="h-4 w-4 text-[#0E3386]" />
                            {compareRuns.length} 次尝试对比
                          </span>
                          <span className="text-[11px] font-semibold text-[#9A3412]">
                            一次只改一个参数再对比 · 橙色为本次改动
                          </span>
                        </div>
                        <div className="max-h-[160px] overflow-y-auto">
                          <table className="w-full text-left text-[13.5px]">
                            <thead className="sticky top-0 z-10 bg-[#EFF3F8] text-[#334155]">
                              <tr>
                                <th scope="col" className="px-3.5 py-1.5 font-bold">次数</th>
                                <th scope="col" className="px-3.5 py-1.5 font-bold">结果</th>
                                <th scope="col" className="px-3.5 py-1.5 font-bold">用时</th>
                                {paramKeys.map((pk) => (
                                  <th scope="col" key={pk.name} className="px-3.5 py-1.5 font-bold">{pk.label}</th>
                                ))}
                                <th scope="col" className="px-3 py-1.5 text-right font-bold">重放</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFF3F8]">
                              {compareRuns.toReversed().map((run, idx, reversedRuns) => {
                                const prev = idx > 0 ? reversedRuns[idx - 1] : null;
                                const absIdx = compareRuns.length - idx;
                                const isBest = bestRun?.run_id === run.run_id && run.outcome === 'completed';
                                return (
                                  <tr key={run.run_id} className="hover:bg-[#F8FAFC]">
                                    <td className="whitespace-nowrap px-3.5 py-1.5 font-semibold text-[#0F172A]">第 {absIdx} 次</td>
                                    <td className="px-3.5 py-1.5">
                                      <StatusPill tone={run.outcome === 'completed' ? 'green' : run.outcome === 'collision' ? 'red' : 'orange'}>
                                        {tOutcome(run.outcome)}
                                      </StatusPill>
                                    </td>
                                    <td className={`whitespace-nowrap px-3.5 py-1.5 ${isBest ? 'font-black text-[#236B46]' : 'font-semibold'}`}>
                                      {run.duration_s} 秒 {isBest ? '★' : ''}
                                    </td>
                                    {paramKeys.map((pk) => {
                                      const v = run.params?.[pk.name];
                                      const changed = prev !== null && prev.params?.[pk.name] !== v;
                                      return (
                                        <td
                                          key={pk.name}
                                          className={`whitespace-nowrap px-3.5 py-1.5 ${changed ? 'font-extrabold text-[#9A3412]' : 'text-[#0F172A]'}`}
                                        >
                                          {v !== undefined ? `${v} ${pk.unit}` : '—'}
                                        </td>
                                      );
                                    })}
                                    <td className="px-3 py-1.5 text-right">
                                      <button
                                        type="button"
                                        onClick={() => replaySpecificRun(run)}
                                        className="rounded-lg bg-[#EAEFFA] px-2 py-0.5 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                                      >
                                        重放
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 固定底栏：操作按钮永远清晰可见，绝不裁切 */}
                  <div className="yq-btn-group flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
                    <span className="hidden text-xs font-semibold text-[#475569] sm:inline">
                      建议每次仅调整一个参数，对比用时与安全性变化
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5 ml-auto">
                      <button
                        type="button"
                        onClick={() => {
                          const d = buildStudentReportData(latest);
                          if (d) void downloadStudentReportPng(d);
                        }}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl border-2 border-[#159957] bg-[#EDF9F2] px-4 text-sm font-bold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
                      >
                        <Download className="h-4 w-4" />
                        下载成果海报
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const d = buildStudentReportData(latest);
                          if (d) openPrintableStudentReport(d);
                        }}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-white px-4 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                      >
                        <Printer className="h-4 w-4" />
                        打印报告
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowResultModal(false)}
                        className="yq-btn-secondary h-11 min-w-[100px] rounded-xl px-4 text-sm font-bold cursor-pointer"
                      >
                        再试一次
                      </button>
                      {ctx.trained_replay && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowResultModal(false);
                            setReplayRunId(bestRun?.run_id ?? null);
                            setReplayTime(0);
                            setReplayPlaying(true);
                            setScreen('replay');
                          }}
                          className="h-11 min-w-[116px] rounded-xl border-2 border-[#0E3386] bg-[#EAEFFA] px-5 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                        >
                          看回放
                        </button>
                      )}
                      {!isPreview && !lockedBySubmit && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowResultModal(false);
                            setShowSubmitConfirm(true);
                          }}
                          className="h-11 min-w-[132px] rounded-xl bg-[#EA5B18] px-6 text-sm font-extrabold text-white shadow-xs hover:bg-[#D44D0F] cursor-pointer"
                        >
                          提交作品
                        </button>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
  );
};
