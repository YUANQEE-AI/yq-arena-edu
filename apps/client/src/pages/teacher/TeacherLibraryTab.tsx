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
import { SceneIllustration } from '../../components/SceneIllustration';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { StudentPreviewInput } from '../student/StudentFlow';
import { downloadStudentReportPng } from '../../utils/student-report';

import {
  ApiError,
  apiRequest,
  buildDownloadUrl,
  getAuthToken,
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';


export const TeacherLibraryTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const {
    addUnitToPrep,
    allCatalogUnits,
    catalogUnits,
    curriculumFramework,
    detailTab,
    filters,
    frameworkTab,
    libraryView,
    moduleFilter,
    onlyUnlocked,
    openStudentPreview,
    secondaryTracks,
    selectedCatalogUnit,
    selectedDimId,
    selectedSampleIdx,
    selectedTierIdx,
    setDetailTab,
    setDocModal,
    setFilters,
    setFrameworkTab,
    setLectureModal,
    setLibraryView,
    setModuleFilter,
    setOnlyUnlocked,
    setSelectedDimId,
    setSelectedSampleIdx,
    setSelectedTierIdx,
    setSelectedUnitId,
    tab,
    virtualRobots,
  } = ctx;
  return (
    <>
      {secondaryTracks.length > 0 && (
        <div className="mb-5 rounded-2xl border border-[#CBD5E1] bg-gradient-to-br from-[#F8FAFC] to-[#EFF6FF]/65 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black text-[#0F172A]">初高中无真机 3D 虚拟仿真三大实训轨道</h2>
              <p className="text-xs text-[#475569]">零实体机器人硬件依赖 · 纯浏览器确定性仿真 · 默认开启「积木 ↔ Python 实时对照」</p>
            </div>
            <span className="rounded-full bg-[#0E3386] px-2.5 py-0.5 text-[11px] font-bold text-white">
              {virtualRobots.length} 类虚拟本体
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {secondaryTracks.map((tr) => (
              <div key={tr.track_id} className="rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xs">
                <div className="text-[11px] font-bold text-[#EA5B18]">{tr.grade_band}</div>
                <div className="mt-1 text-xs font-black text-[#0F172A]">{tr.title}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#475569]">{tr.core_goal}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {tr.recommended_unit_ids.slice(0, 4).map((uid) => (
                    <button
                      key={uid}
                      type="button"
                      onClick={() => {
                        setLibraryView('units');
                        setSelectedUnitId(uid);
                      }}
                      className="rounded-md bg-[#EFF3F8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0E3386] hover:bg-[#DCE5F7] cursor-pointer"
                    >
                      {uid}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
          {tab === 'library' && (() => {
            const visibleCatalogUnits = catalogUnits.filter((u) => {
              if (onlyUnlocked && !u.authorized) return false;
              if (moduleFilter !== 'all' && u.module_id !== moduleFilter) return false;
              return true;
            });
            return (
              <div className="space-y-4">
                {/* 顶部视图切换条：48 课实训目录 vs 具身智能课程体系总览 */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
                  <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
                    <button
                      type="button"
                      onClick={() => setLibraryView('units')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-extrabold transition cursor-pointer ${
                        libraryView === 'units'
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <Library className="h-4 w-4" />
                      48 课实训目录
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryView('framework')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-extrabold transition cursor-pointer ${
                        libraryView === 'framework'
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <GraduationCap className="h-4 w-4" />
                      具身智能课程体系总览
                    </button>
                  </div>

                  {libraryView === 'units' && curriculumFramework && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setModuleFilter('all')}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                          moduleFilter === 'all'
                            ? 'bg-[#252C34] text-white'
                            : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                        }`}
                      >
                        全部维度
                      </button>
                      {curriculumFramework.fiveDimensions.map((dim) => (
                        <button
                          key={dim.id}
                          type="button"
                          onClick={() => setModuleFilter(dim.id)}
                          className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                            moduleFilter === dim.id
                              ? 'bg-[#0E3386] text-white'
                              : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                          }`}
                        >
                          {dim.order}. {dim.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 视图 A：具身智能课程体系交互浏览器（4 标签页，告别超长文档滚动） */}
                {libraryView === 'framework' && curriculumFramework && (() => {
                  const activeDim =
                    curriculumFramework.fiveDimensions.find((d) => d.id === selectedDimId) ??
                    curriculumFramework.fiveDimensions[0];
                  const activeDimUnits = allCatalogUnits.filter((u) => u.module_id === activeDim.id);
                  const activeTier =
                    curriculumFramework.sixTiers[Math.min(selectedTierIdx, curriculumFramework.sixTiers.length - 1)];
                  const activeSample =
                    curriculumFramework.sampleLessons[Math.min(selectedSampleIdx, curriculumFramework.sampleLessons.length - 1)];

                  return (
                    <div className="space-y-4 pb-2">
                      {/* 紧凑顶部主线横幅 + 4 项子导航标签 */}
                      <div className="rounded-2xl bg-gradient-to-r from-[#0E3386] via-[#1746A2] to-[#1E3A8A] px-5 py-4 text-white shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-bold text-blue-200">
                              {curriculumFramework.publisher} · 学术指导：{curriculumFramework.academicSupport}
                            </div>
                            <h2 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">
                              核心主线：{curriculumFramework.theme}
                            </h2>
                          </div>
                          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-white/12 p-1 backdrop-blur-xs">
                            {(
                              [
                                { id: 'dimensions', label: '五维图谱' },
                                { id: 'tiers', label: '六阶分龄' },
                                { id: 'samples', label: '五大示范课' },
                                { id: 'pacing', label: '45 分钟节奏' },
                              ] as const
                            ).map((ft) => (
                              <button
                                key={ft.id}
                                type="button"
                                onClick={() => setFrameworkTab(ft.id)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                                  frameworkTab === ft.id
                                    ? 'bg-white text-[#0E3386] shadow-xs'
                                    : 'text-blue-100 hover:bg-white/10 hover:text-white'
                                }`}
                              >
                                {ft.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          {curriculumFramework.principles.map((p, idx) => (
                            <div key={idx} className="flex items-start gap-2 rounded-xl bg-white/10 px-3 py-2 text-[11.5px] leading-snug text-blue-50">
                              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#EA5B18] text-[10px] font-black text-white">
                                {idx + 1}
                              </span>
                              <span>{p}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* 标签 1：五维螺旋图谱（点击任意维度下方实时联动该维度知识要点与实训单元） */}
                      {frameworkTab === 'dimensions' && (
                        <div className="space-y-4">
                          <div className="grid gap-3 md:grid-cols-5">
                            {curriculumFramework.fiveDimensions.map((dim) => {
                              const count = allCatalogUnits.filter((u) => u.module_id === dim.id).length;
                              const isSel = activeDim.id === dim.id;
                              return (
                                <button
                                  key={dim.id}
                                  type="button"
                                  onClick={() => setSelectedDimId(dim.id)}
                                  className={`flex flex-col justify-between rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                                    isSel
                                      ? 'border-[#0E3386] bg-[#EEF3FD]/70 shadow-sm'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#0E3386]/40'
                                  }`}
                                >
                                  <div>
                                    <div className="flex items-center justify-between">
                                      <span
                                        className={`inline-flex h-6 w-6 items-center justify-center rounded-lg text-xs font-black ${
                                          isSel ? 'bg-[#0E3386] text-white' : 'bg-[#EAEFFA] text-[#0E3386]'
                                        }`}
                                      >
                                        {dim.order}
                                      </span>
                                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#475569] ring-1 ring-[#E2E8F0]">
                                        {count} 课
                                      </span>
                                    </div>
                                    <div className="mt-2.5 text-[15px] font-black text-[#0F172A]">{dim.name}</div>
                                    <div className="text-[11px] font-medium text-[#64748B]">{dim.enName}</div>
                                    <p className="mt-1.5 text-xs leading-relaxed text-[#334155]">{dim.focus}</p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {/* 选中维度的聚焦面板：知识要点 + 对应实训单元快捷预览 */}
                          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="rounded-md bg-[#0E3386] px-2 py-0.5 text-xs font-black text-white">
                                    维度 {activeDim.order}
                                  </span>
                                  <h3 className="text-lg font-black text-[#0F172A]">{activeDim.name}</h3>
                                  <span className="text-xs font-semibold text-[#64748B]">{activeDim.enName}</span>
                                </div>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {activeDim.keyTopics.map((topic, idx) => (
                                    <span key={idx} className="rounded-lg bg-[#F5F8FF] px-2.5 py-1 text-xs font-bold text-[#0E3386] ring-1 ring-[#DCE6F7]">
                                      {topic}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setModuleFilter(activeDim.id);
                                  setLibraryView('units');
                                }}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#D44D0F] cursor-pointer"
                              >
                                在目录中筛选全部 {activeDimUnits.length} 课
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                              {activeDimUnits.slice(0, 8).map((u) => (
                                <button
                                  key={u.unit_id}
                                  type="button"
                                  onClick={() => {
                                    setModuleFilter(activeDim.id);
                                    setSelectedUnitId(u.unit_id);
                                    setLibraryView('units');
                                  }}
                                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3 text-left transition hover:border-[#0E3386] hover:bg-white cursor-pointer"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-mono text-[10.5px] font-bold text-[#64748B]">{u.unit_id}</span>
                                    <span className="text-[10.5px] font-bold text-[#0E3386]">{LEVEL_LABELS[u.levels.default].title}</span>
                                  </div>
                                  <div className="mt-1 truncate text-sm font-extrabold text-[#0F172A]">{u.title}</div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#475569]">{u.scene_name} · {getRobotSpec(u.model_id).shortName}</div>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 2：六阶精准分龄（左阶梯选择器 + 右聚焦详情卡，取代拥挤长表） */}
                      {frameworkTab === 'tiers' && activeTier && (
                        <div className="grid gap-4 lg:grid-cols-12">
                          <div className="space-y-1.5 lg:col-span-4">
                            {curriculumFramework.sixTiers.map((t, idx) => {
                              const active = selectedTierIdx === idx;
                              return (
                                <button
                                  key={t.tier}
                                  type="button"
                                  onClick={() => setSelectedTierIdx(idx)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-xl border-2 px-4 py-2.5 text-left transition cursor-pointer ${
                                    active
                                      ? 'border-[#0E3386] bg-[#EEF3FD] shadow-2xs'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      <span className={`whitespace-nowrap text-xs font-black ${active ? 'text-[#0E3386]' : 'text-[#475569]'}`}>
                                        {t.tier}
                                      </span>
                                      <span className="text-sm font-extrabold text-[#0F172A]">{t.grades}</span>
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-[#64748B]">{t.ageRange} · {t.hoursBaseline}</div>
                                  </div>
                                  <ChevronRight className={`h-4 w-4 ${active ? 'text-[#0E3386]' : 'text-[#CBD5E1]'}`} />
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:col-span-8">
                            <div className="space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2F6] pb-3">
                                <div>
                                  <span className="rounded-md bg-[#0E3386] px-2.5 py-0.5 text-xs font-black text-white">
                                    {activeTier.tier}
                                  </span>
                                  <h3 className="mt-1.5 text-2xl font-black text-[#0F172A]">
                                    {activeTier.grades}（{activeTier.ageRange}）
                                  </h3>
                                </div>
                                <span className="rounded-xl bg-[#EAEFFA] px-3.5 py-1.5 text-xs font-extrabold text-[#0E3386]">
                                  课时基线：{activeTier.hoursBaseline}
                                </span>
                              </div>

                              <div className="grid gap-3 sm:grid-cols-2">
                                <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                                  <div className="text-xs font-extrabold text-[#0E3386]">跨学科与课标衔接</div>
                                  <p className="mt-1.5 text-sm font-bold leading-relaxed text-[#0F172A]">
                                    {activeTier.subjectAnchor}
                                  </p>
                                </div>
                                <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                                  <div className="text-xs font-extrabold text-[#0E3386]">实训交互形态</div>
                                  <p className="mt-1.5 text-sm font-bold leading-relaxed text-[#0F172A]">
                                    {activeTier.operationStyle}
                                  </p>
                                </div>
                              </div>

                              <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] p-4">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#9A3412]">
                                  <ShieldAlert className="h-4 w-4 text-[#EA5B18]" />
                                  适龄合规红线
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">{activeTier.redline}</p>
                              </div>

                              <div className="rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE]/70 p-4">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#1D5C3B]">
                                  <Award className="h-4 w-4" />
                                  核心学习产出
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">{activeTier.outcome}</p>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 3：五大典型本体 45 分钟示范课精讲 */}
                      {frameworkTab === 'samples' && activeSample && (
                        <div className="space-y-4">
                          <div className="grid gap-2 sm:grid-cols-5">
                            {curriculumFramework.sampleLessons.map((sl, idx) => {
                              const active = selectedSampleIdx === idx;
                              return (
                                <button
                                  key={sl.code}
                                  type="button"
                                  onClick={() => setSelectedSampleIdx(idx)}
                                  className={`rounded-2xl border-2 p-3 text-left transition cursor-pointer ${
                                    active
                                      ? 'border-[#0E3386] bg-[#EEF3FD] shadow-xs'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className={`rounded px-1.5 py-0.5 font-mono text-xs font-black ${active ? 'bg-[#0E3386] text-white' : 'bg-[#EAEFFA] text-[#0E3386]'}`}>
                                      {sl.code}
                                    </span>
                                    <span className="truncate text-[10.5px] font-bold text-[#64748B]">{sl.gradeBand}</span>
                                  </div>
                                  <div className="mt-1.5 truncate text-xs font-black text-[#0F172A]">{sl.robotBody}</div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#475569]">{sl.scene}</div>
                                </button>
                              );
                            })}
                          </div>

                          <div className="grid gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:grid-cols-12">
                            <div className="space-y-4 lg:col-span-7">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-lg bg-[#0E3386] px-2.5 py-0.5 font-mono text-xs font-black text-white">
                                  示范课 {activeSample.code}
                                </span>
                                <span className="rounded-lg bg-[#FFF3EC] px-2.5 py-0.5 text-xs font-bold text-[#9A3412]">
                                  {activeSample.gradeBand}
                                </span>
                                <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-0.5 text-xs font-bold text-[#334155]">
                                  {activeSample.robotBody} · {activeSample.scene}
                                </span>
                              </div>
                              <h3 className="text-2xl font-black leading-snug text-[#0F172A]">{activeSample.title}</h3>
                              <div className="rounded-2xl bg-[#F8FAFC] p-4">
                                <div className="text-xs font-extrabold text-[#0E3386]">真实痛点与情境导入</div>
                                <p className="mt-1.5 text-sm leading-relaxed font-medium text-[#334155]">
                                  {activeSample.hookStory}
                                </p>
                              </div>
                              <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] p-4">
                                <div className="text-xs font-extrabold text-[#9A3412]">伦理与安全思辨</div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">{activeSample.ethicsTakeaway}</p>
                              </div>
                            </div>

                            <div className="flex flex-col justify-between rounded-2xl border border-[#DCE6F7] bg-[#F7FAFF] p-5 lg:col-span-5">
                              <div>
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#0E3386]">
                                  <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                                  本课核心具身原理拆解
                                </div>
                                <div className="mt-3 space-y-2.5">
                                  {activeSample.corePrinciples.map((cp, idx) => (
                                    <div key={idx} className="flex items-start gap-2.5 rounded-xl bg-white p-3 text-sm font-bold text-[#0F172A] shadow-2xs ring-1 ring-[#E2E8F0]">
                                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E3386] text-xs font-black text-white">
                                        {idx + 1}
                                      </span>
                                      <span>{cp}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                              <div className="mt-4 border-t border-[#DCE6F7] pt-3 text-xs font-semibold text-[#475569]">
                                建议配合左侧 45 分钟标准节拍与教室 4 页授课课件开展教学。
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 4：45 分钟可视化课堂时间轴（比例彩条 + 双模型对比） */}
                      {frameworkTab === 'pacing' && (
                        <div className="grid gap-4 lg:grid-cols-2">
                          {(
                            [
                              {
                                title: '45 分钟引导探究节奏（小学 / 初中）',
                                subtitle: '先预测 · 再动手 · 再复盘',
                                accent: '#0E3386',
                                softBg: 'bg-[#F8FAFC]',
                                badgeCls: 'bg-[#0E3386]',
                                colors: ['bg-[#3B82F6]', 'bg-[#6366F1]', 'bg-[#0E3386]', 'bg-[#EA5B18]', 'bg-[#236B46]'],
                                steps: curriculumFramework.pacingModels.guided45,
                              },
                              {
                                title: '45 分钟工程进阶节奏（高年级 / 高中）',
                                subtitle: '代码对照 · 权重权衡 · 伦理审查',
                                accent: '#9A3412',
                                softBg: 'bg-[#FFF9F5]',
                                badgeCls: 'bg-[#EA5B18]',
                                colors: ['bg-[#EA5B18]', 'bg-[#0E3386]', 'bg-[#1D4ED8]', 'bg-[#236B46]'],
                                steps: curriculumFramework.pacingModels.inquiry45,
                              },
                            ] as const
                          ).map((model) => {
                            const minsList = model.steps.map((s) => parseInt(s.minutes, 10) || 10);
                            const totalM = minsList.reduce((a, b) => a + b, 0) || 45;
                            return (
                              <div key={model.title} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-[15.5px] font-black leading-snug" style={{ color: model.accent }}>{model.title}</span>
                                  <span className="text-xs font-semibold text-[#64748B]">{model.subtitle}</span>
                                </div>
                                {/* 比例时间进度条 */}
                                <div className="mt-3 flex h-7 w-full overflow-hidden rounded-xl bg-[#EEF2F6]">
                                  {model.steps.map((st, idx) => (
                                    <div
                                      key={idx}
                                      style={{ width: `${(minsList[idx] / totalM) * 100}%` }}
                                      title={`${st.phase} (${st.minutes})`}
                                      className={`flex items-center justify-center px-1 text-[11px] font-black text-white border-r border-white/30 last:border-r-0 ${model.colors[idx % model.colors.length]}`}
                                    >
                                      <span className="whitespace-nowrap">{minsList[idx]}分</span>
                                    </div>
                                  ))}
                                </div>
                                <div className="mt-3.5 space-y-2">
                                  {model.steps.map((step, i) => (
                                    <div key={i} className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs ${model.softBg}`}>
                                      <span className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold text-white ${model.colors[i % model.colors.length]}`}>
                                        {step.minutes}
                                      </span>
                                      <div>
                                        <div className="font-extrabold text-[#0F172A]">{step.phase}</div>
                                        <div className="mt-0.5 text-[#475569]">{step.desc}</div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 视图 B：48 课实训目录 */}
                {libraryView === 'units' && (
                  <div className="grid h-full gap-5 lg:grid-cols-12">
                    <div className="flex flex-col gap-4 min-w-0 lg:col-span-8">
                      {/* 搜索与多维筛选胶囊栏（W08） */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-[190px] flex-1 max-w-[260px]">
                          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#616E7C]" />
                          <input
                            value={filters.search}
                            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                            placeholder="搜索单元或编号…"
                            className="w-full rounded-full border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-7 pl-9 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                          />
                          {filters.search && (
                            <button
                              type="button"
                              onClick={() => setFilters((f) => ({ ...f, search: '' }))}
                              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#616E7C] hover:text-[#0F172A] cursor-pointer"
                              aria-label="清除搜索"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <Select
                          value={filters.level}
                          onValueChange={(next) => setFilters((f) => ({ ...f, level: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">难度档 全部</SelectItem>
                            <SelectItem value="1">第一档（三四年级）</SelectItem>
                            <SelectItem value="2">第二档（五六年级）</SelectItem>
                            <SelectItem value="3">第三档（初中）</SelectItem>
                            <SelectItem value="4">第四档（高中）</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.scene}
                          onValueChange={(next) => setFilters((f) => ({ ...f, scene: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">场景 全部</SelectItem>
                            <SelectItem value="仓储分拣">仓储分拣</SelectItem>
                            <SelectItem value="家庭客厅">家庭客厅</SelectItem>
                            <SelectItem value="小区巡检">小区巡检</SelectItem>
                            <SelectItem value="校园巡检">校园巡检</SelectItem>
                            <SelectItem value="公园巡检">公园巡检（扩展包）</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.robot}
                          onValueChange={(next) => setFilters((f) => ({ ...f, robot: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">机型 全部</SelectItem>
                            <SelectItem value="QUAD-GO2">四足机器人 (Go2)</SelectItem>
                            <SelectItem value="ARM-SO101">桌面机械臂 (SO-101)</SelectItem>
                            <SelectItem value="BIPED-MICRODUCK">YQ MicroDuck 双足机器人</SelectItem>
                            <SelectItem value="WHEEL-FHL">YQ 风火轮平衡机器人</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.domain}
                          onValueChange={(next) => setFilters((f) => ({ ...f, domain: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">方向 全部</SelectItem>
                            <SelectItem value="物业服务">物业服务</SelectItem>
                            <SelectItem value="智慧校园">智慧校园</SelectItem>
                            <SelectItem value="智能物流">智能物流</SelectItem>
                            <SelectItem value="家庭服务">家庭服务</SelectItem>
                            <SelectItem value="生态环保">生态环保</SelectItem>
                            <SelectItem value="互动陪伴">互动陪伴</SelectItem>
                          </SelectContent>
                        </Select>
                        <button
                          type="button"
                          onClick={() => setOnlyUnlocked((v) => !v)}
                          className={`rounded-full border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                            onlyUnlocked
                              ? 'border-[#0E3386] bg-[#0E3386] text-white'
                              : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#EFF3F8]'
                          }`}
                        >
                          只看已开通
                        </button>
                        <span className="ml-auto text-xs font-semibold text-[#475569]">
                          显示 {visibleCatalogUnits.length} / {catalogUnits.length} 个（已开通 {catalogUnits.filter((u) => u.authorized).length}）
                        </span>
                      </div>

                      {/* 单元卡片网格 */}
                      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(258px,1fr))]">
                        {visibleCatalogUnits.map((u) => {
                          const selected = selectedCatalogUnit?.unit_id === u.unit_id;
                          const bot = getRobotSpec(u.model_id);
                          return (
                            <button
                              key={u.unit_id}
                              type="button"
                              onClick={() => setSelectedUnitId(u.unit_id)}
                              className={`group flex flex-col rounded-2xl border p-3 text-left transition duration-150 cursor-pointer ${
                                selected
                                  ? 'border-[#0E3386] bg-[#EAEFFA]/40 shadow-[0_8px_20px_-10px_rgba(14,51,134,0.3)] ring-2 ring-[#0E3386]/20'
                                  : u.authorized
                                    ? 'border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:-translate-y-0.5 hover:border-[#0E3386]/55 hover:shadow-[0_8px_20px_-12px_rgba(15,23,42,0.18)]'
                                    : 'border-[#E2E8F0] bg-[#F8FAFC] opacity-85'
                              }`}
                            >
                              <div className="aspect-[16/10] w-full overflow-hidden rounded-xl">
                                <SceneIllustration
                                  sceneId={u.scene_id}
                                  modelId={u.model_id}
                                  anchors={u.anchors}
                                  locked={!u.authorized}
                                />
                              </div>
                              <div className="mt-2.5 flex items-center justify-between gap-1">
                                <span className={`truncate text-base font-extrabold ${u.authorized ? 'text-[#0F172A]' : 'text-[#616E7C]'}`}>
                                  {u.title}
                                </span>
                                {!u.authorized && <Lock className="h-4 w-4 shrink-0 text-[#94A3B8]" />}
                              </div>
                              <div className="mt-0.5 text-xs text-[#475569]">
                                {u.scene_name} · {bot.shortName}
                              </div>
                              {u.module_name && (
                                <div className="mt-1.5 flex items-center gap-1.5">
                                  <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[10.5px] font-extrabold text-[#0E3386]">
                                    {u.module_name}
                                  </span>
                                </div>
                              )}
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                                <StatusPill tone={u.authorized ? 'neutral' : 'orange'}>
                                  {LEVEL_LABELS[u.levels.default].title}
                                </StatusPill>
                                {u.authorized ? (
                                  <span className="text-xs text-[#475569]">约 {u.duration_min} 分钟</span>
                                ) : (
                                  <span className="rounded-full border border-[#F4C4AC] bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                                    可另购 · {u.pack_type === 'scene' ? '场景包' : '机型包'}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 右侧单元详情栏（3 标签分栏 + 固定底栏操作按钮永不裁切） */}
                    <div className="min-w-0 lg:col-span-4">
                      {selectedCatalogUnit && (
                        <div className="sticky top-0 flex max-h-[calc(100vh-195px)] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC]">
                          {/* 固定头部：编号、维度、标题 + 3 迷你标签 */}
                          <div className="shrink-0 border-b border-[#E2E8F0] bg-white px-4 pt-4 pb-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono text-[#64748B]">{selectedCatalogUnit.unit_id}</span>
                              {selectedCatalogUnit.module_name && (
                                <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                                  {selectedCatalogUnit.module_name}
                                </span>
                              )}
                            </div>
                            <h2 className="mt-1 truncate text-lg font-black text-[#0F172A]">{selectedCatalogUnit.title}</h2>
                            {selectedCatalogUnit.lesson && (
                              <div className="mt-2.5">
                                <RubberSegment
                                  aria-label="单元详情切换"
                                  value={detailTab}
                                  onChange={(v) => setDetailTab(v as 'overview' | 'lesson' | 'pacing')}
                                  items={[
                                    { value: 'overview', label: '概览课标' },
                                    { value: 'lesson', label: '情境原理' },
                                    { value: 'pacing', label: '45分节拍' },
                                  ]}
                                  size="sm"
                                  radius={10}
                                  inset={3}
                                  equalSlots
                                  trackColor="#F1F5F9"
                                  thumbColor="#0E3386"
                                  textColor="#475569"
                                  activeTextColor="#FFFFFF"
                                  className="w-full"
                                />
                              </div>
                            )}
                          </div>

                          {/* 可滚动内容区 */}
                          <div className="flex-1 space-y-3 overflow-y-auto p-4">
                            {(!selectedCatalogUnit.lesson || detailTab === 'overview') && (
                              <>
                                <div className="aspect-[16/9] w-full overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
                                  <SceneIllustration
                                    sceneId={selectedCatalogUnit.scene_id}
                                    modelId={selectedCatalogUnit.model_id}
                                    anchors={selectedCatalogUnit.anchors}
                                    locked={!selectedCatalogUnit.authorized}
                                  />
                                </div>
                                <dl className="space-y-1.5 text-xs">
                                  <div className="flex justify-between gap-2">
                                    <dt className="shrink-0 font-bold text-[#64748B]">目标</dt>
                                    <dd className="text-right font-semibold text-[#0F172A]">{selectedCatalogUnit.summary}</dd>
                                  </div>
                                  <div className="flex justify-between">
                                    <dt className="font-bold text-[#64748B]">机型</dt>
                                    <dd className="font-semibold text-[#0F172A]">{getRobotSpec(selectedCatalogUnit.model_id).name}</dd>
                                  </div>
                                  <div className="flex justify-between">
                                    <dt className="font-bold text-[#64748B]">难度档</dt>
                                    <dd className="font-semibold text-[#0F172A]">{LEVEL_LABELS[selectedCatalogUnit.levels.default].title}（{selectedCatalogUnit.grades}）</dd>
                                  </div>
                                  <div className="flex justify-between">
                                    <dt className="font-bold text-[#64748B]">课时 / 课程包</dt>
                                    <dd className="font-semibold text-[#0F172A]">约 {selectedCatalogUnit.duration_min} 分钟 · {selectedCatalogUnit.pack_name}</dd>
                                  </div>
                                </dl>
                                {selectedCatalogUnit.gd_2plus1_grade && (
                                  <div className="rounded-xl border border-[#C5D6F5] bg-[#EAEFFA]/60 p-2.5 text-xs">
                                    <div className="font-bold text-[#0E3386]">新课标 & 广东“2+1”方案对标</div>
                                    <div className="mt-1 font-semibold text-[#0F172A]">{selectedCatalogUnit.gd_2plus1_grade}</div>
                                    {selectedCatalogUnit.curriculum_standards?.slice(0, 2).map((s, i) => (
                                      <div key={i} className="mt-0.5 text-[#475569]">· {s}</div>
                                    ))}
                                  </div>
                                )}
                                {selectedCatalogUnit.competition_tags && selectedCatalogUnit.competition_tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {selectedCatalogUnit.competition_tags.map((tag, i) => (
                                      <span key={i} className="rounded-full bg-[#FFF3EC] px-2.5 py-0.5 text-[11px] font-bold text-[#9A3412] ring-1 ring-[#F4C4AC]">
                                        🏆 {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}

                            {selectedCatalogUnit.lesson && detailTab === 'lesson' && (
                              <div className="space-y-3 text-xs">
                                <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-extrabold text-[#0E3386]">情境导入</span>
                                    <span className="rounded bg-[#E9F5EE] px-2 py-0.5 text-[10.5px] font-bold text-[#1D5C3B]">
                                      徽章：{selectedCatalogUnit.lesson.badge.name}
                                    </span>
                                  </div>
                                  <div className="mt-1 text-sm font-black text-[#0F172A]">{selectedCatalogUnit.lesson.story.title}</div>
                                  <p className="mt-1 leading-relaxed text-[#334155]">{selectedCatalogUnit.lesson.story.scene_hook}</p>
                                  <p className="mt-1.5 rounded-lg bg-[#FFF3EC] px-2.5 py-1.5 font-bold text-[#9A3412]">
                                    提问：{selectedCatalogUnit.lesson.story.question}
                                  </p>
                                </div>
                                <div className="space-y-2">
                                  <div className="font-extrabold text-[#475569]">核心原理要点</div>
                                  {selectedCatalogUnit.lesson.concepts.map((c, idx) => (
                                    <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                      <div className="font-black text-[#0F172A]">{c.title}</div>
                                      <p className="mt-1 leading-relaxed text-[#334155]">{c.explain}</p>
                                      {c.subject_link && (
                                        <div className="mt-1 text-[11px] font-bold text-[#0E3386]">{c.subject_link}</div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {selectedCatalogUnit.lesson && detailTab === 'pacing' && (
                              <div className="space-y-2 text-xs">
                                {selectedCatalogUnit.lesson.classroom_pacing.map((st, idx) => (
                                  <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-black text-[#0F172A]">{idx + 1}. {st.phase}</span>
                                      <span className="rounded bg-[#EAEFFA] px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E3386]">
                                        {st.minutes}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 text-[#334155]">
                                      <span className="font-bold text-[#0E3386]">教师：</span>{st.teacher_action}
                                    </div>
                                    <div className="mt-0.5 text-[#475569]">
                                      <span className="font-bold text-[#236B46]">学生：</span>{st.student_action}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* 固定底栏：最常用操作按钮永驻可见，绝不掉出折叠线 */}
                          <div className="shrink-0 border-t border-[#E2E8F0] bg-white p-3.5">
                            {selectedCatalogUnit.authorized ? (
                              <div className="space-y-2">
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDocModal({
                                        title: `教案 · ${selectedCatalogUnit.title}`,
                                        content: selectedCatalogUnit.teacher_guide_md ?? '',
                                      })
                                    }
                                    className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                                  >
                                    <BookOpen className="h-3.5 w-3.5 text-[#0E3386]" />
                                    完整教案
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (selectedCatalogUnit.lesson) {
                                        setLectureModal({
                                          unit: selectedCatalogUnit,
                                          slideIndex: 0,
                                          revealedPredict: false,
                                          revealedQuiz: {},
                                          spotlightLoop: null,
                                          classPickedPredict: null,
                                        });
                                      } else {
                                        setDocModal({
                                          title: `课件提纲 · ${selectedCatalogUnit.title}`,
                                          content: (selectedCatalogUnit.slide_outline ?? []).map((s, i) => `第 ${i + 1} 页：${s}`).join('\n\n'),
                                        });
                                      }
                                    }}
                                    className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#C5D6F5] bg-[#EAEFFA] font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                                  >
                                    <Presentation className="h-3.5 w-3.5 text-[#EA5B18]" />
                                    授课课件
                                  </button>
                                </div>
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => void openStudentPreview(selectedCatalogUnit.unit_id)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                                  >
                                    <Eye className="h-4 w-4" />
                                    预览运行
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => addUnitToPrep(selectedCatalogUnit)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#EA5B18] font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                                  >
                                    <Plus className="h-4 w-4" />
                                    加入备课
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] p-3 text-xs leading-relaxed text-[#9A3412]">
                                <div className="font-bold">扩展课程包 · 尚未开通</div>
                                <p className="mt-0.5">
                                  开通「{selectedCatalogUnit.pack_name}」后导入新授权即可解锁。
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
    </>
  );
};
