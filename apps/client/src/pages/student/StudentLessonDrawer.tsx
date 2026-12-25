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


export interface StudentLessonDrawerProps {
  ctx: JoinResponse;
  guideTab: 'mission' | 'principles' | 'context';
  setGuideTab: (t: 'mission' | 'principles' | 'context') => void;
  setShowLessonDrawer: (v: boolean) => void;
  setScreen: (s: StudentScreen) => void;
}

export const StudentLessonDrawer: React.FC<StudentLessonDrawerProps> = ({
  ctx,
  guideTab,
  setGuideTab,
  setShowLessonDrawer,
  setScreen,
}) => {
        const { tx, tUnit, tModule, tDyn } = useI18n();
        const lesson = ctx.task.meta.lesson;
        const unitTitle = tUnit(ctx.task.unit_id, ctx.task.title);
        const steps = ctx.task.meta.steps
          ? ctx.task.meta.steps.map((s) => tDyn(s))
          : [
              tx('拼积木', 'Montar blocos', 'Snap blocks'),
              tx('点运行', 'Executar', 'Press Run'),
              tx('看结果，再改一改', 'Ver resultado e ajustar', 'Check result & tune'),
            ];
        const goalText = tDyn(ctx.task.meta.summary ?? ctx.task.meta.objectives.join('，'));
        return (
          <div
            className="yq-fade-in fixed inset-0 z-40 flex justify-end bg-[#0F172A]/35 backdrop-blur-[1px]"
            onClick={() => setShowLessonDrawer(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={tx('课程指南', 'Guia da Aula', 'Lesson Guide')}
              className="flex h-full w-full max-w-md flex-col overflow-hidden border-l border-[#E2E8F0] bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 pt-4 pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {lesson && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                          {tModule(lesson.module_id, lesson.module_name)}
                        </span>
                        <span className="rounded bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                          {tDyn(lesson.tier_label)}
                        </span>
                      </div>
                    )}
                    <h2 className="mt-1 truncate text-lg font-black text-[#0F172A]">
                      {tx('课程指南', 'Guia da Aula', 'Lesson Guide')} · {unitTitle}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowLessonDrawer(false)}
                    aria-label={tx('关闭课程指南', 'Fechar guia da aula', 'Close lesson guide')}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* 3 个清晰标签 */}
                <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-[#EEF2F6] p-1">
                  {(
                    [
                      { id: 'mission', label: tx('任务目标', 'Objetivo', 'Mission') },
                      { id: 'principles', label: tx('看·想·动原理', 'Ver·Pensar·Agir', 'See·Think·Act') },
                      { id: 'context', label: tx('情境与安全', 'Contexto e Seg.', 'Story & Safety') },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setGuideTab(t.id)}
                      className={`rounded-lg py-1.5 text-xs font-extrabold transition cursor-pointer ${
                        guideTab === t.id ? 'bg-white text-[#0E3386] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
                {guideTab === 'mission' && (
                  <>
                    <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F1F5FA]">
                      <div className="aspect-[340/185] w-full">
                        <SceneIllustration
                          sceneId={ctx.task.scene.scene_id}
                          modelId={ctx.task.robot.model_id}
                          anchors={ctx.task.scene.anchors}
                          goalAnchors={ctx.task.goal.anchors}
                        />
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#DCE6F7] bg-[#F5F8FF] p-4">
                      <div className="text-xs font-extrabold text-[#0E3386]">
                        {tx('今日实训目标', 'Objetivo de Hoje', "Today's Goal")}
                      </div>
                      <p className="mt-1 text-base font-black text-[#0F172A]">{goalText}</p>
                    </div>
                    <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] px-4 py-3 text-xs">
                      <span className="font-extrabold text-[#9A3412]">
                        {tx('安全红线：', 'Regra de segurança: ', 'Safety Rule: ')}
                      </span>
                      <span className="font-semibold text-[#334155]">{tDyn(ctx.task.meta.safety)}</span>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-extrabold text-[#475569]">
                        {tx('实训步骤', 'Passos da Prática', 'Lab Steps')}
                      </div>
                      {steps.map((st, idx) => (
                        <div key={idx} className="flex items-center gap-2.5 rounded-xl bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-bold text-[#0F172A]">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E3386] text-[11px] font-black text-white">
                            {idx + 1}
                          </span>
                          {st}
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {guideTab === 'principles' && lesson && (
                  <>
                    <div className="space-y-2">
                      <div className="text-xs font-extrabold text-[#475569]">
                        {tx('看 · 想 · 动 · 反馈 闭环', 'Ciclo Ver · Pensar · Agir · Feedback', 'See · Think · Act · Feedback Loop', '看 · 想 · 動 · 回饋 閉環')}
                      </div>
                      {[
                        { label: tx('看 · 感知', 'Ver · Perceção', 'See · Sense'), text: tDyn(lesson.loop_breakdown.see), cls: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]' },
                        { label: tx('想 · 决策', 'Pensar · Decisão', 'Think · Decide'), text: tDyn(lesson.loop_breakdown.think), cls: 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]' },
                        { label: tx('动 · 执行', 'Agir · Ação', 'Act · Execute'), text: tDyn(lesson.loop_breakdown.act), cls: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
                        { label: tx('再看 · 反馈', 'Rever · Feedback', 'Review · Feedback', '再看 · 回饋'), text: tDyn(lesson.loop_breakdown.feedback), cls: 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]' },
                      ].map((item) => (
                        <div key={item.label} className={`rounded-xl border px-3.5 py-2.5 ${item.cls}`}>
                          <div className="text-[11px] font-black">{item.label}</div>
                          <div className="mt-0.5 text-xs font-semibold text-[#1E293B]">{item.text}</div>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-2.5">
                      <div className="text-xs font-extrabold text-[#475569]">
                        {tx('核心原理卡片', 'Cartões de Conceitos', 'Core Concept Cards')}
                      </div>
                      {lesson.concepts.map((c, idx) => (
                        <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3.5">
                          <div className="text-sm font-black text-[#0F172A]">{tDyn(c.title)}</div>
                          <p className="mt-1 text-xs leading-relaxed text-[#334155]">{tDyn(c.explain)}</p>
                          {c.analogy && (
                            <p className="mt-1.5 rounded bg-[#FFF9F5] px-2.5 py-1 text-[11px] font-semibold text-[#9A3412]">
                              {tx('类比：', 'Analogia: ', 'Analogy: ')}{tDyn(c.analogy)}
                            </p>
                          )}
                          {c.subject_link && (
                            <div className="mt-1.5 text-[11px] font-bold text-[#0E3386]">
                              {tx('课标衔接：', 'Currículo: ', 'Standard: ')}{tDyn(c.subject_link)}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {guideTab === 'context' && lesson && (
                  <>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <div className="text-xs font-extrabold text-[#0E3386]">
                        {tx('本课情境', 'História da Aula', 'Lesson Story')} · {tDyn(lesson.story.title)}
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed font-medium text-[#334155]">
                        {tDyn(lesson.story.scene_hook)}
                      </p>
                      <p className="mt-2 rounded-lg bg-[#FFF3EC] px-3 py-2 text-xs font-extrabold text-[#9A3412]">
                        {tx('思考：', 'Reflexão: ', 'Think: ')}{tDyn(lesson.story.question)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 text-xs">
                      <div className="font-extrabold text-[#0F172A]">
                        {tx('现实生活中的同款机器人', 'Robôs Semelhantes no Mundo Real', 'Similar Robots in the Real World')}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {lesson.real_world.cases.map((cs, i) => (
                          <span key={i} className="rounded-lg bg-[#F8FAFC] px-2.5 py-1 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#E2E8F0]">
                            {tDyn(cs)}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#F4C4AC] bg-[#FFF9F5] p-4 text-xs">
                      <div className="font-extrabold text-[#9A3412]">
                        {tx('伦理与安全边界', 'Ética e Limites de Segurança', 'Ethics & Safety Boundaries')}
                      </div>
                      <p className="mt-1.5 leading-relaxed font-semibold text-[#334155]">
                        {tDyn(lesson.real_world.safety_ethics)}
                      </p>
                      <p className="mt-2 text-[#64748B]">
                        {tx('反思：', 'Reflexão: ', 'Reflection: ')}{tDyn(lesson.reflection)}
                      </p>
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowLessonDrawer(false);
                    setScreen('task_card');
                  }}
                  className="text-xs font-bold text-[#0E3386] hover:underline cursor-pointer"
                >
                  {tx('打开全屏导学卡（点读 / 打印）', 'Abrir ficha completa (áudio / imprimir)', 'Open full task card (read / print)', '開啟全螢幕導學卡（點讀 / 列印）')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowLessonDrawer(false)}
                  className="rounded-xl bg-[#0E3386] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-[#0B286B] cursor-pointer"
                >
                  {tx('继续实训', 'Continuar Prática', 'Back to Lab')}
                </button>
              </div>
            </div>
          </div>
        );
};
