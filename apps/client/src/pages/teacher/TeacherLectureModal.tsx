import React from 'react';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  getRobotSpec,
  LEVEL_LABELS,
  maxOpenParamsForLevel,
  tBillingMode,
  tGrade,
  tLicenseType,
  tOutcome,
  tWorkStatus,
  type BlockCategory,
  type BlockType,
  type DifficultyLevel,
  type HelpRecord,
  type LessonContent,
  type LessonPlanUnitConfig,
  type MeterBillingMode,
  type RubricGrade,
  type RunRecord,
  type SeatDashboardItem,
  type TaskDescription,
} from '@yq-edu/shared';
import { LightweightKinematicBackend, type SceneDefinition } from '@yq-edu/sim-engine';
import type { CURRICULUM_FRAMEWORK, TrainedReplayData } from '@yq-edu/curriculum';
import {
  Users,
  Library,
  ClipboardList,
  MonitorPlay,
  FileText,
  Compass,
  Settings,
  Upload,
  Download,
  Printer,
  Plus,
  Copy,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Maximize2,
  X,
  CheckCircle2,
  Lock,
  Unlock,
  ShieldAlert,
  MonitorOff,
  Keyboard,
  Power,
  BellRing,
  BookOpen,
  Puzzle,
  Info,
  Presentation,
  Undo2,
  UserPlus,
  Archive,
  Hand,
  AlertTriangle,
  Sparkles,
  LogOut,
  Eye,
  Clock,
  Search,
  RefreshCw,
  MoreHorizontal,
  Lightbulb,
  Cpu,
  Zap,
  Award,
  ChevronLeft,
  ChevronRight,
  Layers,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import { AppTopBar, StatusPill } from '../../components/AppChrome';
import { AuthLoginPage } from '../../components/AuthLoginPage';
import { ConfirmDialog, ToastBanner, type ConfirmDialogProps } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import {
  CONCEPT_ART,
  CourseHeroVisual,
  getConceptArt,
  getCourseCoverArt,
  LOOP_STEP_ART,
} from '../../components/CourseVisuals';
import { STUDENT_MASCOTS } from '../student/student-helpers';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { StudentPreviewInput } from '../student/StudentFlow';

import {
  ApiError,
  apiRequest,
  getAuthToken,
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';
import { useI18n } from '../../i18n';


export const TeacherLectureModal: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const { locale, tx, tUnit, tScene, tRobot, tModule, tDyn } = useI18n();
  const {
    lectureModal,
    setLectureModal,
  } = ctx;
  const formatMinutes = (raw: string) => {
    if (locale === 'zh-CN') return raw;
    if (locale === 'zh-TW') return tDyn(raw);
    return raw.replace(/\s*分钟/g, ' min');
  };
  return (
    <>
      {lectureModal && lectureModal.unit.lesson && (() => {
        const { unit, slideIndex, revealedPredict, revealedQuiz, spotlightLoop = null, classPickedPredict = null } = lectureModal;
        const lesson = unit.lesson;
        if (!lesson) return null;
        const slideTitles = [
          tx('① 情境导入', '① Contexto', '① Scenario', '① 情境匯入'),
          tx('② 看·想·动原理', '② Ver·Pensar·Agir', '② See·Think·Act', '② 看·想·動原理'),
          tx('③ 任务与先预测', '③ Tarefa e Previsão', '③ Task & Predict', '③ 任務與先預測'),
          tx('④ 复盘与安全思辨', '④ Revisão e Ética', '④ Review & Ethics', '④ 覆盤與安全思辨'),
        ];
        const toggleFullscreen = () => {
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else {
            void document.documentElement.requestFullscreen?.().catch(() => {});
          }
        };
        return (
          <div className="yq-fade-in fixed inset-0 z-50 flex flex-col bg-[#0B1220] text-slate-100">
            {/* 顶部控制条 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0F172A] px-6 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="rounded-lg bg-[#EA5B18] px-2.5 py-1 text-xs font-black text-white">
                  {tx('授课课件', 'Diapositivos', 'Lecture Deck', '授課課件')}
                </span>
                <h2 className="truncate text-lg font-black text-white">
                  {tUnit(unit.unit_id, unit.title)}
                </h2>
                <span className="hidden rounded-md bg-white/10 px-2.5 py-0.5 text-xs font-bold text-blue-200 md:inline">
                  {unit.module_id ? tModule(unit.module_id, lesson.module_name) : tDyn(lesson.module_name)} · {tDyn(lesson.tier_label)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {slideTitles.map((st, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setLectureModal((cur) => (cur ? { ...cur, slideIndex: idx } : null))}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                      slideIndex === idx
                        ? 'bg-white text-[#0F172A]'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {st}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title={tx('切换全屏投影', 'Alternar ecrã inteiro', 'Toggle fullscreen projection', '切換全螢幕投影')}
                  className="ml-1 inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-bold text-slate-200 hover:bg-white/20 cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{tx('全屏', 'Ecrã Inteiro', 'Fullscreen', '全螢幕')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                    setLectureModal(null);
                  }}
                  className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                  aria-label={tx('关闭授课课件', 'Fechar apresentação', 'Close lecture slides', '關閉授課課件')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* 幻灯片主体 */}
            <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-10">
              <div className="mx-auto flex min-h-full max-w-6xl flex-col justify-center">
                {/* 第 1 页：情境导入 */}
                {slideIndex === 0 && (
                  <div className="grid items-center gap-8 lg:grid-cols-12">
                    <div className="space-y-4 lg:col-span-6">
                      <div className="overflow-hidden rounded-3xl border border-white/15 bg-[#0F172A] shadow-2xl">
                        <CourseHeroVisual
                          sceneId={unit.scene_id}
                          modelId={unit.model_id}
                          anchors={unit.anchors}
                          dark={true}
                          showModeToggle={true}
                          defaultMode="art"
                          aspectClass="aspect-[16/9]"
                          priority={true}
                          badgeText={`${tScene(unit.scene_id, unit.scene_name)} · ${tRobot(unit.model_id).shortName}`}
                        />
                      </div>
                      <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                        <div className="text-xs font-extrabold text-blue-300">
                          {tx('现实生活中的同款机器人', 'Robôs Semelhantes no Mundo Real', 'Real-World Counterparts', '現實生活中的同款機器人')}
                        </div>
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {lesson.real_world.cases.map((c, i) => (
                            <span key={i} className="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold text-white">
                              {tDyn(c)}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-6 lg:col-span-6">
                      <div className="inline-flex items-center gap-2 rounded-full bg-blue-500/20 px-4 py-1 text-sm font-bold text-blue-200">
                        {tx('核心主线：', 'Tema Central: ', 'Core Theme: ', '核心主線：')}
                        {tDyn(lesson.theme_line)}
                      </div>
                      <h3 className="text-3xl font-black leading-tight text-white sm:text-4xl">
                        {tDyn(lesson.story.title)}
                      </h3>
                      <p className="text-lg leading-relaxed text-slate-200 sm:text-xl">
                        {tDyn(lesson.story.scene_hook)}
                      </p>
                      <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#EA5B18]/15 p-5">
                        <div className="text-xs font-extrabold text-amber-300">
                          {tx('课堂导入提问', 'Pergunta de Abertura', 'Opening Discussion Question', '課堂匯入提問')}
                        </div>
                        <p className="mt-1.5 text-xl font-black text-white sm:text-2xl">
                          {tDyn(lesson.story.question)}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* 第 2 页：看·想·动原理课（点击任意阶段可聚光高亮分步讲解） */}
                {slideIndex === 1 && (
                  <div className="space-y-5">
                    <div>
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-blue-300">
                          {tx(
                            '本课机器人的「看 · 想 · 动 · 反馈」闭环',
                            'Ciclo "Ver · Pensar · Agir · Feedback" desta Aula',
                            'This Lesson’s "See · Think · Act · Feedback" Loop',
                            '本課機器人的「看 · 想 · 動 · 回饋」閉環',
                          )}
                        </span>
                        <span className="text-xs font-semibold text-slate-400">
                          {spotlightLoop !== null
                            ? tx('再次点击恢复全部高亮', 'Clica novamente para mostrar todos', 'Click again to highlight all', '再次點擊恢復全部高亮')
                            : tx('点击任意阶段聚光分步讲解', 'Clica numa etapa para destacar passo a passo', 'Click any stage to spotlight step by step', '點擊任意階段聚光分步講解')}
                        </span>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {(
                          [
                            { id: 'see', label: tx('看 · 感知', 'Ver · Perceção', 'See · Sense', '看 · 感知'), text: tDyn(lesson.loop_breakdown.see), icon: Eye, ring: 'border-sky-400/50 bg-sky-500/15 text-sky-200' },
                            { id: 'think', label: tx('想 · 决策', 'Pensar · Decisão', 'Think · Decide', '想 · 決策'), text: tDyn(lesson.loop_breakdown.think), icon: Cpu, ring: 'border-violet-400/50 bg-violet-500/15 text-violet-200' },
                            { id: 'act', label: tx('动 · 执行', 'Agir · Ação', 'Act · Execute', '動 · 執行'), text: tDyn(lesson.loop_breakdown.act), icon: Zap, ring: 'border-orange-400/50 bg-orange-500/15 text-orange-200' },
                            { id: 'feedback', label: tx('再看 · 反馈', 'Rever · Feedback', 'Review · Feedback', '再看 · 回饋'), text: tDyn(lesson.loop_breakdown.feedback), icon: RotateCcw, ring: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' },
                          ] as const
                        ).map((node, idx) => {
                          const NIcon = node.icon;
                          const dimmed = spotlightLoop !== null && spotlightLoop !== idx;
                          const focused = spotlightLoop === idx;
                          return (
                            <button
                              key={node.id}
                              type="button"
                              onClick={() =>
                                setLectureModal((cur) =>
                                  cur ? { ...cur, spotlightLoop: cur.spotlightLoop === idx ? null : idx } : null,
                                )
                              }
                              className={`overflow-hidden rounded-2xl border p-3.5 text-left transition cursor-pointer ${node.ring} ${
                                dimmed ? 'opacity-35 scale-[0.98]' : focused ? 'ring-2 ring-white scale-[1.02]' : 'hover:scale-[1.01]'
                              }`}
                            >
                              <div className="mb-3 aspect-[16/9] w-full overflow-hidden rounded-xl border border-white/15 bg-black/20">
                                <img
                                  src={LOOP_STEP_ART[node.id]}
                                  alt={node.label}
                                  width={896}
                                  height={504}
                                  loading="lazy"
                                  decoding="async"
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2 text-sm font-black">
                                <span className="flex items-center gap-2">
                                  <NIcon className="h-4 w-4" />
                                  {node.label}
                                </span>
                                <span className="font-mono text-xs opacity-60">0{idx + 1}</span>
                              </div>
                              <p className="mt-2 text-[15px] leading-snug font-semibold text-white">
                                {node.text}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="mb-3 text-sm font-extrabold text-amber-300">
                        {tx('本课核心原理卡片', 'Cartões de Princípios Fundamentais', 'Core Principle Cards', '本課核心原理卡片')}
                      </div>
                      <div className={`grid gap-4 ${lesson.concepts.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
                        {lesson.concepts.map((c, idx) => (
                          <div key={idx} className="flex flex-col justify-between overflow-hidden rounded-2xl border border-white/15 bg-white/8 p-4">
                            <div>
                              <div className="mb-3 aspect-[16/9] max-h-40 w-full overflow-hidden rounded-xl border border-white/10 bg-black/20">
                                <img
                                  src={getConceptArt({
                                    modelId: unit.model_id,
                                    goalType: unit.goal_type,
                                    moduleId: lesson.module_id,
                                    conceptTitle: c.title,
                                    conceptIndex: idx,
                                    sceneId: unit.scene_id,
                                  })}
                                  alt={tDyn(c.title)}
                                  width={896}
                                  height={504}
                                  loading="lazy"
                                  decoding="async"
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <h4 className="text-lg font-black text-white">{tDyn(c.title)}</h4>
                              <p className="mt-2 text-sm leading-relaxed text-slate-200">{tDyn(c.explain)}</p>
                              {c.analogy && (
                                <p className="mt-2.5 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-semibold text-blue-100">
                                  {tx('生活类比：', 'Analogia: ', 'Everyday Analogy: ', '生活類比：')}
                                  {tDyn(c.analogy)}
                                </p>
                              )}
                            </div>
                            {c.subject_link && (
                              <div className="mt-3 border-t border-white/10 pt-2 text-xs font-bold text-amber-300">
                                {tx('课标衔接：', 'Ligação Curricular: ', 'Curriculum Link: ', '課標銜接：')}
                                {tDyn(c.subject_link)}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 第 3 页：今日任务与全班预测 */}
                {slideIndex === 2 && (
                  <div className="space-y-6">
                    <div className="grid items-stretch gap-4 md:grid-cols-12">
                      <div className="relative overflow-hidden rounded-2xl border border-white/15 bg-[#0F172A] shadow-lg md:col-span-4">
                        <div className="aspect-[16/9] h-full w-full">
                          <img
                            src={getCourseCoverArt(unit.scene_id, unit.model_id)}
                            alt={tUnit(unit.unit_id, unit.title)}
                            width={896}
                            height={504}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent px-3.5 pt-6 pb-2.5">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0F172A]/85 px-2.5 py-0.5 text-xs font-extrabold text-white ring-1 ring-white/20">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#EA5B18]" />
                            {tScene(unit.scene_id, unit.scene_name)} · {tRobot(unit.model_id).shortName}
                          </span>
                        </div>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2 md:col-span-8">
                        <div className="flex flex-col justify-center rounded-2xl border border-blue-400/35 bg-blue-500/15 p-5">
                          <div className="text-xs font-extrabold text-blue-200">
                            {tx('今日实训目标', 'Objetivo de Hoje', 'Today’s Lab Goal', '今日實訓目標')}
                          </div>
                          <p className="mt-2 text-2xl font-black leading-snug text-white">{tDyn(unit.summary)}</p>
                        </div>
                        <div className="flex flex-col justify-center rounded-2xl border border-orange-400/40 bg-orange-500/15 p-5">
                          <div className="text-xs font-extrabold text-amber-300">
                            {tx('必须遵守的安全规则', 'Regra de Segurança Obrigatória', 'Mandatory Safety Rule', '必須遵守的安全規則')}
                          </div>
                          <p className="mt-2 text-xl font-bold leading-snug text-white">{tDyn(unit.safety)}</p>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-3xl border border-white/15 bg-white/8 p-6">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-center gap-4">
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-white/10 p-1.5">
                            <img
                              src={revealedPredict ? STUDENT_MASCOTS.cheer : STUDENT_MASCOTS.confused}
                              alt={tx('课堂预测吉祥物', 'Mascote da Previsão', 'Prediction Mascot', '課堂預測吉祥物')}
                              width={368}
                              height={420}
                              decoding="async"
                              className="h-full w-full select-none object-contain"
                              draggable={false}
                            />
                          </div>
                          <div>
                            <span className="inline-flex items-center gap-2 rounded-full bg-[#EA5B18] px-3.5 py-1 text-xs font-black text-white">
                              <Lightbulb className="h-3.5 w-3.5" />
                              {tx('实验前预测', 'Previsão Pré-Experiência', 'Pre-Lab Prediction', '實驗前預測')}
                            </span>
                            <h4 className="mt-2 text-2xl font-black text-white">
                              {tDyn(lesson.predict_prompt.question)}
                            </h4>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLectureModal((cur) => (cur ? { ...cur, revealedPredict: !cur.revealedPredict } : null))
                          }
                          className="shrink-0 rounded-xl bg-white px-4 py-2 text-sm font-extrabold text-[#0F172A] transition hover:bg-blue-100 cursor-pointer"
                        >
                          {revealedPredict
                            ? tx('隐藏解析', 'Ocultar Explicação', 'Hide Explanation', '隱藏解析')
                            : tx('揭晓解析', 'Revelar Explicação', 'Reveal Explanation', '揭曉解析')}
                        </button>
                      </div>
                      <div className="mt-4 grid gap-3 sm:grid-cols-3">
                        {lesson.predict_prompt.options.map((opt, idx) => {
                          const isAns = idx === lesson.predict_prompt.answer_index;
                          const isPicked = classPickedPredict === idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                setLectureModal((cur) =>
                                  cur ? { ...cur, classPickedPredict: cur.classPickedPredict === idx ? null : idx } : null,
                                )
                              }
                              className={`rounded-2xl border-2 px-4 py-3.5 text-left text-base font-bold transition cursor-pointer ${
                                revealedPredict && isAns
                                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                                  : isPicked
                                    ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                                    : 'border-white/15 bg-white/5 text-slate-100 hover:border-white/35'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span>
                                  <span className="mr-2 font-mono text-amber-300">{String.fromCharCode(65 + idx)}.</span>
                                  {tDyn(opt)}
                                </span>
                                {isPicked && !revealedPredict && (
                                  <span className="shrink-0 rounded bg-amber-400/30 px-2 py-0.5 text-[11px] font-black text-amber-200">
                                    {tx('已选', 'Escolhido', 'Selected', '已選')}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      {revealedPredict && (
                        <div className="mt-4 rounded-2xl border border-emerald-400/40 bg-emerald-500/15 px-5 py-3.5 text-base font-semibold text-emerald-100">
                          {tx('原理解析：', 'Explicação: ', 'Explanation: ', '原理解析：')}
                          {tDyn(lesson.predict_prompt.hint)}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 第 4 页：课后复盘快答与安全伦理思辨 */}
                {slideIndex === 3 && (
                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="space-y-4 lg:col-span-7">
                      <div className="text-sm font-extrabold text-blue-300">
                        {tx(
                          '课堂巩固测验（点击揭晓答案）',
                          'Quiz de Consolidação (clica para revelar)',
                          'Quick Review Quiz (click to reveal)',
                          '課堂鞏固測驗（點擊揭曉答案）',
                        )}
                      </div>
                      {lesson.quiz.map((q, qIdx) => {
                        const shown = Boolean(revealedQuiz[qIdx]);
                        return (
                          <div key={qIdx} className="rounded-2xl border border-white/15 bg-white/8 p-5">
                            <div className="flex items-start justify-between gap-3">
                              <h4 className="text-lg font-black text-white">
                                {qIdx + 1}. {tDyn(q.question)}
                              </h4>
                              <button
                                type="button"
                                onClick={() =>
                                  setLectureModal((cur) =>
                                    cur
                                      ? { ...cur, revealedQuiz: { ...cur.revealedQuiz, [qIdx]: !shown } }
                                      : null,
                                  )
                                }
                                className="shrink-0 rounded-lg bg-white px-3 py-1 text-xs font-extrabold text-[#0F172A] hover:bg-blue-100 cursor-pointer"
                              >
                                {shown
                                  ? tx('隐藏', 'Ocultar', 'Hide', '隱藏')
                                  : tx('揭晓答案', 'Revelar', 'Reveal', '揭曉答案')}
                              </button>
                            </div>
                            <div className="mt-3 grid gap-2 sm:grid-cols-3">
                              {q.options.map((opt, oIdx) => (
                                <div
                                  key={oIdx}
                                  className={`rounded-xl border px-3 py-2 text-sm font-bold ${
                                    shown && oIdx === q.answer_index
                                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                                      : 'border-white/10 bg-white/5 text-slate-200'
                                  }`}
                                >
                                  {String.fromCharCode(65 + oIdx)}. {tDyn(opt)}
                                </div>
                              ))}
                            </div>
                            {shown && (
                              <p className="mt-3 rounded-xl bg-emerald-500/15 px-3.5 py-2 text-sm font-semibold text-emerald-100">
                                {tx('解析：', 'Explicação: ', 'Explanation: ', '解析：')}
                                {tDyn(q.explanation)}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-4 lg:col-span-5">
                      <div className="flex items-center gap-4 rounded-2xl border border-emerald-400/40 bg-emerald-500/15 p-4">
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/30 bg-white/10 p-1">
                          <img
                            src={STUDENT_MASCOTS.pass}
                            alt={tx('素养徽章吉祥物', 'Mascote da Medalha', 'Badge Mascot', '素養徽章吉祥物')}
                            width={368}
                            height={420}
                            decoding="async"
                            className="h-full w-full select-none object-contain"
                            draggable={false}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-sm font-black text-emerald-200">
                            <Award className="h-4.5 w-4.5 shrink-0" />
                            <span className="truncate">
                              {tx('本课素养徽章', 'Medalha da Aula', 'Lesson Badge', '本課素養徽章')} · {tDyn(lesson.badge.name)}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm font-semibold text-white">{tDyn(lesson.badge.tagline)}</p>
                        </div>
                      </div>

                      <div className="overflow-hidden rounded-2xl border border-orange-400/40 bg-orange-500/15">
                        <div className="aspect-[16/9] max-h-40 w-full overflow-hidden border-b border-orange-400/25 bg-black/20">
                          <img
                            src={CONCEPT_ART.ethicsFriendly}
                            alt={tx('人机友好与安全伦理', 'Ética e Convivência Segura', 'Friendly Robots & Ethics', '人機友好與安全倫理')}
                            width={896}
                            height={504}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="p-4">
                          <div className="text-xs font-extrabold text-amber-300">
                            {tx('课堂伦理与生活思考', 'Reflexão Ética e Quotidiano', 'Ethics & Real-World Reflection', '課堂倫理與生活思考')}
                          </div>
                          <p className="mt-1.5 text-base font-bold leading-relaxed text-white">{tDyn(lesson.reflection)}</p>
                          <p className="mt-2 text-sm text-orange-100/90">
                            {tx('安全边界：', 'Limite de Segurança: ', 'Safety Boundary: ', '安全邊界：')}
                            {tDyn(lesson.real_world.safety_ethics)}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                        <div className="mb-2 text-xs font-extrabold text-slate-300">
                          {tx('本课 45 分钟教学节奏', 'Ritmo de Aula (45 min)', '45-Minute Lesson Pacing', '本課 45 分鐘教學節奏')}
                        </div>
                        <div className="space-y-1.5 text-xs">
                          {lesson.classroom_pacing.map((st, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-2 text-slate-200">
                              <span className="font-bold">{tDyn(st.phase)}</span>
                              <span className="font-mono text-blue-300">{formatMinutes(st.minutes)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 底部翻页栏 */}
            <div className="flex items-center justify-between gap-4 border-t border-white/10 bg-[#0F172A] px-6 py-3.5">
              <button
                type="button"
                disabled={slideIndex === 0}
                onClick={() =>
                  setLectureModal((cur) => (cur ? { ...cur, slideIndex: Math.max(0, cur.slideIndex - 1) } : null))
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/20 disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                {tx('上一页', 'Anterior', 'Previous', '上一頁')}
              </button>
              <span className="text-xs font-semibold text-slate-400">
                {tx(
                  `第 ${slideIndex + 1} / 4 页 · 支持键盘 ← → 翻页 · Esc 退出`,
                  `Diapositivo ${slideIndex + 1} / 4 · Teclas ← → para navegar · Esc para sair`,
                  `Slide ${slideIndex + 1} / 4 · Use ← → keys · Esc to exit`,
                  `第 ${slideIndex + 1} / 4 頁 · 支援鍵盤 ← → 翻頁 · Esc 退出`,
                )}
              </span>
              {slideIndex < 3 ? (
                <button
                  type="button"
                  onClick={() =>
                    setLectureModal((cur) => (cur ? { ...cur, slideIndex: Math.min(3, cur.slideIndex + 1) } : null))
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-extrabold text-white transition hover:bg-[#D44D0F] cursor-pointer"
                >
                  {tx('下一页', 'Seguinte', 'Next', '下一頁')}
                  <ChevronRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setLectureModal(null)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#236B46] px-5 py-2 text-sm font-extrabold text-white transition hover:bg-[#1D5C3B] cursor-pointer"
                >
                  {tx('结束讲解，回到课堂', 'Terminar e Voltar à Aula', 'Finish & Return to Class', '結束講解，回到課堂')}
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </>
  );
};
