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


export const TeacherPrepTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const {
    activePlanUnitIdx,
    currentClass,
    customScenes,
    editingPlanId,
    loadActiveSession,
    normalClasses,
    notify,
    openStudentPreview,
    planTitle,
    planUnits,
    plans,
    prepCatalogPool,
    prepElapsedS,
    saveCurrentPlan,
    selectedClassId,
    selectedTemplateId,
    setActivePlanUnitIdx,
    setCopyTargetClassId,
    setEditingPlanId,
    setPlanTitle,
    setPlanUnits,
    setShowAddUnitPicker,
    setShowCopyModal,
    setShowSemesterModal,
    setTab,
    tab,
  } = ctx;
  return (
    <>
          {tab === 'prep' && (
            <div className="space-y-5">
              {/* 顶部横条：课堂计划与本节单元（替代原左栏，消除左侧空白） */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#EFF3F8]/65 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-[#0F172A]">备课 · {currentClass?.name}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSemesterModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B286B] cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      按课标一键导入整学期计划
                    </button>
                    <a
                      href={buildDownloadUrl(`/api/v1/exports/syllabus?template_id=${selectedTemplateId}&class_id=${selectedClassId}`, 'teacher')}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <Printer className="h-3.5 w-3.5 text-[#EA5B18]" />
                      导出校本教学大纲
                    </a>
                    <span
                      className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-mono text-[#0E3386] border border-[#E2E8F0]"
                      title="本次进入备课页的计时（用于统计平均备课时长指标）"
                    >
                      <Clock className="h-3 w-3" />
                      备课 {Math.floor(prepElapsedS / 60)}:{String(prepElapsedS % 60).padStart(2, '0')}
                    </span>
                  </div>
                </div>

                <div className="grid gap-3 lg:grid-cols-12">
                  <div className="flex flex-col gap-1 lg:col-span-4">
                    <label className="text-xs font-bold text-[#475569]">课堂计划</label>
                <Select
                  value={editingPlanId ?? '__new__'}
                  onValueChange={(next) => {
                    if (next === '__new__') {
                      setEditingPlanId(undefined);
                      setPlanTitle(`第 ${plans.length + 1} 课 · 新课堂计划`);
                      setPlanUnits([]);
                      setActivePlanUnitIdx(0);
                    } else {
                      const found = plans.find((p) => p.plan_id === next);
                      if (found) {
                        setEditingPlanId(found.plan_id);
                        setPlanTitle(found.title);
                        setPlanUnits(found.units);
                        setActivePlanUnitIdx(0);
                      }
                    }
                  }}
                >
                  <SelectTrigger className="w-full yq-panel px-3 py-2 text-sm font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {plans.map((p) => (
                      <SelectItem key={p.plan_id} value={p.plan_id}>{p.title}</SelectItem>
                    ))}
                    <SelectItem value="__new__">+ 新建空白课堂计划</SelectItem>
                  </SelectContent>
                </Select>
                  </div>

                  <div className="flex flex-col gap-1 lg:col-span-3">
                    <label className="text-xs font-bold text-[#475569]">计划名称</label>
                <input
                  value={planTitle}
                  onChange={(e) => setPlanTitle(e.target.value)}
                  className="w-full yq-panel px-3 py-2 text-sm font-semibold"
                  placeholder="课堂计划名称"
                />
                  </div>

                  <div className="flex flex-col gap-1 lg:col-span-5">
                    <label className="text-xs font-bold text-[#475569]">本节单元（一般 1 个，最多 2 个）</label>
                    <div className="flex flex-wrap items-stretch gap-2">
                  {planUnits.map((pu, idx) => {
                    const meta = prepCatalogPool.find((x) => x.unit_id === pu.unit_id);
                    return (
                      <div
                        key={`${pu.unit_id}-${idx}`}
                        onClick={() => setActivePlanUnitIdx(idx)}
                        className={`flex min-w-[200px] flex-1 items-center justify-between rounded-xl border-2 p-3 cursor-pointer ${
                          activePlanUnitIdx === idx
                            ? 'border-[#0E3386] bg-white shadow-sm ring-2 ring-[#0E3386]/15'
                            : 'border-[#E2E8F0] bg-white/70 hover:bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center text-sm font-extrabold text-[#0F172A]">
                            <span className="w-5 shrink-0">{idx === 0 ? '①' : '②'}</span>
                            <span className="truncate">{meta?.title ?? pu.unit_id}</span>
                          </div>
                          <div className="mt-0.5 pl-5 text-xs text-[#475569]">
                            第 {pu.level} 档 · 开放 {pu.allowed_blocks.length} 块积木 · {pu.open_params.length} 个参数
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`移除单元 ${meta?.title ?? pu.unit_id}`}
                          title="从本节计划中移除"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPlanUnits((prev) => prev.filter((_, i) => i !== idx));
                            setActivePlanUnitIdx(0);
                          }}
                          className="text-xs text-[#94A3B8] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                  {planUnits.length < 2 && (
                    <button
                      type="button"
                      onClick={() => setShowAddUnitPicker(true)}
                      className="min-w-[150px] flex-1 rounded-xl border-2 border-dashed border-[#B8B4A8] bg-white/50 py-3 text-sm font-bold text-[#475569] hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
                    >
                      + 添加单元
                    </button>
                  )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 设置区：选中单元的难度档、开放积木、参数上下限、Python 与校园专属场景（W09），全宽 */}
              <div>
                {planUnits[activePlanUnitIdx] ? (
                  (() => {
                    const pu = planUnits[activePlanUnitIdx];
                    const meta = prepCatalogPool.find((x) => x.unit_id === pu.unit_id);
                    const robotKind = meta ? getRobotSpec(meta.model_id).kind : 'quadruped';
                    const maxParams = maxOpenParamsForLevel(pu.level);

                    const updatePu = (patch: Partial<LessonPlanUnitConfig>) => {
                      setPlanUnits((prev) => prev.map((it, i) => (i === activePlanUnitIdx ? { ...it, ...patch } : it)));
                    };

                    return (
                      <div className="space-y-6 rounded-2xl border border-[#E2E8F0] bg-white p-6">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                          <div className="flex items-start gap-3">
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EAEFFA] text-[#0E3386]">
                              <Settings className="h-6 w-6" />
                            </span>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-xl font-black text-[#0F172A]">{meta?.title ?? pu.unit_id}</h2>
                                <span className="rounded-md bg-[#EFF3F8] px-2 py-0.5 text-xs font-bold text-[#475569]">设置</span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                                <span className="inline-flex items-center gap-1">
                                  <Compass className="h-3.5 w-3.5 text-[#94A3B8]" />
                                  {meta?.scene_name}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Puzzle className="h-3.5 w-3.5 text-[#94A3B8]" />
                                  {meta ? getRobotSpec(meta.model_id).name : ''}
                                </span>
                              </div>
                            </div>
                          </div>
                          {meta && (
                            <button
                              type="button"
                              onClick={() => {
                                const mp = maxOpenParamsForLevel(meta.levels.default);
                                updatePu({
                                  level: meta.levels.default,
                                  allowed_blocks: meta.whitelist ? [...meta.whitelist] : ['start_task', 'goto'],
                                  open_params: (meta.params ?? []).slice(0, mp).map((p) => ({ ...p })),
                                  enable_python_view: meta.levels.default >= 3,
                                  override_scene_id: null,
                                });
                                notify('已恢复该单元推荐默认配置', 'info');
                              }}
                              className="yq-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                              恢复默认
                            </button>
                          )}
                        </div>

                        {/* 难度档 */}
                        <div>
                          <div className="mb-2.5 flex items-center gap-2">
                            <span className="h-4 w-1 rounded-full bg-[#0E3386]" />
                            <span className="text-sm font-bold text-[#0F172A]">难度档</span>
                          </div>
                          <div className="max-w-full overflow-x-auto pb-0.5">
                            <RubberSegment
                              aria-label="课程难度档"
                              value={String(pu.level)}
                              onChange={(v) => {
                                const lv = Number(v) as DifficultyLevel;
                                const mp = maxOpenParamsForLevel(lv);
                                const wl = meta?.whitelist ?? [];
                                const filteredBlocks = pu.allowed_blocks.filter((bt) => {
                                  const def = BLOCK_CATALOG[bt as keyof typeof BLOCK_CATALOG];
                                  if (!def) return true;
                                  return def.minLevel <= lv || wl.includes(bt);
                                });
                                updatePu({
                                  level: lv,
                                  allowed_blocks: filteredBlocks,
                                  open_params: pu.open_params.slice(0, mp),
                                  enable_python_view: lv >= 3 ? true : lv >= 2 ? pu.enable_python_view : false,
                                  weight_ranges:
                                    lv === 4
                                      ? { 完成: { min: 0.3, max: 0.8, default: 0.6 }, 用时: { min: 0.1, max: 0.5, default: 0.2 }, 无碰撞: { min: 0.1, max: 0.5, default: 0.2 } }
                                      : undefined,
                                });
                              }}
                              items={([1, 2, 3, 4] as const).map((lv) => ({
                                value: String(lv),
                                label: `${LEVEL_LABELS[lv].title}（${LEVEL_LABELS[lv].grades}）`,
                              }))}
                              size="md"
                              radius={999}
                              inset={3}
                              trackColor="#EFF3F8"
                              thumbColor="#0E3386"
                              textColor="#334155"
                              activeTextColor="#FFFFFF"
                            />
                          </div>
                          <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-[#F5F8FF] px-2.5 py-1.5 text-xs font-medium text-[#0E3386]">
                            <Info className="h-3.5 w-3.5 shrink-0" />
                            {LEVEL_LABELS[pu.level].summary}
                          </p>
                        </div>

                        {/* 开放的积木（按类别勾选，仅列本机型与单元可用） */}
                        <div>
                          <div className="mb-2.5 flex items-center gap-2">
                            <span className="h-4 w-1 rounded-full bg-[#0E3386]" />
                            <span className="text-sm font-bold text-[#0F172A]">开放的积木</span>
                          </div>
                          <div className="space-y-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-4">
                            {CAT_ORDER.map((cat) => {
                              const items = Object.values(BLOCK_CATALOG).filter(
                                (b) =>
                                  b.category === cat &&
                                  !b.isConditionOnly &&
                                  (b.robots === 'all' || b.robots.includes(robotKind)) &&
                                  (b.minLevel <= pu.level || (meta?.whitelist ?? []).includes(b.type)),
                              );
                              if (items.length === 0) return null;
                              return (
                                <div key={cat} className="flex items-start gap-3">
                                  <span className="mt-0.5 inline-flex w-14 shrink-0 items-center justify-center rounded-md bg-[#EAEFFA] px-1 py-1 text-xs font-extrabold text-[#0E3386]">
                                    {BLOCK_CATEGORIES[cat].label}
                                  </span>
                                  <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-2">
                                  {items.map((b) => {
                                    const checked = pu.allowed_blocks.includes(b.type);
                                    return (
                                      <label key={b.type} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          className="h-4 w-4 accent-[#0E3386]"
                                          checked={checked}
                                          onChange={(e) => {
                                            const next = e.target.checked
                                              ? [...pu.allowed_blocks, b.type]
                                              : pu.allowed_blocks.filter((x) => x !== b.type);
                                            updatePu({ allowed_blocks: next });
                                          }}
                                        />
                                        {b.label}
                                      </label>
                                    );
                                  })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* 参数范围设置（上下限不超单元规定，数量受难度档控制 TE-08） */}
                        <div>
                          <div className="mb-2.5 flex items-center justify-between gap-3">
                            <span className="flex items-center gap-2">
                              <span className="h-4 w-1 rounded-full bg-[#0E3386]" />
                              <span className="text-sm font-bold text-[#0F172A]">开放参数与范围</span>
                            </span>
                            <span className="shrink-0 rounded-full bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569]">
                              本档最多开放 {maxParams >= 99 ? '不限' : `${maxParams} 个`}（已开 {pu.open_params.length} 个）
                            </span>
                          </div>
                          <div className="space-y-3">
                            {(meta?.params ?? []).map((orig) => {
                              const open = pu.open_params.find((x) => x.name === orig.name);
                              const label = orig.label ?? (orig.name === 'speed' ? '速度' : orig.name === 'safety_distance' ? '安全距离' : orig.name === 'grasp_height_cm' ? '抓取高度' : orig.name);
                              return (
                                <div key={orig.name} className="rounded-xl border border-[#E2E8F0] p-3.5">
                                  <div className="flex items-center justify-between gap-3">
                                    <label className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] cursor-pointer">
                                      <input
                                        type="checkbox"
                                        className="h-4 w-4 accent-[#0E3386]"
                                        checked={Boolean(open)}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            if (pu.open_params.length >= maxParams) {
                                              notify(`第 ${pu.level} 档最多同时开放 ${maxParams} 个参数`, 'warn');
                                              return;
                                            }
                                            updatePu({ open_params: [...pu.open_params, { ...orig }] });
                                          } else {
                                            updatePu({ open_params: pu.open_params.filter((x) => x.name !== orig.name) });
                                          }
                                        }}
                                      />
                                      {label}
                                      <span className="text-xs font-medium text-[#94A3B8]">
                                        单元允许 {orig.min}–{orig.max} {orig.unit}
                                      </span>
                                    </label>
                                    {open && (
                                      <span className="shrink-0 rounded-md bg-[#EAEFFA] px-2.5 py-1 text-sm font-extrabold text-[#0E3386]">
                                        {open.min} 至 {open.max} {open.unit}
                                      </span>
                                    )}
                                  </div>
                                  {open && (
                                    <div className="mt-3 space-y-2.5 text-xs">
                                      {/* 区间可视化高亮条 */}
                                      <div className="relative h-2 w-full overflow-hidden rounded-full bg-[#EFF3F8]">
                                        <div
                                          className="absolute inset-y-0 rounded-full bg-[#0E3386]"
                                          style={{
                                            left: `${((open.min - orig.min) / Math.max(0.001, orig.max - orig.min)) * 100}%`,
                                            right: `${((orig.max - open.max) / Math.max(0.001, orig.max - orig.min)) * 100}%`,
                                          }}
                                        />
                                      </div>
                                      <div className="grid gap-3 sm:grid-cols-2">
                                        <div>
                                          <span className="text-[#475569]">下限：{open.min} {open.unit}</span>
                                          <input
                                            type="range"
                                            min={orig.min}
                                            max={open.max}
                                            step={orig.step}
                                            value={open.min}
                                            onChange={(e) => {
                                              const v = Number(e.target.value);
                                              updatePu({
                                                open_params: pu.open_params.map((x) =>
                                                  x.name === orig.name ? { ...x, min: v, default: Math.max(v, x.default) } : x,
                                                ),
                                              });
                                            }}
                                            className="yq-slider mt-1 w-full"
                                          />
                                        </div>
                                        <div>
                                          <span className="text-[#475569]">上限：{open.max} {open.unit}</span>
                                          <input
                                            type="range"
                                            min={open.min}
                                            max={orig.max}
                                            step={orig.step}
                                            value={open.max}
                                            onChange={(e) => {
                                              const v = Number(e.target.value);
                                              updatePu({
                                                open_params: pu.open_params.map((x) =>
                                                  x.name === orig.name ? { ...x, max: v, default: Math.min(v, x.default) } : x,
                                                ),
                                              });
                                            }}
                                            className="yq-slider mt-1 w-full"
                                          />
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* P1 增强项：Python 对照视图 + 校园专属场景切换（CL-09） */}
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label
                            className={`flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] p-3 text-sm font-semibold ${
                              pu.level >= 3 ? 'cursor-pointer bg-white' : 'bg-[#F8FAFC] opacity-55'
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-[#0E3386]"
                              disabled={pu.level < 2}
                              checked={Boolean(pu.enable_python_view)}
                              onChange={(e) => updatePu({ enable_python_view: e.target.checked })}
                            />
                            <div>
                              <div>开启 Python 代码对照</div>
                              <div className="text-xs font-normal text-[#475569]">支持第 2–4 档单元，选中或运行积木时同步高亮对应 Python 语句</div>
                            </div>
                          </label>

                          <div className="rounded-xl border border-[#E2E8F0] p-3 text-sm">
                            <div className="font-semibold flex items-center gap-1">
                              <Sparkles className="h-3.5 w-3.5 text-[#EA5B18]" />
                              教学场景切换（支持本校专属场景）
                            </div>
                            <Select
                              value={pu.override_scene_id ?? ''}
                              onValueChange={async (next) => {
                                const target = next || null;
                                if (target) {
                                  const chk = await apiRequest<{ compatible: boolean; missing: string[] }>(
                                    `/api/v1/curriculum/check-scene-switch?unit_id=${pu.unit_id}&target_scene_id=${target}`,
                                    { role: 'teacher' },
                                  );
                                  if (!chk.compatible) {
                                    notify(`无法切换：定制场景缺少点位 ${chk.missing.join('、')}`, 'warn');
                                    return;
                                  }
                                }
                                updatePu({ override_scene_id: target });
                                notify(target ? '已切换为本校专属场景' : '已恢复标准场景');
                              }}
                            >
                              <SelectTrigger className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="">使用标准场景（{meta?.scene_name}）</SelectItem>
                                {customScenes.map((cs) => (
                                  <SelectItem key={cs.scene_id} value={cs.scene_id} disabled={!cs.authorized}>
                                    {cs.name} {cs.authorized ? '' : '（未开通）'}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        {/* 底部操作按钮（对应线框图 W09） */}
                        <div className="yq-btn-group flex flex-wrap items-center gap-3 border-t border-[#EFF3F8] pt-4">
                          <button
                            type="button"
                            onClick={() => void openStudentPreview(pu.unit_id, pu)}
                            className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] px-5 py-2.5 text-sm font-bold hover:bg-[#EFF3F8] cursor-pointer"
                          >
                            <Eye className="h-4 w-4" />
                            预览
                          </button>
                          <button
                            type="button"
                            onClick={() => void saveCurrentPlan()}
                            className="yq-btn-secondary rounded-xl bg-[#252C34] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#EA5B18] cursor-pointer"
                          >
                            保存课堂计划
                          </button>
                          {editingPlanId && (
                            <button
                              type="button"
                              onClick={() => {
                                const other = normalClasses.find((c) => c.class_id !== selectedClassId);
                                setCopyTargetClassId(other?.class_id ?? selectedClassId);
                                setShowCopyModal(true);
                              }}
                              className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                            >
                              <Copy className="h-4 w-4" />
                              复制到其他班
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              const pid = await saveCurrentPlan();
                              if (!pid) return;
                              try {
                                await apiRequest('/api/v1/sessions/start', {
                                  method: 'POST',
                                  role: 'teacher',
                                  body: { class_id: selectedClassId, plan_id: pid },
                                });
                                await loadActiveSession();
                                setTab('classroom');
                                notify('已开课！学生机将自动出现开始页面');
                              } catch (error) {
                                notify(error instanceof Error ? error.message : '开课失败', 'warn');
                              }
                            }}
                            className="yq-btn-primary ml-auto inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            保存并立即开课
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="flex h-64 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                    <p className="text-base font-bold">当前课堂计划还没有单元</p>
                    <button
                      type="button"
                      onClick={() => setShowAddUnitPicker(true)}
                      className="mt-3 rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                    >
                      + 从已开通课程库选择单元
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
    </>
  );
};
