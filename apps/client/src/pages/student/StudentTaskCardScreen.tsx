import React, { useEffect } from 'react';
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


export interface StudentTaskCardScreenProps {
  ctx: JoinResponse;
  isPreview: boolean;
  onGoHome: () => void;
  onExitPreview?: () => void;
  wsConnected: boolean;
  simOffline: boolean;
  workStatus: 'editing' | 'submitted' | 'returned' | 'pending_sync';
  recentRuns: RunRecord[];
  cardStep: 'brief' | 'principles';
  setCardStep: (v: 'brief' | 'principles') => void;
  selectedLoopNode: 'see' | 'think' | 'act' | 'feedback';
  setSelectedLoopNode: (v: 'see' | 'think' | 'act' | 'feedback') => void;
  selectedConceptIdx: number;
  setSelectedConceptIdx: (v: number) => void;
  predictChoice: number | null;
  setPredictChoice: (v: number | null) => void;
  readingKey: string | null;
  setReadingKey: (v: string | null) => void;
  readTokenRef: React.MutableRefObject<number>;
  setScreen: (s: StudentScreen) => void;
  setShowExitConfirm: (v: boolean) => void;
  classPaused: boolean;
  seatLocked: boolean;
  blackScreen: boolean;
  blackScreenMsg: string;
  inputLocked: boolean;
  powerNotice: { mode: 'reboot' | 'shutdown'; delayS: number } | null;
  antiEscapeActive: boolean;
  showExitConfirm: boolean;
  returnToStart: () => void;
}

export const StudentTaskCardScreen: React.FC<StudentTaskCardScreenProps> = ({
  ctx,
  isPreview,
  onGoHome,
  onExitPreview,
  wsConnected,
  simOffline,
  workStatus,
  recentRuns,
  cardStep,
  setCardStep,
  selectedLoopNode,
  setSelectedLoopNode,
  selectedConceptIdx,
  setSelectedConceptIdx,
  predictChoice,
  setPredictChoice,
  readingKey,
  setReadingKey,
  readTokenRef,
  setScreen,
  setShowExitConfirm,
  classPaused,
  seatLocked,
  blackScreen,
  blackScreenMsg,
  inputLocked,
  powerNotice,
  antiEscapeActive,
  showExitConfirm,
  returnToStart,
}) => {
    const { tx, tUnit, tScene, tModule, tLevel, tDyn } = useI18n();
    useEffect(() => {
      setShowExitConfirm(false);
    }, [ctx.session_id, ctx.task.unit_id, setShowExitConfirm]);
    const lesson = ctx.task.meta.lesson;
    const activeCardStep: 'brief' | 'principles' = lesson ? cardStep : 'brief';
    const unitTitle = tUnit(ctx.task.unit_id, ctx.task.title);
    const sceneName = tScene(ctx.task.scene.scene_id, ctx.scene.name);
    const levelLabel = tLevel(ctx.level).title;
    const steps = ctx.task.meta.steps
      ? ctx.task.meta.steps.map((s) => tDyn(s))
      : [
          tx('拼积木', 'Montar blocos', 'Snap blocks'),
          tx('点运行', 'Executar', 'Press Run'),
          tx('看结果，再改一改', 'Ver resultado e ajustar', 'Check result & tune'),
        ];
    const goalText = tDyn(ctx.task.meta.summary ?? ctx.task.meta.objectives.join('，'));
    const safetyText = tDyn(ctx.task.meta.safety);
    const stepIcons = [Code2, Play, Trophy];

    const loopNodes = lesson
      ? ([
          {
            id: 'see' as const,
            short: tx('看', 'Ver', 'See'),
            sub: tx('感知', 'Perceção', 'Sense'),
            badge: tx('看 · 感知', 'Ver · Perceção', 'See · Sense'),
            text: tDyn(lesson.loop_breakdown.see),
            icon: Eye,
            pillActive: 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] shadow-xs',
            panelCls: 'border-[#BFDBFE] bg-[#F5F9FF]',
            accent: 'text-[#1D4ED8]',
          },
          {
            id: 'think' as const,
            short: tx('想', 'Pensar', 'Think'),
            sub: tx('决策', 'Decisão', 'Decide'),
            badge: tx('想 · 决策', 'Pensar · Decisão', 'Think · Decide'),
            text: tDyn(lesson.loop_breakdown.think),
            icon: Cpu,
            pillActive: 'border-[#7C3AED] bg-[#F5F3FF] text-[#6D28D9] shadow-xs',
            panelCls: 'border-[#DDD6FE] bg-[#FAF8FF]',
            accent: 'text-[#6D28D9]',
          },
          {
            id: 'act' as const,
            short: tx('动', 'Agir', 'Act'),
            sub: tx('执行', 'Ação', 'Execute'),
            badge: tx('动 · 执行', 'Agir · Ação', 'Act · Execute'),
            text: tDyn(lesson.loop_breakdown.act),
            icon: Zap,
            pillActive: 'border-[#EA5B18] bg-[#FFF7ED] text-[#C2410C] shadow-xs',
            panelCls: 'border-[#FED7AA] bg-[#FFFBF5]',
            accent: 'text-[#C2410C]',
          },
          {
            id: 'feedback' as const,
            short: tx('再看', 'Rever', 'Review'),
            sub: tx('反馈', 'Feedback', 'Feedback', '回饋'),
            badge: tx('再看 · 反馈', 'Rever · Feedback', 'Review · Feedback', '再看 · 回饋'),
            text: tDyn(lesson.loop_breakdown.feedback),
            icon: RotateCcw,
            pillActive: 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D] shadow-xs',
            panelCls: 'border-[#BBF7D0] bg-[#F4FBF6]',
            accent: 'text-[#15803D]',
          },
        ] as const)
      : [];

    const activeLoop = loopNodes.find((n) => n.id === selectedLoopNode) ?? loopNodes[0];
    const safeConceptIdx = lesson ? Math.min(selectedConceptIdx, Math.max(0, lesson.concepts.length - 1)) : 0;
    const activeConcept = lesson?.concepts[safeConceptIdx];

    const readQueue: Array<{ key: string; text: string }> =
      activeCardStep === 'brief'
        ? [
            ...(lesson
              ? [
                  {
                    key: 'story-hook',
                    text: `${tDyn(lesson.story.title)}${tx('。', '. ', '. ')}${tDyn(lesson.story.scene_hook)}`,
                  },
                ]
              : []),
            { key: 'goal', text: `${tx('今日目标：', 'Objetivo de hoje: ', "Today's goal: ")}${goalText}` },
            { key: 'safety', text: `${tx('安全规则：', 'Regra de segurança: ', 'Safety rule: ')}${safetyText}` },
          ]
        : lesson
          ? [
              {
                key: 'loop',
                text: `${tx('第一步看，', 'Primeiro, ver: ', 'First, see: ')}${tDyn(lesson.loop_breakdown.see)}${tx('；第二步想，', '; segundo, pensar: ', '; second, think: ')}${tDyn(lesson.loop_breakdown.think)}${tx('；第三步动，', '; terceiro, agir: ', '; third, act: ')}${tDyn(lesson.loop_breakdown.act)}${tx('；第四步反馈，', '; quarto, rever: ', '; fourth, feedback: ', '；第四步回饋，')}${tDyn(lesson.loop_breakdown.feedback)}`,
              },
              ...(activeConcept
                ? [
                    {
                      key: 'concept',
                      text: `${tDyn(activeConcept.title)}${tx('。', '. ', '. ')}${tDyn(activeConcept.explain)}`,
                    },
                  ]
                : []),
              {
                key: 'predict',
                text: `${tx('实验前预测：', 'Previsão antes da prática: ', 'Pre-lab prediction: ')}${tDyn(lesson.predict_prompt.question)}`,
              },
            ]
          : [];

    const cancelRead = () => {
      readTokenRef.current += 1;
      stopSpeaking();
      setReadingKey(null);
    };

    const readOne = (key: string, text: string) => {
      if (readingKey === key) {
        cancelRead();
        return;
      }
      const token = ++readTokenRef.current;
      stopSpeaking();
      setReadingKey(key);
      speakOffline(text, {
        onEnd: () => {
          if (readTokenRef.current === token) setReadingKey(null);
        },
      });
    };

    const toggleFullRead = () => {
      if (readingKey) {
        cancelRead();
        return;
      }
      const token = ++readTokenRef.current;
      stopSpeaking();
      const playAt = (idx: number) => {
        if (readTokenRef.current !== token) return;
        if (idx >= readQueue.length) {
          setReadingKey(null);
          return;
        }
        const item = readQueue[idx];
        setReadingKey(item.key);
        speakOffline(item.text, {
          onEnd: () => {
            if (readTokenRef.current === token) playAt(idx + 1);
          },
        });
      };
      playAt(0);
    };

    const switchCardStep = (next: 'brief' | 'principles') => {
      cancelRead();
      setCardStep(next);
    };

    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={
            isPreview
              ? tx('教师预览 · 课前导学', 'Pré-visualização · Guia', 'Teacher Preview · Brief')
              : tx(
                  `学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座`,
                  `Aluno · Lugar ${String(ctx.seat_no).padStart(2, '0')}`,
                  `Student · Seat ${String(ctx.seat_no).padStart(2, '0')}`,
                )
          }
          subtitle={isPreview ? unitTitle : ctx.display_names.join(' ')}
          connected={wsConnected && !simOffline}
          onGoHome={
            isPreview
              ? onGoHome
              : workStatus === 'submitted'
                ? () => {
                    cancelRead();
                    setScreen('submitted');
                  }
                : antiEscapeActive
                  ? undefined
                  : () => {
                      cancelRead();
                      if (recentRuns.length > 0) setScreen('workspace');
                      else setShowExitConfirm(true);
                    }
          }
          rightSlot={
            <div className="flex items-center gap-2">
              {antiEscapeActive && (
                <StatusPill tone="blue">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {tx('专注课堂中', 'Modo Foco Ativo', 'Focus Mode On')}
                </StatusPill>
              )}
              <AudioSettingsPopover />
            </div>
          }
        />

        <div className="mx-auto flex w-full max-w-[1020px] flex-1 items-center justify-center p-4 sm:p-6">
          <div className="w-full overflow-hidden rounded-[28px] border border-white bg-white shadow-[0_26px_64px_-32px_rgba(15,23,42,0.22),0_2px_6px_-2px_rgba(15,23,42,0.05),0_0_0_1px_#E2E8F0]">
            {/* 头部：课程标题 + 2 步切换 + 朗读/打印 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] px-6 py-4 sm:px-8">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E3386] text-white shadow-[0_8px_18px_-8px_rgba(14,51,134,0.58)]">
                  <Bot className="h-6 w-6" strokeWidth={2.2} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                      {lesson ? tModule(lesson.module_id, lesson.module_name) : tx('今日任务', 'Tarefa de Hoje', "Today's Task")}
                    </span>
                    {lesson && (
                      <span className="shrink-0 rounded-md bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                        {tDyn(lesson.tier_label)}
                      </span>
                    )}
                    <h1 className="truncate text-[21px] font-black leading-tight tracking-tight text-[#0F172A] sm:text-[23px]">
                      {unitTitle}
                    </h1>
                  </div>
                  <p className="mt-0.5 truncate text-[12.5px] font-medium text-[#64748B]">
                    {sceneName} · {levelLabel} · {tx('点击文字可朗读', 'Clica no texto para ouvir', 'Click text to read aloud')}
                  </p>
                </div>
              </div>

              <div className="no-print flex shrink-0 items-center gap-2">
                {lesson && (
                  <div className="hidden sm:inline-flex">
                    <RubberSegment
                      aria-label={tx('导学步骤切换', 'Mudar passo do guia', 'Switch briefing step')}
                      value={activeCardStep}
                      onChange={(v) => switchCardStep(v as 'brief' | 'principles')}
                      items={[
                        { value: 'brief', label: tx('1 情境与目标', '1 Contexto e Objetivo', '1 Story & Goal') },
                        { value: 'principles', label: tx('2 原理与预测', '2 Princípios e Previsão', '2 Principles & Guess') },
                      ]}
                      size="sm"
                      radius={999}
                      inset={3}
                      equalSlots
                      trackColor="#F1F5F9"
                      thumbColor="#0E3386"
                      textColor="#475569"
                      activeTextColor="#FFFFFF"
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  title={tx('打印学习卡', 'Imprimir ficha de tarefa', 'Print task card', '列印學習卡')}
                  aria-label={tx('打印学习卡', 'Imprimir ficha de tarefa', 'Print task card', '列印學習卡')}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A] cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleFullRead}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition cursor-pointer ${
                    readingKey
                      ? 'border-[#0E3386] bg-[#0E3386] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#0E3386] hover:text-[#0E3386]'
                  }`}
                >
                  <Volume2 className={`h-3.5 w-3.5 ${readingKey ? 'animate-pulse' : ''}`} />
                  {readingKey ? tx('停止', 'Parar', 'Stop') : tx('朗读', 'Ouvir', 'Read')}
                </button>
              </div>
            </div>

            {/* 窄屏步骤条 */}
            {lesson && (
              <div className="no-print flex items-center justify-between gap-2 border-b border-[#EEF2F6] bg-[#F8FAFC] px-6 py-2 sm:hidden">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => switchCardStep('brief')}
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      activeCardStep === 'brief' ? 'bg-[#0E3386] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                    }`}
                  >
                    {tx('1 情境与目标', '1 Contexto', '1 Story & Goal')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchCardStep('principles')}
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      activeCardStep === 'principles' ? 'bg-[#0E3386] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                    }`}
                  >
                    {tx('2 原理与预测', '2 Princípios', '2 Principles')}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    cancelRead();
                    setScreen('workspace');
                  }}
                  className="text-xs font-bold text-[#64748B]"
                >
                  {tx('直接实训 →', 'Ir para o Lab →', 'Go to Lab →')}
                </button>
              </div>
            )}

            {/* 步骤 1：情境导入 + 今日目标 + 安全红线（一屏看全，零冗余重复） */}
            {activeCardStep === 'brief' && (
              <>
                <div className="grid items-stretch gap-5 px-6 py-5 sm:px-8 md:grid-cols-12">
                  {/* 左 5 列：实景图 + 现实同款 */}
                  <div className="flex flex-col gap-3 md:col-span-5">
                    <div className="relative flex flex-1 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F1F5FA]">
                      <div className="aspect-[340/216] h-full w-full">
                        <SceneIllustration
                          sceneId={ctx.task.scene.scene_id}
                          modelId={ctx.task.robot.model_id}
                          anchors={ctx.task.scene.anchors}
                          goalAnchors={ctx.task.goal.anchors}
                        />
                      </div>
                      <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[10.5px] font-semibold text-[#475569] shadow-2xs ring-1 ring-[#E2E8F0]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#EA5B18]" />
                        {tx('推荐路径示意', 'Rota sugerida', 'Suggested route')}
                      </span>
                    </div>
                    {lesson && (
                      <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#64748B]">
                          <Compass className="h-3.5 w-3.5 text-[#0E3386]" />
                          {tx('现实生活中的同款应用', 'Aplicações no Mundo Real', 'Real-World Applications')}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {lesson.real_world.cases.map((c, i) => (
                            <span
                              key={i}
                              className="rounded-lg bg-white px-2 py-0.5 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#E2E8F0]"
                            >
                              {tDyn(c)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 右 7 列：情境故事 + 任务目标 + 安全规则 */}
                  <div className="flex flex-col justify-between gap-3 md:col-span-7">
                    {lesson && (
                      <button
                        type="button"
                        onClick={() =>
                          readOne(
                            'story-hook',
                            `${tDyn(lesson.story.title)}${tx('。', '. ', '. ')}${tDyn(lesson.story.scene_hook)}`,
                          )
                        }
                        className={`group rounded-2xl border p-4 text-left transition duration-150 cursor-pointer ${
                          readingKey === 'story-hook'
                            ? 'border-[#0E3386]/50 bg-[#EEF3FD] shadow-xs ring-2 ring-[#0E3386]/20'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] hover:-translate-y-0.5 hover:border-[#C5D6F5] hover:bg-[#F2F6FC] hover:shadow-xs'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#0E3386]">
                            <BookOpen className="h-3.5 w-3.5" />
                            {tx('情境故事', 'História da Missão', 'Mission Story')}
                          </span>
                          <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'story-hook' ? 'animate-pulse text-[#0E3386]' : 'text-[#CBD5E1] group-hover:text-[#0E3386]'}`} />
                        </div>
                        <h2 className="mt-1 text-[18px] font-black leading-snug text-[#0F172A]">
                          {tDyn(lesson.story.title)}
                        </h2>
                        <p className="mt-1.5 text-[14px] leading-relaxed font-medium text-[#334155]">
                          {tDyn(lesson.story.scene_hook)}
                        </p>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        readOne('goal', `${tx('今日目标：', 'Objetivo de hoje: ', "Today's goal: ")}${goalText}`)
                      }
                      className={`group rounded-2xl border p-4 text-left transition duration-150 cursor-pointer ${
                        readingKey === 'goal'
                          ? 'border-[#0E3386] bg-[#EEF3FD] shadow-xs ring-2 ring-[#0E3386]/20'
                          : 'border-[#DCE6F7] bg-[#F5F8FF] hover:-translate-y-0.5 hover:border-[#0E3386]/55 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#0E3386]">
                          <Target className="h-3.5 w-3.5" />
                          {tx('今日实训目标', 'Objetivo de Hoje', "Today's Goal")}
                        </span>
                        <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'goal' ? 'animate-pulse text-[#0E3386]' : 'text-[#CBD5E1] group-hover:text-[#0E3386]'}`} />
                      </div>
                      <p className="mt-1 text-[18px] font-black leading-snug text-[#0F172A]">{goalText}</p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {steps.map((st, idx) => {
                          const StepIcon = stepIcons[idx % stepIcons.length];
                          return (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#DCE6F7]"
                            >
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0E3386] text-[10px] font-black text-white">
                                {idx + 1}
                              </span>
                              <StepIcon className="h-3 w-3 text-[#64748B]" />
                              {st}
                            </span>
                          );
                        })}
                      </div>
                    </button>

                    <SafetyMascotBanner
                      safetyText={ctx.task.meta.safety}
                      isReading={readingKey === 'safety'}
                      onSpeak={() =>
                        readOne('safety', `${tx('安全规则：', 'Regra de segurança: ', 'Safety rule: ')}${safetyText}`)
                      }
                      className="mt-5"
                    />
                  </div>
                </div>

                {/* 页脚 */}
                <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5 sm:px-8">
                  <button
                    type="button"
                    onClick={() => {
                      cancelRead();
                      setScreen('workspace');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-extrabold text-[#334155] transition hover:border-[#0E3386] hover:bg-[#F5F8FF] hover:text-[#0E3386] cursor-pointer"
                  >
                    {tx('直接进入实训', 'Ir direto para a prática', 'Jump to Lab')}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  {lesson ? (
                    <button
                      type="button"
                      onClick={() => switchCardStep('principles')}
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#0E3386] px-6 py-2.5 text-[15px] font-extrabold text-white shadow-sm transition hover:bg-[#0B286B] active:scale-[0.98] cursor-pointer"
                    >
                      {tx('下一步：探索「看·想·动」原理', 'Seguinte: Explorar Ver · Pensar · Agir', 'Next: Explore See · Think · Act')}
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        cancelRead();
                        setScreen('workspace');
                      }}
                      className="yq-start-btn"
                    >
                      <span className="yq-start-btn__text">{tx('开始实训', 'Iniciar Prática', 'Start Lab')}</span>
                    </button>
                  )}
                </div>
              </>
            )}

            {/* 步骤 2：交互式「看·想·动」原理探索 + 聚焦知识卡 + 动手前先猜一猜 */}
            {activeCardStep === 'principles' && lesson && activeLoop && (
              <>
                <div className="space-y-4 px-6 py-5 sm:px-8">
                  {/* 上半区：左交互式 4 节点闭环 + 右聚焦原理知识卡（每次聚焦 1 张，不堆文字墙） */}
                  <div className="grid gap-4 lg:grid-cols-12">
                    {/* 交互式闭环探索器 */}
                    <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 lg:col-span-6">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-[#0E3386]">
                            {tx(
                              '机器人工作闭环：看 → 想 → 动 → 反馈',
                              'Ciclo do Robô: Ver → Pensar → Agir → Feedback',
                              'Robot Loop: See → Think → Act → Feedback',
                              '機器人工作閉環：看 → 想 → 動 → 回饋',
                            )}
                          </span>
                          <span className="text-[11px] font-semibold text-[#64748B]">
                            {tx('点击节点切换', 'Clica num passo', 'Click a step')}
                          </span>
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-1">
                          {loopNodes.map((node, idx) => {
                            const NIcon = node.icon;
                            const isSel = selectedLoopNode === node.id;
                            return (
                              <React.Fragment key={node.id}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    playTapSound();
                                    setSelectedLoopNode(node.id);
                                  }}
                                  className={`flex flex-1 flex-col items-center gap-1 rounded-xl border-2 px-2 py-2.5 text-center transition cursor-pointer ${
                                    isSel
                                      ? node.pillActive
                                      : 'border-[#E2E8F0] bg-white text-[#64748B] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                                  }`}
                                >
                                  <NIcon className="h-4 w-4" />
                                  <span className="text-xs font-black">{node.short}</span>
                                  <span className="text-[10.5px] font-semibold opacity-80">{node.sub}</span>
                                </button>
                                {idx < loopNodes.length - 1 && (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#CBD5E1]" />
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => readOne(`loop-${activeLoop.id}`, `${activeLoop.badge}${tx('：', ': ', ': ')}${activeLoop.text}`)}
                        className={`mt-3 flex items-start justify-between gap-2 rounded-xl border p-3.5 text-left transition cursor-pointer ${activeLoop.panelCls}`}
                      >
                        <div>
                          <div className={`text-xs font-black ${activeLoop.accent}`}>{activeLoop.badge}</div>
                          <p className="mt-1 text-[14px] leading-relaxed font-bold text-[#0F172A]">
                            {activeLoop.text}
                          </p>
                        </div>
                        <Volume2 className={`mt-0.5 h-4 w-4 shrink-0 ${readingKey === `loop-${activeLoop.id}` ? 'animate-pulse text-[#0E3386]' : 'text-[#94A3B8]'}`} />
                      </button>
                    </div>

                    {/* 聚焦原理知识卡（胶囊切换，一次读懂 1 个概念） */}
                    {activeConcept && (
                      <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 lg:col-span-6">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#9A3412]">
                              <Lightbulb className="h-3.5 w-3.5 text-[#EA5B18]" />
                              {tx(
                                `本课核心原理（${safeConceptIdx + 1}/${lesson.concepts.length}）`,
                                `Conceito-Chave (${safeConceptIdx + 1}/${lesson.concepts.length})`,
                                `Core Concept (${safeConceptIdx + 1}/${lesson.concepts.length})`,
                              )}
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {lesson.concepts.map((c, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => {
                                    playTapSound();
                                    setSelectedConceptIdx(idx);
                                  }}
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition cursor-pointer ${
                                    safeConceptIdx === idx
                                      ? 'bg-[#0E3386] text-white'
                                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                                  }`}
                                >
                                  {tx(`要点 ${idx + 1}`, `Ponto ${idx + 1}`, `Key ${idx + 1}`)}
                                </button>
                              ))}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              readOne(
                                'concept',
                                `${tDyn(activeConcept.title)}${tx('。', '. ', '. ')}${tDyn(activeConcept.explain)}`,
                              )
                            }
                            className="mt-3 w-full text-left cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-[17px] font-black text-[#0F172A]">{tDyn(activeConcept.title)}</h3>
                              <Volume2 className={`h-4 w-4 shrink-0 ${readingKey === 'concept' ? 'animate-pulse text-[#0E3386]' : 'text-[#CBD5E1]'}`} />
                            </div>
                            <p className="mt-1.5 text-[13.5px] leading-relaxed font-medium text-[#334155]">
                              {tDyn(activeConcept.explain)}
                            </p>
                          </button>
                        </div>

                        <div className="mt-3 space-y-1.5 border-t border-[#EEF2F6] pt-2.5">
                          {activeConcept.analogy && (
                            <div className="rounded-lg bg-[#FFF9F5] px-3 py-1.5 text-xs font-semibold text-[#9A3412]">
                              {tx('生活类比：', 'Analogia: ', 'Analogy: ')}{tDyn(activeConcept.analogy)}
                            </div>
                          )}
                          {activeConcept.subject_link && (
                            <div className="text-[11px] font-bold text-[#0E3386]">
                              {tx('课标衔接：', 'Currículo: ', 'Standard: ')}{tDyn(activeConcept.subject_link)}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 下半区：动手前先猜一猜（先预测、再动手、再验证） */}
                  <div className="rounded-2xl border border-[#DCE6F7] bg-[#F7FAFF] px-5 py-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#0E3386] px-2 py-0.5 text-[11px] font-extrabold text-white">
                          {tx('实验前预测', 'Previsão', 'Predict First')}
                        </span>
                        <p className="mt-1.5 text-[15px] font-black text-[#0F172A]">
                          {tDyn(lesson.predict_prompt.question)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => readOne('predict', tDyn(lesson.predict_prompt.question))}
                        className="shrink-0 rounded-full p-1.5 text-[#64748B] hover:bg-white hover:text-[#0E3386] cursor-pointer"
                        aria-label={tx('朗读预测题', 'Ler pergunta de previsão', 'Read prediction question')}
                      >
                        <Volume2 className={`h-4 w-4 ${readingKey === 'predict' ? 'animate-pulse text-[#0E3386]' : ''}`} />
                      </button>
                    </div>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                      {lesson.predict_prompt.options.map((opt, idx) => {
                        const chosen = predictChoice === idx;
                        const isCorrect = idx === lesson.predict_prompt.answer_index;
                        let style = 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#0E3386]/60';
                        if (predictChoice !== null) {
                          if (chosen && isCorrect) style = 'border-[#236B46] bg-[#E9F5EE] text-[#1D5C3B]';
                          else if (chosen && !isCorrect) style = 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412]';
                          else if (isCorrect) style = 'border-[#236B46]/50 bg-[#F0FDF4] text-[#1D5C3B]';
                        }
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              playTapSound();
                              setPredictChoice(idx);
                            }}
                            className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2 text-left text-[13px] font-bold transition duration-150 cursor-pointer ${style}`}
                          >
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-black ${
                                predictChoice !== null && chosen && isCorrect
                                  ? 'bg-[#236B46] text-white'
                                  : predictChoice !== null && chosen && !isCorrect
                                    ? 'bg-[#EA5B18] text-white'
                                    : 'bg-[#F1F5F9] text-[#475569]'
                              }`}
                            >
                              {String.fromCharCode(65 + idx)}
                            </span>
                            <span className="min-w-0 leading-snug">{tDyn(opt)}</span>
                          </button>
                        );
                      })}
                    </div>
                    {predictChoice !== null && (
                      <div
                        className={`mt-2.5 rounded-xl px-3.5 py-2 text-xs font-semibold leading-relaxed ${
                          predictChoice === lesson.predict_prompt.answer_index
                            ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                            : 'bg-[#FFF3EC] text-[#9A3412]'
                        }`}
                      >
                        {predictChoice === lesson.predict_prompt.answer_index
                          ? tx('预测正确：', 'Acertaste: ', 'Correct: ')
                          : tx('参考解析：', 'Explicação: ', 'Explanation: ')}
                        {tDyn(lesson.predict_prompt.hint)}
                      </div>
                    )}
                  </div>
                </div>

                {/* 页脚：返回情境 + 进入 3D 实训 */}
                <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5 sm:px-8">
                  <button
                    type="button"
                    onClick={() => switchCardStep('brief')}
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-bold text-[#334155] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    {tx('返回情境与目标', 'Voltar ao Contexto', 'Back to Story & Goal')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cancelRead();
                      setScreen(workStatus === 'submitted' ? 'submitted' : 'workspace');
                    }}
                    className="yq-start-btn"
                  >
                    <span className="yq-start-btn__text">
                      {workStatus === 'submitted'
                        ? tx('返回复盘页', 'Voltar ao Resumo', 'Back to Review', '返回覆盤頁')
                        : tx('进入实训', 'Entrar no Lab', 'Enter Lab')}
                    </span>
                    <span className="yq-start-btn__svg" aria-hidden="true">
                      <svg xmlns="http://www.w3.org/2000/svg" width="50" height="20" viewBox="0 0 38 15" fill="none">
                        <path
                          fill="white"
                          d="M10 7.519l-.939-.344h0l.939.344zm14.386-1.205l-.981-.192.981.192zm1.276 5.509l.537.843.148-.094.107-.139-.792-.611zm4.819-4.304l-.385-.923h0l.385.923zm7.227.707a1 1 0 0 0 0-1.414L31.343.448a1 1 0 0 0-1.414 0 1 1 0 0 0 0 1.414l5.657 5.657-5.657 5.657a1 1 0 0 0 1.414 1.414l6.364-6.364zM1 7.519l.554.833.029-.019.094-.061.361-.23 1.277-.77c1.054-.609 2.397-1.32 3.629-1.787.617-.234 1.17-.392 1.623-.455.477-.066.707-.008.788.034.025.013.031.021.039.034a.56.56 0 0 1 .058.235c.029.327-.047.906-.39 1.842l1.878.689c.383-1.044.571-1.949.505-2.705-.072-.815-.45-1.493-1.16-1.865-.627-.329-1.358-.332-1.993-.244-.659.092-1.367.305-2.056.566-1.381.523-2.833 1.297-3.921 1.925l-1.341.808-.385.245-.104.068-.028.018c-.011.007-.011.007.543.84zm8.061-.344c-.198.54-.328 1.038-.36 1.484-.032.441.024.94.325 1.364.319.45.786.64 1.21.697.403.054.824-.001 1.21-.09.775-.179 1.694-.566 2.633-1.014l3.023-1.554c2.115-1.122 4.107-2.168 5.476-2.524.329-.086.573-.117.742-.115s.195.038.161.014c-.15-.105.085-.139-.076.685l1.963.384c.192-.98.152-2.083-.74-2.707-.405-.283-.868-.37-1.28-.376s-.849.069-1.274.179c-1.65.43-3.888 1.621-5.909 2.693l-2.948 1.517c-.92.439-1.673.743-2.221.87-.276.064-.429.065-.492.057-.043-.006.066.003.155.127.07.099.024.131.038-.063.014-.187.078-.49.243-.94l-1.878-.689zm14.343-1.053c-.361 1.844-.474 3.185-.413 4.161.059.95.294 1.72.811 2.215.567.544 1.242.546 1.664.459a2.34 2.34 0 0 0 .502-.167l.15-.076.049-.028.018-.011c.013-.008.013-.008-.524-.852l-.536-.844.019-.012c-.038.018-.064.027-.084.032-.037.008.053-.013.125.056.021.02-.151-.135-.198-.895-.046-.734.034-1.887.38-3.652l-1.963-.384zm2.257 5.701l.791.611.024-.031.08-.101.311-.377 1.093-1.213c.922-.954 2.005-1.894 2.904-2.27l-.771-1.846c-1.31.547-2.637 1.758-3.572 2.725l-1.184 1.314-.341.414-.093.117-.025.032c-.01.013-.01.013.781.624zm5.204-3.381c.989-.413 1.791-.42 2.697-.307.871.108 2.083.385 3.437.385v-2c-1.197 0-2.041-.226-3.19-.369-1.114-.139-2.297-.146-3.715.447l.771 1.846z"
                        />
                      </svg>
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {showExitConfirm && (
          <ExitConfirmModal
            onCancel={() => setShowExitConfirm(false)}
            onConfirm={returnToStart}
          />
        )}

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
