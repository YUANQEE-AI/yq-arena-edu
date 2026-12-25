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
  downloadApiFile,
  getAuthToken,
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';
import { useI18n } from '../../i18n';


export const TeacherClassesTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const { t, tx, tDyn } = useI18n();
  const {
    addStudName,
    addStudNo,
    classSubTab,
    classes,
    currentClass,
    displayMode,
    dragOverSeat,
    draggingStudentNo,
    handleTeacherAuthErr,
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
                <h1 className="text-[26px] font-black leading-none tracking-tight text-[#0F172A]">
                  {tx('班级', 'Turmas', 'Classes', '班級')}
                </h1>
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
                          {tDyn(c.name)}
                          {tx(
                            `（${c.student_count}人）`,
                            ` (${c.student_count} alunos)`,
                            ` (${c.student_count})`,
                            `（${c.student_count}人）`,
                          )}
                          {c.archived ? tx(' [已归档]', ' [Arquivada]', ' [Archived]', ' [已歸檔]') : ''}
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
                    {tx('新建班级', 'Nova Turma', 'New Class', '新增班級')}
                  </button>
                  <RubberSegment
                    aria-label={tx('班级视图切换', 'Alternar vista da turma', 'Switch class view', '班級檢視切換')}
                    value={classSubTab}
                    onChange={(v) => setClassSubTab(v as 'roster' | 'seating')}
                    items={[
                      { value: 'roster', label: tx('花名册', 'Pauta', 'Roster', '花名冊') },
                      { value: 'seating', label: tx('座次表', 'Lugares', 'Seating', '座次表') },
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
                  <button
                    type="button"
                    onClick={() =>
                      void downloadApiFile(
                        `/api/v1/classes/${encodeURIComponent(selectedClassId)}/roster/template`,
                        'teacher',
                        'roster_template.xlsx',
                      ).catch((err) => {
                        if (!ctx.handleTeacherAuthErr(err)) {
                          ctx.notify(
                            err instanceof Error ? err.message : tx('下载失败', 'Falha ao transferir', 'Download failed', '下載失敗'),
                            'warn',
                          );
                        }
                      })
                    }
                    className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    {tx('模板', 'Modelo', 'Template', '範本')}
                  </button>
                  <button
                    type="button"
                    disabled={currentClass?.archived}
                    onClick={() => rosterFileRef.current?.click()}
                    className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] px-3.5 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    {tx('导入花名册 (Excel)', 'Importar Pauta (Excel)', 'Import Roster (Excel)', '匯入花名冊 (Excel)')}
                  </button>
                  <button
                    type="button"
                    disabled={currentClass?.archived}
                    onClick={async () => {
                      try {
                        await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
                          method: 'PUT',
                          role: 'teacher',
                          body: { auto_assign: true },
                        });
                        await loadRoster(selectedClassId);
                        notify(
                          tx(
                            '已按学号自动排座',
                            'Lugares atribuídos automaticamente por número',
                            'Auto-assigned seats by student ID',
                            '已按學號自動排座',
                          ),
                        );
                      } catch (err) {
                        if (!handleTeacherAuthErr(err)) {
                          notify(err instanceof Error ? err.message : tx('排座失败', 'Falha ao atribuir lugares', 'Auto-assign failed', '排座失敗'), 'warn');
                        }
                      }
                    }}
                    className="yq-btn-secondary rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm font-bold hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                  >
                    {tx('按学号排座', 'Atribuir por N.º', 'Auto-Assign Seats', '按學號排座')}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-sm font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    {tx('打印', 'Imprimir', 'Print', '列印')}
                  </button>
                  {!currentClass?.archived && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: tx(
                            `归档「${currentClass?.name ?? ''}」？`,
                            `Arquivar "${currentClass?.name ?? ''}"?`,
                            `Archive "${currentClass?.name ?? ''}"?`,
                            `歸檔「${currentClass?.name ?? ''}」？`,
                          ),
                          description: tx(
                            '归档后将为全班学生生成本学期加密学习档案快照，班级与评价将变为只读状态（仍可随时查看与导出）。',
                            'Ao arquivar, será gerado um registo encriptado dos portefólios do período e a turma ficará só de leitura (ainda visível e exportável).',
                            'Archiving creates an encrypted term snapshot of all student portfolios and makes the class read-only (still viewable and exportable).',
                            '歸檔後將為全班學生產生本學期加密學習檔案快照，班級與評價將變為唯讀狀態（仍可隨時檢視與匯出）。',
                          ),
                          confirmLabel: tx('确认归档', 'Confirmar Arquivo', 'Confirm Archive', '確認歸檔'),
                          tone: 'warn',
                          onConfirm: async () => {
                            try {
                              await apiRequest(`/api/v1/classes/${selectedClassId}`, {
                                method: 'PATCH',
                                role: 'teacher',
                                body: { archived: true },
                              });
                              await loadClasses();
                              await loadRoster(selectedClassId);
                              setConfirmState(null);
                              notify(
                                tx(
                                  '班级已归档并生成学习档案快照',
                                  'Turma arquivada e snapshot de portefólios gerado',
                                  'Class archived and portfolio snapshot generated',
                                  '班級已歸檔並產生學習檔案快照',
                                ),
                              );
                            } catch (err) {
                              setConfirmState(null);
                              if (!handleTeacherAuthErr(err)) {
                                notify(err instanceof Error ? err.message : tx('归档失败', 'Falha ao arquivar', 'Archive failed', '歸檔失敗'), 'warn');
                              }
                            }
                          },
                        })
                      }
                      className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#475569] hover:border-[#EA5B18] hover:text-[#9A3412] cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      {tx('学期归档', 'Arquivar Período', 'Archive Term', '學期歸檔')}
                    </button>
                  )}
                </div>
              </div>

              {/* 学生端显示方式切换（TE-04：显示姓名 / 只显示学号） */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2 text-sm">
                <span className="text-[#475569]">
                  {tx(
                    '座位号与机房电脑一一对应，每个座位可拖拽安排 ',
                    'Cada lugar corresponde a um PC da sala; arrasta ',
                    'Each seat maps 1-to-1 to a lab PC. Drag ',
                    '座位號與機房電腦一一對應，每個座位可拖曳安排 ',
                  )}
                  <strong>{tx('1 至 2 名', '1 a 2', '1–2', '1 至 2 名')}</strong>
                  {tx('学生。', ' alunos por lugar.', ' students per seat.', '學生。')}
                </span>
                <label className="flex items-center gap-2 font-semibold text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={currentClass?.archived}
                    checked={displayMode === 'student_no'}
                    onChange={async (e) => {
                      const prevMode = displayMode;
                      const mode = e.target.checked ? 'student_no' : 'name';
                      setDisplayMode(mode);
                      try {
                        await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
                          method: 'PUT',
                          role: 'teacher',
                          body: { display_mode: mode },
                        });
                        notify(
                          mode === 'student_no'
                            ? tx('学生端将只显示学号', 'Os postos dos alunos mostrarão apenas o número', 'Student terminals will show student IDs only', '學生端將只顯示學號')
                            : tx('学生端将显示学生姓名', 'Os postos dos alunos mostrarão os nomes', 'Student terminals will show student names', '學生端將顯示學生姓名'),
                        );
                      } catch (err) {
                        setDisplayMode(prevMode);
                        if (!handleTeacherAuthErr(err)) {
                          notify(err instanceof Error ? err.message : tx('切换显示模式失败', 'Falha ao alterar modo de exibição', 'Failed to update display mode', '切換顯示模式失敗'), 'warn');
                        }
                      }
                    }}
                  />
                  {tx('学生端只显示学号（保护隐私）', 'Mostrar só n.º de aluno (privacidade)', 'Show student ID only (privacy)', '學生端只顯示學號（保護隱私）')}
                </label>
              </div>

              {importErrors.length > 0 && (
                <div className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] p-3 text-sm text-[#B91C1C]">
                  <div className="flex items-center justify-between font-bold">
                    <span>
                      {tx(
                        '花名册导入有误，请核对以下行：',
                        'Erros na importação da pauta — verifica estas linhas:',
                        'Roster import errors — please check these rows:',
                        '花名冊匯入有誤，請核對以下行：',
                      )}
                    </span>
                    <button type="button" onClick={() => setImportErrors([])} className="text-xs underline cursor-pointer">
                      {t('common.close')}
                    </button>
                  </div>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {importErrors.map((e, i) => (
                      <li key={i}>{tDyn(e.message)}</li>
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
                              <span className="text-sm text-[#94A3B8]">{tx('空', 'Vazio', 'Empty', '空')}</span>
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
                                      title={tx('移出座位', 'Remover do lugar', 'Remove from seat', '移出座位')}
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
                      {tx(
                        `未排座 ${unseatedStudents.length} 人`,
                        `Sem lugar (${unseatedStudents.length})`,
                        `Unassigned (${unseatedStudents.length})`,
                        `未排座 ${unseatedStudents.length} 人`,
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">
                      {tx(
                        '拖到左侧座位卡片，或点击快速填入空座',
                        'Arrasta para um lugar à esquerda ou clica para atribuir',
                        'Drag to a seat on the left or click to quick-assign',
                        '拖曳至左側座位卡片，或點擊快速填入空座',
                      )}
                    </p>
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
                              {tx('入空座', 'Atribuir', 'Assign', '入空座')}
                            </button>
                          )}
                        </div>
                      ))}
                      {unseatedStudents.length === 0 && (
                        <div className="rounded-xl bg-white/70 p-4 text-center text-xs text-[#475569]">
                          {tx('全班同学均已排座', 'Todos os alunos têm lugar atribuído', 'All students are assigned to seats', '全班同學均已排座')}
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
                        placeholder={tx('学号（本校唯一）', 'N.º de aluno (único na escola)', 'Student ID (unique in school)', '學號（本校唯一）')}
                        className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm"
                      />
                      <input
                        value={addStudName}
                        onChange={(e) => setAddStudName(e.target.value)}
                        placeholder={tx('学生姓名', 'Nome do aluno', 'Student name', '學生姓名')}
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
                            notify(tx('已添加学生', 'Aluno adicionado', 'Student added', '已新增學生'));
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? tDyn(err.message)
                                : tx('添加失败', 'Falha ao adicionar', 'Failed to add student', '新增失敗'),
                              'warn',
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#EA5B18] px-4 py-1.5 text-sm font-bold text-white cursor-pointer"
                      >
                        <UserPlus className="h-4 w-4" />
                        {tx('手工新增', 'Adicionar', 'Add Student', '手動新增')}
                      </button>
                    </div>
                  )}
                  <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#EFF3F8] text-[#334155]">
                        <tr>
                          <th scope="col" className="px-4 py-2.5">{tx('学号', 'N.º Aluno', 'Student ID', '學號')}</th>
                          <th scope="col" className="px-4 py-2.5">{tx('姓名（加密存储）', 'Nome (Encriptado)', 'Name (Encrypted)', '姓名（加密儲存）')}</th>
                          <th scope="col" className="px-4 py-2.5">{tx('当前座位', 'Lugar Atual', 'Assigned Seat', '目前座位')}</th>
                          <th scope="col" className="px-4 py-2.5 text-right">{tx('操作', 'Ações', 'Actions', '操作')}</th>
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
                                {seatEntry
                                  ? tx(
                                      `${String(seatEntry[0]).padStart(2, '0')} 号座`,
                                      `Lugar ${String(seatEntry[0]).padStart(2, '0')}`,
                                      `Seat ${String(seatEntry[0]).padStart(2, '0')}`,
                                      `${String(seatEntry[0]).padStart(2, '0')} 號座`,
                                    )
                                  : tx('未排座', 'Sem lugar', 'Unassigned', '未排座')}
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
                                  {tx('看档案', 'Portefólio', 'Portfolio', '檢視檔案')}
                                </button>
                                {!currentClass?.archived && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await apiRequest(`/api/v1/classes/${selectedClassId}/students/${s.student_no}`, {
                                          method: 'DELETE',
                                          role: 'teacher',
                                        });
                                        await loadRoster(selectedClassId);
                                        await loadClasses();
                                        notify(tx('已从本班移除', 'Removido da turma', 'Removed from class', '已從本班移除'));
                                      } catch (err) {
                                        if (!handleTeacherAuthErr(err)) {
                                          notify(err instanceof Error ? err.message : tx('移除学生失败', 'Falha ao remover aluno', 'Failed to remove student', '移除學生失敗'), 'warn');
                                        }
                                      }
                                    }}
                                    className="yq-btn-text-danger yq-btn-sm text-xs font-semibold text-[#B91C1C] hover:underline cursor-pointer"
                                  >
                                    {tx('移除', 'Remover', 'Remove', '移除')}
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
