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
const SimViewport3D = React.lazy(() => import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })));


export const TeacherModals: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const {
    activeSession,
    addUnitToPrep,
    classes,
    copyTargetClassId,
    currentClass,
    docModal,
    editingPlanId,
    fullscreenReplay,
    handleTeacherAuthErr,
    importingSemester,
    loadActiveSession,
    loadClasses,
    loadPlans,
    modalPlans,
    newClassGrade,
    newClassModal,
    newClassName,
    normalClasses,
    notify,
    plans,
    prepCatalogPool,
    projectionSim,
    replayData,
    replayPlaying,
    replayT,
    replayTRef,
    selectedClassId,
    selectedTemplateId,
    semesterTemplates,
    sendControl,
    setCopyTargetClassId,
    setDocModal,
    setEditingPlanId,
    setFullscreenReplay,
    setImportingSemester,
    setNewClassGrade,
    setNewClassModal,
    setNewClassName,
    setPlanTitle,
    setPlanUnits,
    setReplayPlaying,
    setReplayT,
    setSelectedClassId,
    setSelectedTemplateId,
    setShowAddUnitPicker,
    setShowClearAllModal,
    setShowCopyModal,
    setShowSemesterModal,
    setShowStartClassModal,
    setShowTempSeatModal,
    setStartClassId,
    setStartPlanId,
    showAddUnitPicker,
    showClearAllModal,
    showCopyModal,
    showSemesterModal,
    showStartClassModal,
    showTempSeatModal,
    startClassId,
    startPlanId,
    students,
    tempSeatStudents,
  } = ctx;
  return (
    <>
      {fullscreenReplay && replayData && projectionSim && (
        <div className="yq-fade-in fixed inset-0 z-50 flex flex-col bg-[#16202A] p-5 text-white">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="rounded-lg bg-[#EA5B18] px-3 py-1 text-sm font-black">
                {String(replayData.seat_no).padStart(2, '0')} 号座位
              </span>
              <span className="text-xl font-black">{replayData.display_names.join('　')}</span>
              <span className="text-sm text-slate-300">
                {replayData.task.title} · 判定：{tOutcome(projectionSim.outcome)} · 用时 {projectionSim.durationS} 秒
              </span>
            </div>
            <button
              type="button"
              onClick={() => setFullscreenReplay(false)}
              className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-4 py-2 text-sm font-bold hover:bg-white/25 cursor-pointer"
            >
              <X className="h-4 w-4" />
              退出全屏投影
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <React.Suspense
              fallback={
                <div className="flex h-full items-center justify-center rounded-2xl bg-slate-900/60 text-sm font-semibold text-slate-300">
                  正在载入 3D 投屏视口...
                </div>
              }
            >
              <SimViewport3D
                scene={replayData.scene}
                taskAnchors={replayData.task.scene.anchors}
                modelId={replayData.task.robot.model_id}
                frames={projectionSim.frames}
                currentTime={replayT}
                liveTimeRef={replayTRef}
                totalDurationS={projectionSim.durationS}
                isPlaying={replayPlaying}
                collisionPos={projectionSim.collisionPos}
              />
            </React.Suspense>
          </div>
          <div className="mt-3 flex items-center gap-4">
            <button
              type="button"
              onClick={() => setReplayPlaying((p) => !p)}
              className="rounded-xl bg-white px-5 py-2 text-sm font-bold text-[#0F172A] cursor-pointer"
            >
              {replayPlaying ? '暂停' : '播放'}
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(1, projectionSim.durationS)}
              step={0.1}
              value={replayT}
              onChange={(e) => {
                setReplayPlaying(false);
                setReplayT(Number(e.target.value));
              }}
              className="yq-slider flex-1"
            />
            <span className="font-mono text-sm">
              {replayT.toFixed(1)}s / {projectionSim.durationS.toFixed(1)}s
            </span>
          </div>
        </div>
      )}

      {/* 全班清空二次确认弹窗 */}
      {showClearAllModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-black text-[#9A3412]">确认清空全班编辑区？</h3>
            <p className="mt-2 text-sm text-[#475569]">
              清空前系统会自动为每个座位保存一份作品快照（可在过程记录与投屏栏中追溯找回），然后恢复为单元初始积木。
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowClearAllModal(false)} className="yq-btn-secondary cursor-pointer">
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowClearAllModal(false);
                  void sendControl('clear_all', { confirmed: true });
                }}
                className="yq-btn-danger cursor-pointer"
              >
                确认自动快照并清空
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 临时调座与缺勤弹窗 */}
      {showTempSeatModal && activeSession && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">本节课临时缺勤标记</h3>
              <button type="button" onClick={() => setShowTempSeatModal(false)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <p className="mt-1 text-xs text-[#475569]">仅影响本节课的作品归档与看板显示，不改动班级固定座次表。</p>
            <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto">
              {(tempSeatStudents.length > 0 ? tempSeatStudents : students).map((st) => {
                const isAbs = activeSession.absent_nos.includes(st.student_no);
                return (
                  <label key={st.student_no} className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm hover:border-[#0E3386]/40 cursor-pointer">
                    <span><strong>{st.name}</strong> <span className="font-mono text-xs text-[#616E7C]">{st.student_no}</span></span>
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <input
                        type="checkbox"
                        checked={isAbs}
                        onChange={(e) => void sendControl('toggle_absent', { student_no: st.student_no, absent: e.target.checked })}
                        className="h-4 w-4 accent-[#0E3386]"
                      />
                      缺勤
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 新建班级弹窗 */}
      {newClassModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-black text-[#0F172A]">新建班级</h3>
            <div className="mt-3 space-y-3">
              <input value={newClassName} onChange={(e) => setNewClassName(e.target.value)} placeholder="班级名称（如 四年级（1）班）" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-sm outline-none focus:border-[#0E3386] focus:bg-white" />
              <Select value={newClassGrade} onValueChange={setNewClassGrade}>
                <SelectTrigger className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {['三年级', '四年级', '五年级', '六年级', '初一', '初二', '高一', '高二'].map((g) => (
                    <SelectItem key={g} value={g}>{g}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setNewClassModal(false)} className="yq-btn-secondary cursor-pointer">取消</button>
              <button
                type="button"
                onClick={async () => {
                  if (!newClassName.trim()) return;
                  const r = await apiRequest<{ class_id: string }>('/api/v1/classes', {
                    method: 'POST',
                    role: 'teacher',
                    body: { name: newClassName.trim(), grade: newClassGrade },
                  });
                  setNewClassModal(false);
                  setNewClassName('');
                  await loadClasses();
                  setSelectedClassId(r.class_id);
                  notify('班级已创建');
                }}
                className="yq-btn-primary cursor-pointer"
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 备课添加单元选择器 */}
      {showAddUnitPicker && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in flex max-h-[80vh] w-full max-w-2xl flex-col rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="text-lg font-black text-[#0F172A]">选择已开通单元加入备课</h3>
              <button type="button" onClick={() => setShowAddUnitPicker(false)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-3 grid gap-2.5 overflow-y-auto sm:grid-cols-2">
              {prepCatalogPool.filter((u) => u.authorized).map((u) => (
                <button
                  key={u.unit_id}
                  type="button"
                  onClick={() => addUnitToPrep(u)}
                  className="yq-panel yq-panel-hover p-3 text-left hover:border-[#0E3386] cursor-pointer"
                >
                  <div className="font-bold text-[#0F172A]">{u.title}</div>
                  <div className="text-xs text-[#475569]">{u.scene_name} · {getRobotSpec(u.model_id).shortName} · 第 {u.levels.default} 档</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 复制课堂计划到其他班 */}
      {showCopyModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-black text-[#0F172A]">复制课堂计划到其他班</h3>
            <Select value={copyTargetClassId} onValueChange={setCopyTargetClassId}>
              <SelectTrigger className="mt-3 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {normalClasses.map((c) => <SelectItem key={c.class_id} value={c.class_id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCopyModal(false)} className="yq-btn-secondary cursor-pointer">取消</button>
              <button
                type="button"
                onClick={async () => {
                  await apiRequest(`/api/v1/lesson-plans/${editingPlanId}/copy`, {
                    method: 'POST',
                    role: 'teacher',
                    body: { target_class_id: copyTargetClassId },
                  });
                  setShowCopyModal(false);
                  notify('已复制到目标班级');
                }}
                className="yq-btn-primary cursor-pointer"
              >
                复制
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 选择班级开课弹窗 */}
      {showStartClassModal && (() => {
        const classPlans = modalPlans.filter((p) => p.class_id === startClassId);
        const listForPicker = classPlans.length > 0 ? classPlans : modalPlans;
        return (
          <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
            <div
              role="dialog"
              aria-modal="true"
              aria-label="开课设置"
              className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl"
            >
              <h3 className="text-lg font-black text-[#0F172A]">开课设置</h3>
              <div className="mt-3 space-y-3">
                <div>
                  <label className="text-xs font-bold text-[#475569]">选择班级</label>
                  <Select
                    value={startClassId}
                    onValueChange={(nextCid) => {
                      setStartClassId(nextCid);
                      const matched = modalPlans.filter((p) => p.class_id === nextCid);
                      setStartPlanId((matched[0] ?? modalPlans[0])?.plan_id ?? '');
                    }}
                  >
                    <SelectTrigger className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {classes.filter((c) => !c.archived).map((c) => <SelectItem key={c.class_id} value={c.class_id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs font-bold text-[#475569]">
                    选择课堂计划{classPlans.length === 0 && modalPlans.length > 0 ? '（本班暂无专属计划，显示全部可用计划）' : ''}
                  </label>
                  <Select value={startPlanId} onValueChange={setStartPlanId}>
                    <SelectTrigger className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {listForPicker.length === 0 && <SelectItem value="">暂无可用课堂计划，请先在「备课」中创建</SelectItem>}
                      {listForPicker.map((p) => <SelectItem key={p.plan_id} value={p.plan_id}>{p.title}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={() => setShowStartClassModal(false)} className="yq-btn-secondary cursor-pointer">取消</button>
                <button
                  type="button"
                  disabled={!startClassId || !startPlanId}
                  onClick={async () => {
                    try {
                      const r = await apiRequest<{ class_code: string }>('/api/v1/sessions/start', {
                        method: 'POST',
                        role: 'teacher',
                        body: { class_id: startClassId, plan_id: startPlanId },
                      });
                      setShowStartClassModal(false);
                      await loadActiveSession();
                      notify(`开课成功！班级码：${r.class_code}`);
                    } catch (err) {
                      if (!handleTeacherAuthErr(err)) notify(err instanceof Error ? err.message : '开课失败', 'warn');
                    }
                  }}
                  className="yq-btn-primary disabled:opacity-40 cursor-pointer"
                >
                  立即开课
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* PRD V2.3 TE-21：新课标 & 广东“2+1”一键学期套餐弹窗 */}
      {showSemesterModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in flex max-h-[86vh] w-full max-w-3xl flex-col rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h3 className="text-lg font-black text-[#0F172A]">导入整学期教学计划</h3>
                <p className="mt-0.5 text-xs text-[#475569]">目标班级：{currentClass?.name ?? selectedClassId} · 导入后生成 10 节课时计划，可导出教学大纲</p>
              </div>
              <button type="button" onClick={() => setShowSemesterModal(false)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {semesterTemplates.map((tpl) => {
                const active = selectedTemplateId === tpl.template_id;
                return (
                  <button
                    key={tpl.template_id}
                    type="button"
                    onClick={() => setSelectedTemplateId(tpl.template_id)}
                    className={`rounded-2xl border-2 p-3.5 text-left transition cursor-pointer ${
                      active ? 'border-[#0E3386] bg-[#EAEFFA]/60' : 'border-[#E2E8F0] bg-white hover:border-[#0E3386]/40'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#EA5B18]">{tpl.grade_band} · {tpl.total_lessons} 课时</div>
                    <div className="mt-1 text-sm font-black text-[#0F172A]">{tpl.title}</div>
                    <div className="mt-1 text-[11px] leading-relaxed text-[#475569]">{tpl.description}</div>
                  </button>
                );
              })}
            </div>
            {(() => {
              const cur = semesterTemplates.find((t) => t.template_id === selectedTemplateId);
              if (!cur) return null;
              return (
                <div className="mt-4 flex-1 overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                  <div className="mb-2 font-bold text-[#0E3386]">对标政策：{cur.policy_alignment}</div>
                  <div className="divide-y divide-[#E2E8F0]">
                    {cur.lessons.map((l) => (
                      <div key={l.lesson_no} className="flex items-center justify-between gap-2 py-1.5">
                        <span className="font-bold text-[#0F172A]">{l.title}</span>
                        <span className="shrink-0 text-[#475569]">
                          {l.focus_point}
                          {l.enable_python_view ? ' · Python 对照' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-4">
              <div className="flex gap-2">
                <a
                  href={buildDownloadUrl(`/api/v1/exports/syllabus?template_id=${selectedTemplateId}&class_id=${selectedClassId}&format=html`, 'teacher')}
                  target="_blank"
                  rel="noreferrer"
                  className="yq-btn-secondary inline-flex items-center gap-1 text-xs font-bold"
                >
                  <Printer className="h-3.5 w-3.5" />
                  打印 PDF 大纲
                </a>
                <a
                  href={buildDownloadUrl(`/api/v1/exports/syllabus?template_id=${selectedTemplateId}&class_id=${selectedClassId}&format=doc`, 'teacher')}
                  className="yq-btn-secondary inline-flex items-center gap-1 text-xs font-bold"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出 Word (.doc) 大纲
                </a>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowSemesterModal(false)} className="yq-btn-secondary cursor-pointer">
                  取消
                </button>
                <button
                  type="button"
                  disabled={importingSemester}
                  onClick={async () => {
                    setImportingSemester(true);
                    try {
                      const r = await apiRequest<{ imported_count: number; template: { title: string } }>('/api/v1/lesson-plans/import-semester', {
                        method: 'POST',
                        role: 'teacher',
                        body: { class_id: selectedClassId, template_id: selectedTemplateId },
                      });
                      const list = await loadPlans(selectedClassId);
                      if (list[0]) {
                        setEditingPlanId(list[0].plan_id);
                        setPlanTitle(list[0].title);
                        setPlanUnits(list[0].units);
                      }
                      setShowSemesterModal(false);
                      notify(`已一键导入「${r.template.title}」（共 ${r.imported_count} 课时）`);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : '导入学期计划失败', 'warn');
                    } finally {
                      setImportingSemester(false);
                    }
                  }}
                  className="yq-btn-primary cursor-pointer"
                >
                  {importingSemester ? '正在导入…' : '一键导入 10 课时到本班'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {docModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in flex max-h-[80vh] w-full max-w-xl flex-col rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="text-lg font-black text-[#0F172A]">{docModal.title}</h3>
              <button type="button" onClick={() => setDocModal(null)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <pre className="mt-4 flex-1 overflow-y-auto whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#0F172A]">
              {docModal.content}
            </pre>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([docModal.content], { type: 'text/markdown;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${docModal.title}.md`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="yq-btn-secondary inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                导出文件
              </button>
              <button type="button" onClick={() => setDocModal(null)} className="yq-btn-primary cursor-pointer">
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
