import React, { useEffect, useRef } from 'react';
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
  Star,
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
import { CourseHeroVisual, getConceptArt, LOOP_STEP_ART } from '../../components/CourseVisuals';
import { SeatSwipeCheckin } from '../../components/SeatSwipeCheckin';
import { Step, Stepper } from '../../components/Stepper';
import { playGentleRetrySound, playSuccessChord } from '../../utils/sound';
import { speakAuto, speakOffline, stopSpeaking } from '../../utils/tts';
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
    const { tx, tUnit, tScene, tModule, tLevel, tRobot, tDyn } = useI18n();
    const readPauseTimerRef = useRef<number | null>(null);
    useEffect(() => {
      setShowExitConfirm(false);
    }, [ctx.session_id, ctx.task.unit_id, setShowExitConfirm]);
    useEffect(() => {
      return () => {
        if (readPauseTimerRef.current !== null) {
          window.clearTimeout(readPauseTimerRef.current);
          readPauseTimerRef.current = null;
        }
      };
    }, []);
    const lesson = ctx.task.meta.lesson;
    const activeCardStep: 'brief' | 'principles' = lesson ? cardStep : 'brief';
    const unitTitle = tUnit(ctx.task.unit_id, ctx.task.title);
    const sceneName = tScene(ctx.task.scene.scene_id, ctx.scene.name);
    const robotShortName = tRobot(ctx.task.robot.model_id).shortName;
    const levelLabel = tLevel(ctx.level).title;
    const steps = ctx.task.meta.steps
      ? ctx.task.meta.steps.map((s) => tDyn(s))
      : [
          tx('拼积木', 'Montar blocos', 'Snap blocks', '拼積木'),
          tx('点运行', 'Executar', 'Press Run', '點運行'),
          tx('拿星星', 'Ganhar estrelas', 'Earn stars', '拿星星'),
        ];
    const goalText = tDyn(ctx.task.meta.summary ?? ctx.task.meta.objectives.join('，'));
    const safetyText = tDyn(ctx.task.meta.safety);
    const stepIcons = [Code2, Play, Star];
    const stepAccents = [
      'bg-[#0E3386] text-white',
      'bg-[#EA5B18] text-white',
      'bg-[#16A34A] text-white',
    ];

    const loopNodes = lesson
      ? ([
          {
            id: 'see' as const,
            num: '1',
            short: tx('看', 'Ver', 'See', '看'),
            sub: tx('感知', 'Perceção', 'Sense', '感知'),
            badge: tx('1 看 · 感知', '1 Ver · Perceção', '1 See · Sense', '1 看 · 感知'),
            spokenPrefix: tx('第一步，看与感知：', 'Passo 1, ver e sentir: ', 'Step 1, see and sense: ', '第一步，看與感知：'),
            text: tDyn(lesson.loop_breakdown.see),
            icon: Eye,
            numBg: 'bg-[#2563EB] text-white',
            pillActive: 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] shadow-md ring-2 ring-[#2563EB]/25',
            panelCls: 'border-[#BFDBFE] bg-[#F5F9FF]',
            accent: 'text-[#1D4ED8]',
          },
          {
            id: 'think' as const,
            num: '2',
            short: tx('想', 'Pensar', 'Think', '想'),
            sub: tx('决策', 'Decisão', 'Decide', '決策'),
            badge: tx('2 想 · 决策', '2 Pensar · Decisão', '2 Think · Decide', '2 想 · 決策'),
            spokenPrefix: tx('第二步，想与决策：', 'Passo 2, pensar e decidir: ', 'Step 2, think and decide: ', '第二步，想與決策：'),
            text: tDyn(lesson.loop_breakdown.think),
            icon: Cpu,
            numBg: 'bg-[#7C3AED] text-white',
            pillActive: 'border-[#7C3AED] bg-[#F5F3FF] text-[#6D28D9] shadow-md ring-2 ring-[#7C3AED]/25',
            panelCls: 'border-[#DDD6FE] bg-[#FAF8FF]',
            accent: 'text-[#6D28D9]',
          },
          {
            id: 'act' as const,
            num: '3',
            short: tx('动', 'Agir', 'Act', '動'),
            sub: tx('执行', 'Ação', 'Execute', '執行'),
            badge: tx('3 动 · 执行', '3 Agir · Ação', '3 Act · Execute', '3 動 · 執行'),
            spokenPrefix: tx('第三步，动与执行：', 'Passo 3, agir e executar: ', 'Step 3, act and execute: ', '第三步，動與執行：'),
            text: tDyn(lesson.loop_breakdown.act),
            icon: Zap,
            numBg: 'bg-[#EA5B18] text-white',
            pillActive: 'border-[#EA5B18] bg-[#FFF7ED] text-[#C2410C] shadow-md ring-2 ring-[#EA5B18]/25',
            panelCls: 'border-[#FED7AA] bg-[#FFFBF5]',
            accent: 'text-[#C2410C]',
          },
          {
            id: 'feedback' as const,
            num: '4',
            short: tx('再看', 'Rever', 'Review', '再看'),
            sub: tx('反馈', 'Feedback', 'Feedback', '回饋'),
            badge: tx('4 再看 · 反馈', '4 Rever · Feedback', '4 Review · Feedback', '4 再看 · 回饋'),
            spokenPrefix: tx('第四步，再看与反馈：', 'Passo 4, rever e melhorar: ', 'Step 4, review and feedback: ', '第四步，再看與回饋：'),
            text: tDyn(lesson.loop_breakdown.feedback),
            icon: RotateCcw,
            numBg: 'bg-[#16A34A] text-white',
            pillActive: 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D] shadow-md ring-2 ring-[#16A34A]/25',
            panelCls: 'border-[#BBF7D0] bg-[#F4FBF6]',
            accent: 'text-[#15803D]',
          },
        ] as const)
      : [];

    const activeLoop = loopNodes.find((n) => n.id === selectedLoopNode) ?? loopNodes[0];
    const safeConceptIdx = lesson ? Math.min(selectedConceptIdx, Math.max(0, lesson.concepts.length - 1)) : 0;
    const activeConcept = lesson?.concepts[safeConceptIdx];

    const readQueue: Array<{ key: string; text: string; selectLoop?: 'see' | 'think' | 'act' | 'feedback' }> =
      activeCardStep === 'brief'
        ? [
            ...(lesson
              ? [
                  {
                    key: 'story-hook',
                    text: `${tDyn(lesson.story.title)}${tx('。', '. ', '. ', '。')}${tDyn(lesson.story.scene_hook)}`,
                  },
                ]
              : []),
            { key: 'goal', text: `${tx('今日目标：', 'Objetivo de hoje: ', "Today's goal: ", '今日目標：')}${goalText}` },
            { key: 'safety', text: `${tx('安全规则：', 'Regra de segurança: ', 'Safety rule: ', '安全規則：')}${safetyText}` },
          ]
        : lesson
          ? [
              ...loopNodes.map((n) => ({
                key: `loop-${n.id}`,
                text: `${n.spokenPrefix}${n.text}`,
                selectLoop: n.id,
              })),
              ...(activeConcept
                ? [
                    {
                      key: 'concept',
                      text: `${tDyn(activeConcept.title)}${tx('。', '. ', '. ', '。')}${tDyn(activeConcept.explain)}`,
                    },
                  ]
                : []),
              {
                key: 'predict',
                text: `${tx('实验前预测：', 'Previsão antes da prática: ', 'Pre-lab prediction: ', '實驗前預測：')}${tDyn(lesson.predict_prompt.question)}`,
              },
            ]
          : [];

    const cancelRead = () => {
      readTokenRef.current += 1;
      if (readPauseTimerRef.current !== null) {
        window.clearTimeout(readPauseTimerRef.current);
        readPauseTimerRef.current = null;
      }
      stopSpeaking();
      setReadingKey(null);
    };

    const readOne = (key: string, text: string) => {
      if (readingKey === key) {
        cancelRead();
        return;
      }
      if (readPauseTimerRef.current !== null) {
        window.clearTimeout(readPauseTimerRef.current);
        readPauseTimerRef.current = null;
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
        if (item.selectLoop) setSelectedLoopNode(item.selectLoop);
        setReadingKey(item.key);
        speakOffline(item.text, {
          onEnd: () => {
            if (readTokenRef.current !== token) return;
            if (idx + 1 >= readQueue.length) {
              setReadingKey(null);
              return;
            }
            // 自然气口停顿，避免卡片间无缝顶音显得机械
            readPauseTimerRef.current = window.setTimeout(() => {
              readPauseTimerRef.current = null;
              if (readTokenRef.current === token) playAt(idx + 1);
            }, 260);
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

        <div className="mx-auto flex w-full max-w-[1080px] flex-1 items-center justify-center p-4 sm:p-6">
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
                      {lesson ? tModule(lesson.module_id, lesson.module_name) : tx('今日任务', 'Tarefa de Hoje', "Today's Task", '今日任務')}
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
                    {sceneName} · {levelLabel} · {tx('点击图文可朗读', 'Clica para ouvir', 'Tap to read aloud', '點擊圖文可朗讀')}
                  </p>
                </div>
              </div>

              <div className="no-print flex shrink-0 items-center gap-2">
                {lesson && (
                  <div className="hidden sm:inline-flex">
                    <RubberSegment
                      aria-label={tx('导学步骤切换', 'Mudar passo do guia', 'Switch briefing step', '導學步驟切換')}
                      value={activeCardStep}
                      onChange={(v) => switchCardStep(v as 'brief' | 'principles')}
                      items={[
                        { value: 'brief', label: tx('1 看图懂任务', '1 Ver a Missão', '1 Picture Mission', '1 看圖懂任務') },
                        { value: 'principles', label: tx('2 看图学原理', '2 Ver Princípios', '2 Visual Principles', '2 看圖學原理') },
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
                  {readingKey ? tx('停止', 'Parar', 'Stop', '停止') : tx('朗读', 'Ouvir', 'Read', '朗讀')}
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
                    {tx('1 看图懂任务', '1 Missão', '1 Mission', '1 看圖懂任務')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchCardStep('principles')}
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      activeCardStep === 'principles' ? 'bg-[#0E3386] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                    }`}
                  >
                    {tx('2 看图学原理', '2 Princípios', '2 Principles', '2 看圖學原理')}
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
                  {tx('直接实训 →', 'Ir para o Lab →', 'Go to Lab →', '直接實訓 →')}
                </button>
              </div>
            )}

            {/* 步骤 1：看图懂任务（图为主、少字多图、一眼懂） */}
            {activeCardStep === 'brief' && (
              <>
                <div className="grid items-stretch gap-5 px-6 py-5 sm:px-8 md:grid-cols-12">
                  {/* 左 6 列：绘本 3D 大插画 + 现实同款小图卡 */}
                  <div className="flex flex-col gap-3.5 md:col-span-6">
                    <div className="overflow-hidden rounded-2xl border border-[#DCE6F7] bg-[#F1F5FA] shadow-[0_10px_28px_-16px_rgba(14,51,134,0.28)]">
                      <CourseHeroVisual
                        sceneId={ctx.task.scene.scene_id}
                        modelId={ctx.task.robot.model_id}
                        anchors={ctx.task.scene.anchors}
                        goalAnchors={ctx.task.goal.anchors}
                        aspectClass="aspect-[16/10]"
                        defaultMode="art"
                        showModeToggle={true}
                        priority={true}
                        badgeText={`${sceneName} · ${robotShortName}`}
                      />
                    </div>
                    {lesson && (
                      <div className="flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                        <div className="aspect-[16/9] w-28 shrink-0 overflow-hidden rounded-xl border border-[#DCE6F7] bg-white sm:w-32">
                          <img
                            src={getConceptArt({
                              modelId: ctx.task.robot.model_id,
                              goalType: ctx.task.goal.type,
                              moduleId: lesson.module_id,
                              sceneId: ctx.task.scene.scene_id,
                            })}
                            alt={tx('现实同款小图卡', 'Robôs no Mundo Real', 'Real-World Robots', '現實同款小圖卡')}
                            width={896}
                            height={504}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#0E3386]">
                            <Compass className="h-3.5 w-3.5 shrink-0" />
                            {tx('现实同款小图卡', 'No Mundo Real', 'Real-World Twins', '現實同款小圖卡')}
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {lesson.real_world.cases.map((c, i) => (
                              <span
                                key={i}
                                className="rounded-lg bg-white px-2.5 py-0.5 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#E2E8F0]"
                              >
                                {tDyn(c)}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 右 6 列：向导吉祥物故事卡 + 今日目标3步图示 + 安全萌宠条 */}
                  <div className="flex flex-col justify-between gap-3.5 md:col-span-6">
                    {lesson && (
                      <button
                        type="button"
                        onClick={() =>
                          readOne(
                            'story-hook',
                            `${tDyn(lesson.story.title)}${tx('。', '. ', '. ', '。')}${tDyn(lesson.story.scene_hook)}`,
                          )
                        }
                        className={`group rounded-2xl border p-4 text-left transition duration-150 cursor-pointer ${
                          readingKey === 'story-hook'
                            ? 'border-[#0E3386]/50 bg-[#EEF3FD] shadow-xs ring-2 ring-[#0E3386]/20'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] hover:-translate-y-0.5 hover:border-[#C5D6F5] hover:bg-[#F2F6FC] hover:shadow-xs'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#DCE6F7] bg-[#EAEFFA]/75 p-1">
                            <img
                              src={ipGuideImg}
                              alt={tx('任务小向导', 'Guia da Missão', 'Mission Guide', '任務小嚮導')}
                              width={369}
                              height={420}
                              decoding="async"
                              className="h-full w-full select-none object-contain drop-shadow-2xs"
                              draggable={false}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#0E3386]">
                                <BookOpen className="h-3.5 w-3.5" />
                                {tx('任务小故事', 'História da Missão', 'Mission Story', '任務小故事')}
                              </span>
                              <span
                                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                                  readingKey === 'story-hook'
                                    ? 'bg-[#0E3386] text-white'
                                    : 'bg-white text-[#64748B] ring-1 ring-[#E2E8F0] group-hover:text-[#0E3386]'
                                }`}
                              >
                                <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'story-hook' ? 'animate-pulse' : ''}`} />
                              </span>
                            </div>
                            <h2 className="mt-0.5 text-[18px] font-black leading-snug text-[#0F172A]">
                              {tDyn(lesson.story.title)}
                            </h2>
                          </div>
                        </div>
                        <p className="mt-2.5 text-[14px] leading-relaxed font-medium text-[#334155]">
                          {tDyn(lesson.story.scene_hook)}
                        </p>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        readOne('goal', `${tx('今日目标：', 'Objetivo de hoje: ', "Today's goal: ", '今日目標：')}${goalText}`)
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
                          {tx('今日闯关目标', 'Objetivo de Hoje', "Today's Goal", '今日闖關目標')}
                        </span>
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                            readingKey === 'goal'
                              ? 'bg-[#0E3386] text-white'
                              : 'bg-white text-[#64748B] ring-1 ring-[#DCE6F7] group-hover:text-[#0E3386]'
                          }`}
                        >
                          <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'goal' ? 'animate-pulse' : ''}`} />
                        </span>
                      </div>
                      <p className="mt-1.5 text-[18px] font-black leading-snug text-[#0F172A]">{goalText}</p>
                      {/* 3 步闯关图示条 */}
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {steps.map((st, idx) => {
                          const StepIcon = stepIcons[idx % stepIcons.length];
                          const accentCls = stepAccents[idx % stepAccents.length];
                          return (
                            <React.Fragment key={idx}>
                              <span className="inline-flex items-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-[12px] font-extrabold text-[#0F172A] shadow-2xs ring-1 ring-[#DCE6F7]">
                                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-black ${accentCls}`}>
                                  {idx + 1}
                                </span>
                                <StepIcon className="h-3.5 w-3.5 text-[#0E3386]" />
                                <span>{st}</span>
                              </span>
                              {idx < steps.length - 1 && (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </button>

                    <SafetyMascotBanner
                      safetyText={ctx.task.meta.safety}
                      isReading={readingKey === 'safety'}
                      onSpeak={() =>
                        readOne('safety', `${tx('安全规则：', 'Regra de segurança: ', 'Safety rule: ', '安全規則：')}${safetyText}`)
                      }
                      className="mt-4"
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
                    {tx('直接进入实训', 'Ir direto para a prática', 'Jump to Lab', '直接進入實訓')}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  {lesson ? (
                    <button
                      type="button"
                      onClick={() => switchCardStep('principles')}
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#0E3386] px-6 py-2.5 text-[15px] font-extrabold text-white shadow-sm transition hover:bg-[#0B286B] active:scale-[0.98] cursor-pointer"
                    >
                      {tx('下一步：看图学原理', 'Seguinte: Ver Princípios', 'Next: Visual Principles', '下一步：看圖學原理')}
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
                      <span className="yq-start-btn__text">{tx('开始实训', 'Iniciar Prática', 'Start Lab', '開始實訓')}</span>
                    </button>
                  )}
                </div>
              </>
            )}

            {/* 步骤 2：看图学原理（4 格绘本故事板 + 图解小原理 + 萌宠先猜一猜） */}
            {activeCardStep === 'principles' && lesson && activeLoop && (
              <>
                <div className="space-y-4 px-6 py-5 sm:px-8">
                  {/* 上半区：4 格绘本故事板（看 → 想 → 动 → 再看） */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-black text-[#0E3386]">
                        {tx(
                          '机器人四步小故事：看 → 想 → 动 → 再看',
                          'História em 4 Passos: Ver → Pensar → Agir → Rever',
                          '4-Step Robot Story: See → Think → Act → Review',
                          '機器人四步小故事：看 → 想 → 動 → 再看',
                        )}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#64748B] ring-1 ring-[#E2E8F0]">
                        {tx('点选图片看详解', 'Toca numa imagem', 'Tap a picture', '點選圖片看詳解')}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {loopNodes.map((node) => {
                        const NIcon = node.icon;
                        const isSel = selectedLoopNode === node.id;
                        return (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() => {
                              playTapSound();
                              setSelectedLoopNode(node.id);
                            }}
                            className={`group overflow-hidden rounded-2xl border-2 text-left transition duration-150 cursor-pointer ${
                              isSel
                                ? `${node.pillActive} -translate-y-0.5`
                                : 'border-[#E2E8F0] bg-white text-[#475569] hover:-translate-y-0.5 hover:border-[#CBD5E1] hover:shadow-xs'
                            }`}
                          >
                            <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#EEF2F6]">
                              <img
                                src={LOOP_STEP_ART[node.id]}
                                alt={node.badge}
                                width={896}
                                height={504}
                                loading="lazy"
                                decoding="async"
                                className={`h-full w-full object-cover transition duration-300 ${
                                  isSel ? 'scale-[1.03]' : 'group-hover:scale-[1.04]'
                                }`}
                              />
                              <span
                                className={`absolute top-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-black shadow-xs ${node.numBg}`}
                              >
                                {node.num}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1.5 px-2.5 py-2">
                              <span className="inline-flex items-center gap-1 text-[13px] font-black">
                                <NIcon className="h-3.5 w-3.5 shrink-0" />
                                {node.num} {node.short}
                              </span>
                              <span className="truncate text-[10.5px] font-bold opacity-75">{node.sub}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* 选中步骤一句话图解 + 大朗读键 */}
                    <button
                      type="button"
                      onClick={() => readOne(`loop-${activeLoop.id}`, `${activeLoop.spokenPrefix}${activeLoop.text}`)}
                      className={`mt-3 flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition cursor-pointer ${activeLoop.panelCls}`}
                    >
                      <div className="min-w-0">
                        <div className={`text-xs font-black ${activeLoop.accent}`}>{activeLoop.badge}</div>
                        <p className="mt-0.5 text-[14.5px] leading-snug font-bold text-[#0F172A]">
                          {activeLoop.text}
                        </p>
                      </div>
                      <span
                        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
                          readingKey === `loop-${activeLoop.id}`
                            ? 'bg-[#0E3386] text-white'
                            : 'bg-white text-[#0E3386] shadow-2xs ring-1 ring-black/5'
                        }`}
                      >
                        <Volume2 className={`h-4 w-4 ${readingKey === `loop-${activeLoop.id}` ? 'animate-pulse' : ''}`} />
                      </span>
                    </button>
                  </div>

                  {/* 下半区：左图解小原理 + 右萌宠动手前先猜一猜 */}
                  <div className="grid gap-4 lg:grid-cols-12">
                    {/* 左 6 列：图解小原理（去除了密集课标术语，更适合小学生一眼看懂） */}
                    {activeConcept && (
                      <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 lg:col-span-6">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#9A3412]">
                              <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                              {tx('图解小原理', 'Princípio Ilustrado', 'Visual Principle', '圖解小原理')}
                            </span>
                            {lesson.concepts.length > 1 && (
                              <div className="flex flex-wrap gap-1">
                                {lesson.concepts.map((_c, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => {
                                      playTapSound();
                                      setSelectedConceptIdx(idx);
                                    }}
                                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold transition cursor-pointer ${
                                      safeConceptIdx === idx
                                        ? 'bg-[#0E3386] text-white shadow-2xs'
                                        : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                                    }`}
                                  >
                                    {tx(`要点 ${idx + 1}`, `Ponto ${idx + 1}`, `Tip ${idx + 1}`, `要點 ${idx + 1}`)}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="mt-3 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                            <div className="aspect-[16/9] w-full">
                              <img
                                key={`${ctx.task.unit_id}-${safeConceptIdx}`}
                                src={getConceptArt({
                                  modelId: ctx.task.robot.model_id,
                                  goalType: ctx.task.goal.type,
                                  moduleId: lesson.module_id,
                                  conceptTitle: activeConcept.title,
                                  conceptIndex: safeConceptIdx,
                                  sceneId: ctx.task.scene.scene_id,
                                })}
                                alt={tDyn(activeConcept.title)}
                                width={896}
                                height={504}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              readOne(
                                'concept',
                                `${tDyn(activeConcept.title)}${tx('。', '. ', '. ', '。')}${tDyn(activeConcept.explain)}`,
                              )
                            }
                            className="group mt-3 w-full text-left cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-[16.5px] font-black leading-snug text-[#0F172A]">
                                {tDyn(activeConcept.title)}
                              </h3>
                              <span
                                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
                                  readingKey === 'concept'
                                    ? 'bg-[#0E3386] text-white'
                                    : 'bg-[#F8FAFC] text-[#64748B] ring-1 ring-[#E2E8F0] group-hover:text-[#0E3386]'
                                }`}
                              >
                                <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'concept' ? 'animate-pulse' : ''}`} />
                              </span>
                            </div>
                            <p className="mt-1 text-[13.5px] leading-relaxed font-medium text-[#334155]">
                              {tDyn(activeConcept.explain)}
                            </p>
                          </button>
                        </div>

                        {activeConcept.analogy && (
                          <div className="mt-3 rounded-xl border border-[#FDBA74]/55 bg-[#FFF7ED] px-3.5 py-2 text-xs font-bold text-[#9A3412]">
                            {tx('生活小比喻：', 'Exemplo do dia a dia: ', 'Everyday Example: ', '生活小比喻：')}
                            {tDyn(activeConcept.analogy)}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 右 6 列：萌宠动手前先猜一猜 */}
                    <div
                      className={`flex flex-col justify-between rounded-2xl border border-[#DCE6F7] bg-[#F7FAFF] p-4 ${
                        activeConcept ? 'lg:col-span-6' : 'lg:col-span-12'
                      }`}
                    >
                      <div>
                        <div className="flex items-start gap-3">
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#DCE6F7] bg-white p-1 shadow-2xs sm:h-20 sm:w-20">
                            <img
                              src={
                                predictChoice === null
                                  ? ipConfusedImg
                                  : predictChoice === lesson.predict_prompt.answer_index
                                    ? ipCheerImg
                                    : ipEncourageImg
                              }
                              alt={tx('猜一猜小伙伴', 'Mascote de Previsão', 'Prediction Mascot', '猜一猜小夥伴')}
                              width={368}
                              height={420}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full select-none object-contain"
                              draggable={false}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#EA5B18] px-2.5 py-0.5 text-[11px] font-black text-white">
                                <Sparkles className="h-3 w-3" />
                                {tx('动手前先猜一猜', 'Adivinha Antes de Testar', 'Guess Before You Try', '動手前先猜一猜')}
                              </span>
                              <button
                                type="button"
                                onClick={() => readOne('predict', tDyn(lesson.predict_prompt.question))}
                                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition cursor-pointer ${
                                  readingKey === 'predict'
                                    ? 'bg-[#0E3386] text-white'
                                    : 'bg-white text-[#64748B] ring-1 ring-[#DCE6F7] hover:text-[#0E3386]'
                                }`}
                                aria-label={tx('朗读预测题', 'Ler pergunta de previsão', 'Read prediction question', '朗讀預測題')}
                              >
                                <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'predict' ? 'animate-pulse' : ''}`} />
                              </button>
                            </div>
                            <p className="mt-1.5 text-[15.5px] font-black leading-snug text-[#0F172A]">
                              {tDyn(lesson.predict_prompt.question)}
                            </p>
                          </div>
                        </div>

                        <div className="mt-3.5 grid gap-2.5">
                          {lesson.predict_prompt.options.map((opt, idx) => {
                            const chosen = predictChoice === idx;
                            const isCorrect = idx === lesson.predict_prompt.answer_index;
                            let style =
                              'border-[#DCE6F7] bg-white text-[#1E293B] hover:-translate-y-0.5 hover:border-[#0E3386] hover:shadow-xs';
                            if (predictChoice !== null) {
                              if (chosen && isCorrect) style = 'border-[#16A34A] bg-[#ECFDF3] text-[#15803D] shadow-xs';
                              else if (chosen && !isCorrect) style = 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412]';
                              else if (isCorrect) style = 'border-[#16A34A]/55 bg-[#F0FDF4] text-[#15803D]';
                            }
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => {
                                  if (idx === lesson.predict_prompt.answer_index) {
                                    playSuccessChord();
                                  } else {
                                    playGentleRetrySound();
                                  }
                                  setPredictChoice(idx);
                                }}
                                className={`flex items-center gap-3 rounded-xl border-2 px-3.5 py-2.5 text-left text-[13.5px] font-bold transition duration-150 cursor-pointer ${style}`}
                              >
                                <span
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-black ${
                                    predictChoice !== null && chosen && isCorrect
                                      ? 'bg-[#16A34A] text-white'
                                      : predictChoice !== null && chosen && !isCorrect
                                        ? 'bg-[#EA5B18] text-white'
                                        : 'bg-[#EAEFFA] text-[#0E3386]'
                                  }`}
                                >
                                  {String.fromCharCode(65 + idx)}
                                </span>
                                <span className="min-w-0 flex-1 leading-snug">{tDyn(opt)}</span>
                                {predictChoice !== null && isCorrect && (
                                  <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-[#16A34A]" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {predictChoice !== null ? (
                        <div
                          className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs font-bold leading-relaxed ${
                            predictChoice === lesson.predict_prompt.answer_index
                              ? 'border-[#86EFAC] bg-[#ECFDF3] text-[#15803D]'
                              : 'border-[#FDBA74] bg-[#FFF3EC] text-[#9A3412]'
                          }`}
                        >
                          {predictChoice === lesson.predict_prompt.answer_index
                            ? tx('太棒啦，猜对啦！', 'Muito bem, acertaste! ', 'Awesome, spot on! ', '太棒啦，猜對啦！')
                            : tx('再想想看，小提示：', 'Quase lá! Dica: ', 'Nice try! Hint: ', '再想想看，小提示：')}
                          {tDyn(lesson.predict_prompt.hint)}
                        </div>
                      ) : (
                        <div className="mt-3 rounded-xl bg-white/80 px-3.5 py-2 text-center text-[11.5px] font-bold text-[#64748B] ring-1 ring-[#DCE6F7]">
                          {tx(
                            '点选 A / B / C 猜猜看，等会儿去 3D 实验室验证！',
                            'Escolhe A / B / C e testa já no Laboratório 3D!',
                            'Pick A, B, or C, then test it in the 3D Lab!',
                            '點選 A / B / C 猜猜看，等會兒去 3D 實驗室驗證！',
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 页脚：返回看图懂任务 + 进入 3D 实训 */}
                <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5 sm:px-8">
                  <button
                    type="button"
                    onClick={() => switchCardStep('brief')}
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-bold text-[#334155] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    {tx('返回看图懂任务', 'Voltar à Missão', 'Back to Mission', '返回看圖懂任務')}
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
