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
import { CONCEPT_ART, CourseHeroVisual, getConceptArt, LOOP_STEP_ART } from '../../components/CourseVisuals';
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
        const { tx, tUnit, tScene, tRobot, tModule, tDyn } = useI18n();
        const lesson = ctx.task.meta.lesson;
        const unitTitle = tUnit(ctx.task.unit_id, ctx.task.title);
        const sceneName = tScene(ctx.task.scene.scene_id, ctx.scene.name);
        const robotShortName = tRobot(ctx.task.robot.model_id).shortName;
        const steps = ctx.task.meta.steps
          ? ctx.task.meta.steps.map((s) => tDyn(s))
          : [
              tx('拼积木', 'Montar blocos', 'Snap blocks', '拼積木'),
              tx('点运行', 'Executar', 'Press Run', '點運行'),
              tx('看结果，再改一改', 'Ver resultado e ajustar', 'Check result & tune', '看結果，再改一改'),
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
                    <div className="overflow-hidden rounded-2xl border border-[#DCE6F7] bg-[#F1F5FA] shadow-2xs">
                      <CourseHeroVisual
                        sceneId={ctx.task.scene.scene_id}
                        modelId={ctx.task.robot.model_id}
                        anchors={ctx.task.scene.anchors}
                        goalAnchors={ctx.task.goal.anchors}
                        aspectClass="aspect-[16/9]"
                        showModeToggle={true}
                        defaultMode="art"
                        badgeText={`${sceneName} · ${robotShortName}`}
                      />
                    </div>
                    <div className="rounded-2xl border border-[#DCE6F7] bg-[#F5F8FF] p-4">
                      <div className="text-xs font-extrabold text-[#0E3386]">
                        {tx('今日实训目标', 'Objetivo de Hoje', "Today's Goal", '今日實訓目標')}
                      </div>
                      <p className="mt-1 text-base font-black text-[#0F172A]">{goalText}</p>
                    </div>
                    <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] px-4 py-3 text-xs">
                      <span className="font-extrabold text-[#9A3412]">
                        {tx('安全红线：', 'Regra de segurança: ', 'Safety Rule: ', '安全紅線：')}
                      </span>
                      <span className="font-semibold text-[#334155]">{tDyn(ctx.task.meta.safety)}</span>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-extrabold text-[#475569]">
                        {tx('实训步骤', 'Passos da Prática', 'Lab Steps', '實訓步驟')}
                      </div>
                      {steps.map((st, idx) => (
                        <div key={idx} className="flex items-center gap-2.5 rounded-xl bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-bold text-[#0F172A] ring-1 ring-[#EEF2F6]">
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
                        {tx('看 · 想 · 动 · 再看 绘本四步', 'Ciclo Ilustrado: Ver · Pensar · Agir · Rever', 'Visual 4-Step Loop: See · Think · Act · Review', '看 · 想 · 動 · 再看 繪本四步')}
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {(
                          [
                            { id: 'see', num: '1', label: tx('看 · 感知', 'Ver · Perceção', 'See · Sense', '看 · 感知'), text: tDyn(lesson.loop_breakdown.see), cls: 'border-[#BFDBFE] bg-[#F5F9FF]', badgeCls: 'bg-[#2563EB] text-white', titleCls: 'text-[#1D4ED8]' },
                            { id: 'think', num: '2', label: tx('想 · 决策', 'Pensar · Decisão', 'Think · Decide', '想 · 決策'), text: tDyn(lesson.loop_breakdown.think), cls: 'border-[#DDD6FE] bg-[#FAF8FF]', badgeCls: 'bg-[#7C3AED] text-white', titleCls: 'text-[#6D28D9]' },
                            { id: 'act', num: '3', label: tx('动 · 执行', 'Agir · Ação', 'Act · Execute', '動 · 執行'), text: tDyn(lesson.loop_breakdown.act), cls: 'border-[#FED7AA] bg-[#FFFBF5]', badgeCls: 'bg-[#EA5B18] text-white', titleCls: 'text-[#C2410C]' },
                            { id: 'feedback', num: '4', label: tx('再看 · 反馈', 'Rever · Feedback', 'Review · Feedback', '再看 · 回饋'), text: tDyn(lesson.loop_breakdown.feedback), cls: 'border-[#BBF7D0] bg-[#F4FBF6]', badgeCls: 'bg-[#16A34A] text-white', titleCls: 'text-[#15803D]' },
                          ] as const
                        ).map((item) => (
                          <div key={item.id} className={`overflow-hidden rounded-xl border ${item.cls}`}>
                            <div className="relative aspect-[16/9] w-full overflow-hidden bg-white">
                              <img
                                src={LOOP_STEP_ART[item.id]}
                                alt={item.label}
                                width={896}
                                height={504}
                                loading="lazy"
                                fetchPriority="low"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                              <span className={`absolute top-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-black shadow-2xs ${item.badgeCls}`}>
                                {item.num}
                              </span>
                            </div>
                            <div className="p-2.5">
                              <div className={`text-[11px] font-black ${item.titleCls}`}>{item.label}</div>
                              <div className="mt-0.5 text-[11.5px] leading-snug font-semibold text-[#1E293B]">{item.text}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-3">
                      <div className="text-xs font-extrabold text-[#475569]">
                        {tx('图解小原理卡片', 'Cartões Ilustrados de Princípios', 'Visual Concept Cards', '圖解小原理卡片')}
                      </div>
                      {lesson.concepts.map((c, idx) => (
                        <div key={idx} className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs">
                          <div className="aspect-[16/9] w-full overflow-hidden bg-[#F8FAFC]">
                            <img
                              src={getConceptArt({
                                modelId: ctx.task.robot.model_id,
                                goalType: ctx.task.goal.type,
                                moduleId: lesson.module_id,
                                conceptTitle: c.title,
                                conceptIndex: idx,
                                sceneId: ctx.task.scene.scene_id,
                              })}
                              alt={tDyn(c.title)}
                              width={896}
                              height={504}
                              loading="lazy"
                              fetchPriority="low"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          </div>
                          <div className="p-3.5">
                            <div className="text-sm font-black text-[#0F172A]">{tDyn(c.title)}</div>
                            <p className="mt-1 text-xs leading-relaxed text-[#334155]">{tDyn(c.explain)}</p>
                            {c.analogy && (
                              <p className="mt-2 rounded-lg bg-[#FFF7ED] px-2.5 py-1.5 text-[11px] font-bold text-[#9A3412]">
                                {tx('生活小比喻：', 'Exemplo: ', 'Example: ', '生活小比喻：')}{tDyn(c.analogy)}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {guideTab === 'context' && lesson && (
                  <>
                    <div className="relative overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC]">
                      <div className="aspect-[16/9] w-full">
                        <img
                          src={CONCEPT_ART.ethicsFriendly}
                          alt={tx('友好协作与安全边界', 'Colaboração Amigável e Segurança', 'Friendly Collaboration & Safety', '友好協作與安全邊界')}
                          width={896}
                          height={504}
                          loading="lazy"
                          fetchPriority="low"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/60 via-slate-950/15 to-transparent px-3.5 pt-6 pb-2.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/92 px-2.5 py-0.5 text-[11px] font-extrabold text-[#0E3386] shadow-2xs">
                          <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" />
                          {tx('友好小助手 · 安全放第一', 'Robô Amigável · Segurança Primeiro', 'Friendly Helper · Safety First', '友好小助手 · 安全放第一')}
                        </span>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={ipGuideImg}
                          alt={tx('小向导', 'Guia', 'Guide', '小嚮導')}
                          width={369}
                          height={420}
                          loading="lazy"
                          fetchPriority="low"
                          decoding="async"
                          className="h-10 w-10 shrink-0 rounded-xl border border-[#DCE6F7] bg-white object-contain p-0.5"
                          draggable={false}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-extrabold text-[#0E3386]">
                            {tx('本课情境故事', 'História da Aula', 'Lesson Story', '本課情境故事')}
                          </div>
                          <div className="truncate text-sm font-black text-[#0F172A]">{tDyn(lesson.story.title)}</div>
                        </div>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed font-medium text-[#334155]">
                        {tDyn(lesson.story.scene_hook)}
                      </p>
                      <p className="mt-2 rounded-lg bg-[#FFF3EC] px-3 py-2 text-xs font-extrabold text-[#9A3412]">
                        {tx('想一想：', 'Reflexão: ', 'Think: ', '想一想：')}{tDyn(lesson.story.question)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 text-xs">
                      <div className="font-extrabold text-[#0F172A]">
                        {tx('现实生活中的同款机器人', 'Robôs Semelhantes no Mundo Real', 'Similar Robots in the Real World', '現實生活中的同款機器人')}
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
                        {tx('伦理与安全边界', 'Ética e Limites de Segurança', 'Ethics & Safety Boundaries', '倫理與安全邊界')}
                      </div>
                      <p className="mt-1.5 leading-relaxed font-semibold text-[#334155]">
                        {tDyn(lesson.real_world.safety_ethics)}
                      </p>
                      <p className="mt-2 text-[#64748B]">
                        {tx('反思：', 'Reflexão: ', 'Reflection: ', '反思：')}{tDyn(lesson.reflection)}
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
