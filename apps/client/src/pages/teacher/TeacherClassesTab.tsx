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


export const TeacherClassesTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const {
    addStudName,
    addStudNo,
    classSubTab,
    classes,
    currentClass,
    displayMode,
    dragOverSeat,
    draggingStudentNo,
    handleUploadRoster,
    importErrors,
    loadClasses,
    loadRoster,
    moveStudentToSeat,
    normalClasses,
    notify,
    portfolio,
    rosterFileRef,
    seatCap,
    seatMap,
    selectedClassId,
    setAddStudName,
    setAddStudNo,
    setClassSubTab,
    setConfirmState,
    setDisplayMode,
    setDragOverSeat,
    setDraggingStudentNo,
    setEditingPlanId,
    setImportErrors,
    setNewClassModal,
    setPfStudentNo,
    setSelectedClassId,
    setTab,
    studentByNo,
    students,
    tab,
    unseatedStudents,
  } = ctx;
  return (
    <>
          {tab === 'classes' && (
            <div className="space-y-4">
              <div className="border-b border-[#E2E8F0]/70 pb-3.5">
                <h1 className="text-[26px] font-black leading-none tracking-tight text-[#0F172A]">班级</h1>
              </div>
              <div className="yq-btn-group no-print flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Select
                    value={selectedClassId}
                    onValueChange={(next) => {
                      setSelectedClassId(next);
                      setEditingPlanId(undefined);
                    }}
                  >
                    <SelectTrigger className="rounded-xl border-2 border-[#E2E8F0] bg-white pr-3 pl-3.5 py-2 text-lg font-black text-[#0F172A]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {normalClasses.map((c) => (
                        <SelectItem key={c.class_id} value={c.class_id}>
                          {c.name}（{c.student_count}人）{c.archived ? ' [已归档]' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    onClick={() => setNewClassModal(true)}
                    className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    新建班级
                  </button>
                  <RubberSegment
                    aria-label="班级视图切换"
                    value={classSubTab}
                    onChange={(v) => setClassSubTab(v as 'roster' | 'seating')}
                    items={[
                      { value: 'roster', label: '花名册' },
                      { value: 'seating', label: '座次表' },
                    ]}
                    size="sm"
                    radius={999}
                    inset={3}
                    equalSlots
                    trackColor="#EFF3F8"
                    thumbColor="#0F172A"
                    textColor="#475569"
                    activeTextColor="#FFFFFF"
                  />
                </div>

                <div className="yq-btn-group flex flex-wrap items-center gap-2">
                  <input
                    ref={rosterFileRef}
                    type="file"
                    accept=".xlsx"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadRoster(f);
                      e.target.value = '';
                    }}
                  />
                  <a
                    href={buildDownloadUrl(`/api/v1/classes/${selectedClassId}/roster/template`, 'teacher')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8]"
                  >
                    <Download className="h-4 w-4" />
                    模板
                  </a>
                  <button
                    type="button"
                    disabled={currentClass?.archived}
                    onClick={() => rosterFileRef.current?.click()}
                    className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] px-3.5 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    导入花名册 (Excel)
                  </button>
                  <button
                    type="button"
                    disabled={currentClass?.archived}
                    onClick={async () => {
                      await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
                        method: 'PUT',
                        role: 'teacher',
                        body: { auto_assign: true },
                      });
                      await loadRoster(selectedClassId);
                      notify('已按学号自动排座');
                    }}
                    className="yq-btn-secondary rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm font-bold hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                  >
                    按学号排座
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-sm font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    打印
                  </button>
                  {!currentClass?.archived && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: `归档「${currentClass?.name}」？`,
                          description: '归档后将为全班学生生成本学期加密学习档案快照，班级与评价将变为只读状态（仍可随时查看与导出）。',
                          confirmLabel: '确认归档',
                          tone: 'warn',
                          onConfirm: async () => {
                            await apiRequest(`/api/v1/classes/${selectedClassId}`, {
                              method: 'PATCH',
                              role: 'teacher',
                              body: { archived: true },
                            });
                            await loadClasses();
                            await loadRoster(selectedClassId);
                            setConfirmState(null);
                            notify('班级已归档并生成学习档案快照');
                          },
                        })
                      }
                      className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#475569] hover:border-[#EA5B18] hover:text-[#9A3412] cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      学期归档
                    </button>
                  )}
                </div>
              </div>

              {/* 学生端显示方式切换（TE-04：显示姓名 / 只显示学号） */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2 text-sm">
                <span className="text-[#475569]">
                  座位号与机房电脑一一对应，每个座位可拖拽安排 <strong>1 至 2 名</strong>学生。
                </span>
                <label className="flex items-center gap-2 font-semibold text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={currentClass?.archived}
                    checked={displayMode === 'student_no'}
                    onChange={async (e) => {
                      const mode = e.target.checked ? 'student_no' : 'name';
                      setDisplayMode(mode);
                      await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
                        method: 'PUT',
                        role: 'teacher',
                        body: { display_mode: mode },
                      });
                      notify(mode === 'student_no' ? '学生端将只显示学号' : '学生端将显示学生姓名');
                    }}
                  />
                  学生端只显示学号（保护隐私）
                </label>
              </div>

              {importErrors.length > 0 && (
                <div className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] p-3 text-sm text-[#B91C1C]">
                  <div className="flex items-center justify-between font-bold">
                    <span>花名册导入有误，请核对以下行：</span>
                    <button type="button" onClick={() => setImportErrors([])} className="text-xs underline cursor-pointer">
                      关闭
                    </button>
                  </div>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {importErrors.map((e, i) => (
                      <li key={i}>{e.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {classSubTab === 'seating' ? (
                <div className="grid gap-4 lg:grid-cols-12">
                  {/* 机位网格（对应线框图 W07：5 列） */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 lg:col-span-9">
                    {Array.from({ length: seatCap }, (_, i) => i + 1).map((sno) => {
                      const nos = seatMap[sno] ?? [];
                      return (
                        <div
                          key={sno}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragOverSeat !== sno) setDragOverSeat(sno);
                          }}
                          onDragLeave={() => {
                            if (dragOverSeat === sno) setDragOverSeat(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOverSeat(null);
                            const dropped = e.dataTransfer.getData('text/plain') || draggingStudentNo;
                            if (dropped) void moveStudentToSeat(dropped, sno);
                            setDraggingStudentNo(null);
                          }}
                          className={`min-h-[96px] rounded-2xl border-2 p-3 transition ${
                            dragOverSeat === sno
                              ? 'scale-[1.02] border-[#0E3386] bg-[#EAEFFA]/80 shadow-md ring-2 ring-[#0E3386]/25'
                              : nos.length > 0
                                ? 'border-[#E2E8F0] bg-white hover:border-[#0E3386]'
                                : 'border-dashed border-[#E2E8F0] bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-bold text-[#475569]">
                            <span className="font-mono text-sm text-[#0F172A]">{String(sno).padStart(2, '0')}</span>
                            <span>{nos.length}/2</span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {nos.length === 0 ? (
                              <span className="text-sm text-[#94A3B8]">空</span>
                            ) : (
                              nos.map((no) => (
                                <span
                                  key={no}
                                  draggable={!currentClass?.archived}
                                  onDragStart={(e) => {
                                    setDraggingStudentNo(no);
                                    e.dataTransfer.setData('text/plain', no);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#EAEFFA] px-2.5 py-0.5 text-sm font-bold text-[#0E3386] cursor-grab"
                                >
                                  {displayMode === 'student_no' ? no : (studentByNo.get(no)?.name ?? no)}
                                  {!currentClass?.archived && (
                                    <button
                                      type="button"
                                      onClick={() => void moveStudentToSeat(no, null)}
                                      className="no-print text-[#475569] hover:text-[#B91C1C] cursor-pointer"
                                      title="移出座位"
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* 右侧未排座学生拖拽池（对应线框图 W07：未排座 2 人） */}
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const dropped = e.dataTransfer.getData('text/plain') || draggingStudentNo;
                      if (dropped) void moveStudentToSeat(dropped, null);
                      setDraggingStudentNo(null);
                    }}
                    className="no-print rounded-2xl border border-[#E2E8F0] bg-[#EFF3F8]/75 p-4 lg:col-span-3"
                  >
                    <div className="text-sm font-extrabold text-[#0F172A]">
                      未排座 {unseatedStudents.length} 人
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">拖到左侧座位卡片，或点击快速填入空座</p>
                    <div className="mt-3 flex flex-col gap-2">
                      {unseatedStudents.map((st) => (
                        <div
                          key={st.student_no}
                          draggable={!currentClass?.archived}
                          onDragStart={(e) => {
                            setDraggingStudentNo(st.student_no);
                            e.dataTransfer.setData('text/plain', st.student_no);
                          }}
                          className="flex items-center justify-between rounded-full border border-[#E2E8F0] bg-white px-3.5 py-2 text-sm font-bold text-[#0F172A] shadow-2xs cursor-grab hover:border-[#0E3386]"
                        >
                          <span>{st.name}</span>
                          {!currentClass?.archived && (
                            <button
                              type="button"
                              onClick={() => {
                                const empty = Array.from({ length: seatCap }, (_, i) => i + 1).find(
                                  (s) => (seatMap[s]?.length ?? 0) === 0,
                                ) ?? Array.from({ length: seatCap }, (_, i) => i + 1).find(
                                  (s) => (seatMap[s]?.length ?? 0) < 2,
                                );
                                if (empty) void moveStudentToSeat(st.student_no, empty);
                              }}
                              className="text-xs font-semibold text-[#0E3386] hover:underline cursor-pointer"
                            >
                              入空座
                            </button>
                          )}
                        </div>
                      ))}
                      {unseatedStudents.length === 0 && (
                        <div className="rounded-xl bg-white/70 p-4 text-center text-xs text-[#475569]">
                          全班同学均已排座
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                /* 花名册手工增删表（TE-03） */
                <div className="space-y-4">
                  {!currentClass?.archived && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <input
                        value={addStudNo}
                        onChange={(e) => setAddStudNo(e.target.value)}
                        placeholder="学号（本校唯一）"
                        className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm"
                      />
                      <input
                        value={addStudName}
                        onChange={(e) => setAddStudName(e.target.value)}
                        placeholder="学生姓名"
                        className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/v1/classes/${selectedClassId}/students`, {
                              method: 'POST',
                              role: 'teacher',
                              body: { student_no: addStudNo, name: addStudName },
                            });
                            setAddStudNo('');
                            setAddStudName('');
                            await loadRoster(selectedClassId);
                            await loadClasses();
                            notify('已添加学生');
                          } catch (err) {
                            notify(err instanceof Error ? err.message : '添加失败', 'warn');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#EA5B18] px-4 py-1.5 text-sm font-bold text-white cursor-pointer"
                      >
                        <UserPlus className="h-4 w-4" />
                        手工新增
                      </button>
                    </div>
                  )}
                  <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#EFF3F8] text-[#334155]">
                        <tr>
                          <th scope="col" className="px-4 py-2.5">学号</th>
                          <th scope="col" className="px-4 py-2.5">姓名（加密存储）</th>
                          <th scope="col" className="px-4 py-2.5">当前座位</th>
                          <th scope="col" className="px-4 py-2.5 text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFF3F8]">
                        {students.map((s) => {
                          const seatEntry = Object.entries(seatMap).find(([, arr]) => arr.includes(s.student_no));
                          return (
                            <tr key={s.student_no} className="hover:bg-[#F8FAFC]">
                              <td className="px-4 py-2.5 font-mono">{s.student_no}</td>
                              <td className="px-4 py-2.5 font-bold">{s.name}</td>
                              <td className="px-4 py-2.5">
                                {seatEntry ? `${String(seatEntry[0]).padStart(2, '0')} 号座` : '未排座'}
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPfStudentNo(s.student_no);
                                    setTab('portfolio');
                                  }}
                                  className="yq-btn-tertiary yq-btn-sm mr-3 text-xs font-bold text-[#0E3386] hover:underline cursor-pointer"
                                >
                                  看档案
                                </button>
                                {!currentClass?.archived && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/v1/classes/${selectedClassId}/students/${s.student_no}`, {
                                        method: 'DELETE',
                                        role: 'teacher',
                                      });
                                      await loadRoster(selectedClassId);
                                      await loadClasses();
                                      notify('已从本班移除');
                                    }}
                                    className="yq-btn-text-danger yq-btn-sm text-xs font-semibold text-[#B91C1C] hover:underline cursor-pointer"
                                  >
                                    移除
                                  </button>
                                )}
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
          )}
    </>
  );
};
