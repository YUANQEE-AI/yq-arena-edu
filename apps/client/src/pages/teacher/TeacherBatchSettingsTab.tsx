import React from 'react';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  getRobotSpec,
  LEVEL_LABELS,
  maxOpenParamsForLevel,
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
  Globe,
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
import { LanguageSwitcher } from '../../components/LanguageSwitcher';


export const TeacherBatchSettingsTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const { tx, tBillingMode, tLicenseType, tDyn } = useI18n();
  const [syncingHq, setSyncingHq] = React.useState(false);
  const [recordingAttendance, setRecordingAttendance] = React.useState(false);
  const attendanceRequest = React.useRef<{ key: string; sessionId: string; inFlight: boolean } | null>(null);
  const [hqSync, setHqSync] = React.useState<{
    hq_connected: boolean;
    registered: boolean;
    synced_at: string;
    message: string;
    license_updated?: boolean;
    cloud_policy?: {
      hq_connected: boolean;
      registered: boolean;
      locked: boolean;
      lock_reason: string | null;
      announcement: string | null;
      synced_at: string | null;
      last_command_ack: { command_id: string; command_type: string; acked_at: string; message: string } | null;
    };
    hq_data: {
      org_code?: string;
      school_name?: string;
      venue_name?: string;
      org_status?: string;
      point_balance?: number;
      license_eval?: { effective_status?: string; days_until_expiry?: number | null; expire_at?: string | null };
      license?: {
        license_id?: string;
        sku?: string;
        tier_label?: string;
        student_seats?: number;
        teacher_accounts?: number;
        packs?: Array<{ pack_id?: string; name?: string }>;
      } | null;
    } | null;
  } | null>(null);

  const {
    batchBillingMode,
    batchClasses,
    batchName,
    classes,
    club430StudentInput,
    fetchPlansRaw,
    handleTeacherAuthErr,
    handleTeacherPasswordChanged,
    licStatus,
    loadActiveSession,
    loadClasses,
    meterStatus,
    newPwd,
    notify,
    oldPwd,
    plans,
    setBatchBillingMode,
    setBatchName,
    setClub430StudentInput,
    setConfirmState,
    setLicStatus,
    setMeterStatus,
    setNewPwd,
    setOldPwd,
    setTab,
    tab,
  } = ctx;

  const handleSyncOnlineLicense = async () => {
    setSyncingHq(true);
    try {
      const res = await apiRequest<NonNullable<typeof hqSync>>('/api/v1/license/sync-online', {
        method: 'POST',
        role: 'teacher',
      });
      setHqSync(res);
      const st = await apiRequest<Record<string, unknown>>('/api/v1/license/status', { role: 'teacher' }).catch(() => null);
      if (st) setLicStatus(st);
      if (res.hq_connected && res.registered) {
        notify(
          res.license_updated
            ? tx('已同步总部并自动激活最新授权', 'Sincronizado com a sede e licença atualizada ativada', 'Synced with HQ and activated latest license', '已同步總部並自動啟用最新授權')
            : tx('已联网刷新总部授权状态', 'Estado da licença atualizado a partir da sede', 'Refreshed HQ license status online', '已聯網重新整理總部授權狀態'),
        );
      } else {
        notify(tDyn(res.message), 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : tx('联网刷新失败', 'Falha na atualização online', 'Online refresh failed', '聯網重新整理失敗'), 'warn');
    } finally {
      setSyncingHq(false);
    }
  };
  return (
    <>
          {tab === 'batch' && (
            <div className="max-w-5xl space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-black text-[#0F172A]">
                    {tx('研学与 430 课后服务', 'Visitas de Estudo e Clube 430', 'Study Tours & After-School Club', '研學與 430 課後服務')}
                  </h1>
                  <p className="mt-1 text-sm text-[#475569]">
                    {tx(
                      '管理研学体验（1 点 = 1 人·次，10 分钟内退座免扣）与 430 课后社团（1 点 = 1 生·4 课时）批次，支持对账单与结业证书导出。',
                      'Gira lotes de Visitas de Estudo (1 pt = 1 aluno/sessão, 10 min de tolerância) e Clube Extracurricular (1 pt = 4 aulas/aluno), com extratos e certificados.',
                      'Manage Study Tour (1 pt = 1 student session, 10-min grace) and After-School Club (1 pt = 4 lessons/student) batches, with statement and certificate exports.',
                      '管理研學體驗（1 點 = 1 人·次，10 分鐘內退座免扣）與 430 課後社團（1 點 = 1 生·4 課時）批次，支援對帳單與結業證書匯出。',
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadApiFile(
                        '/api/v1/exports/metering-statement?format=html',
                        'teacher',
                        'metering_statement.html',
                        { openInNewTab: true },
                      ).catch((err) => {
                        if (!ctx.handleTeacherAuthErr(err)) {
                          ctx.notify(
                            err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                            'warn',
                          );
                        }
                      })
                    }
                    className="yq-btn-secondary inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer"
                  >
                    <Printer className="h-4 w-4 text-[#0E3386]" />
                    {tx('打印对账单 PDF', 'Imprimir Extrato PDF', 'Print Statement PDF', '列印對帳單 PDF')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadApiFile(
                        '/api/v1/exports/metering-statement?format=csv',
                        'teacher',
                        'metering_statement.csv',
                      ).catch((err) => {
                        if (!ctx.handleTeacherAuthErr(err)) {
                          ctx.notify(
                            err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                            'warn',
                          );
                        }
                      })
                    }
                    className="yq-btn-secondary inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer"
                  >
                    <Download className="h-4 w-4 text-[#1D5C3B]" />
                    {tx('导出对账单 CSV', 'Exportar Extrato CSV', 'Export Statement CSV', '匯出對帳單 CSV')}
                  </button>
                </div>
              </div>

              {/* 离线点数池状态卡 */}
              {meterStatus && (
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">{tx('当前计次模式', 'Modo de Créditos', 'Metering Mode', '目前計次模式')}</div>
                    <div className="mt-1 text-sm font-black text-[#0F172A]">
                      {meterStatus.meter_enabled
                        ? tx('EDU-Y1 商业计次已启用', 'EDU-Y1 Por Créditos Ativo', 'EDU-Y1 Metering Enabled', 'EDU-Y1 商業計次已啟用')
                        : tx('自由体验（非计次授权）', 'Acesso Livre (Sem Créditos)', 'Unmetered (Standard License)', '自由體驗（非計次授權）')}
                    </div>
                  </div>
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">{tx('剩余可用点数', 'Créditos Disponíveis', 'Remaining Points', '剩餘可用點數')}</div>
                    <div className={`mt-1 text-2xl font-black tabular-nums ${meterStatus.balance <= 10 && meterStatus.meter_enabled ? 'text-[#B91C1C]' : 'text-[#0E3386]'}`}>
                      {meterStatus.balance} <span className="text-xs font-bold">{tx('点', 'pts', 'pts', '點')}</span>
                    </div>
                  </div>
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">{tx('累计充值 / 净核销', 'Carregados / Consumidos', 'Recharged / Consumed', '累計儲值 / 淨核銷')}</div>
                    <div className="mt-1 text-base font-black text-[#0F172A] tabular-nums">
                      +{meterStatus.total_recharged} / -{meterStatus.total_consumed}
                    </div>
                  </div>
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">{tx('账本校验', 'Integridade do Registo', 'Ledger Check', '帳本校驗')}</div>
                    <div className={`mt-1 text-sm font-black ${meterStatus.security_locked ? 'text-[#B91C1C]' : 'text-[#1D5C3B]'}`}>
                      {meterStatus.security_locked ? tx('校验异常 (E408)', 'Erro de Verificação (E408)', 'Integrity Error (E408)', '校驗異常 (E408)') : tx('正常', 'Normal', 'OK', '正常')}
                    </div>
                  </div>
                </div>
              )}

              {/* 新建研学 / 430 课后批次 */}
              <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="text-[#475569]">{tx('必选核销口径：', 'Regime de dedução:', 'Billing Mode:', '必選核銷口徑：')}</span>
                  {(['study_tour', 'afterschool_430'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setBatchBillingMode(m)}
                      className={`rounded-full border px-3.5 py-1.5 transition cursor-pointer ${
                        batchBillingMode === m
                          ? 'border-[#0E3386] bg-[#0E3386] text-white'
                          : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#0E3386]'
                      }`}
                    >
                      {tBillingMode(m)}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={batchName}
                    onChange={(e) => setBatchName(e.target.value)}
                    placeholder={
                      batchBillingMode === 'afterschool_430'
                        ? tx('例如：2027 春季 430 具身智能社团 A 班', 'Ex.: Clube de Robótica 2027 — Turma A', 'e.g., Spring 2027 After-School Robotics Club A', '例如：2027 春季 430 具身智能社團 A 班')
                        : tx('例如：2027-04-12 拱北小学春季研学团', 'Ex.: 2027-04-12 Visita de Estudo Primavera', 'e.g., 2027-04-12 Spring Study Tour Group', '例如：2027-04-12 拱北小學春季研學團')
                    }
                    className="flex-1 yq-panel px-3.5 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!batchName.trim()) return;
                      try {
                        const r = await apiRequest<{ class_id: string }>('/api/v1/classes', {
                          method: 'POST',
                          role: 'teacher',
                          body: {
                            name: batchName.trim(),
                            grade: batchBillingMode === 'afterschool_430'
                              ? tx('430课后社团', 'Clube 430', 'After-School Club', '430課後社團')
                              : tx('研学批次', 'Visita de Estudo', 'Study Tour', '研學批次'),
                            is_batch: true,
                            billing_mode: batchBillingMode,
                          },
                        });
                        await apiRequest('/api/v1/lesson-plans', {
                          method: 'POST',
                          role: 'teacher',
                          body: {
                            class_id: r.class_id,
                            title: batchBillingMode === 'afterschool_430'
                              ? tx('430 社团课 · 巡检三个点位', 'Clube 430 · Patrulhar Três Pontos', 'Club 430 · Three-Point Patrol', '430 社團課 · 巡檢三個點位')
                              : tx('研学体验 · 巡检三个点位', 'Visita de Estudo · Patrulhar Três Pontos', 'Study Tour · Three-Point Patrol', '研學體驗 · 巡檢三個點位'),
                            units: [
                              {
                                unit_id: 'BASE-XQ-03',
                                level: 2,
                                allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'repeat', 'back_to_start'],
                                open_params: [
                                  { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.5, default: 0.5, step: 0.1, unit: 'm' },
                                  { name: 'speed', label: '速度', block: 'goto', min: 0.2, max: 1.0, default: 0.5, step: 0.1, unit: 'm/s' },
                                ],
                              },
                            ],
                          },
                        });
                        setBatchName('');
                        await loadClasses();
                        void apiRequest<NonNullable<typeof meterStatus>>('/api/v1/metering/status', { role: 'teacher' }).then(setMeterStatus).catch(() => {});
                        notify(
                          batchBillingMode === 'afterschool_430'
                            ? tx('已创建公办 430 课后社团批次', 'Lote de Clube Extracurricular criado', 'Created After-School Club batch', '已建立公辦 430 課後社團批次')
                            : tx('已创建研学体验批次', 'Lote de Visita de Estudo criado', 'Created Study Tour batch', '已建立研學體驗批次'),
                        );
                      } catch (err) {
                        notify(err instanceof Error ? err.message : tx('创建批次失败', 'Falha ao criar lote', 'Failed to create batch', '建立批次失敗'), 'warn');
                      }
                    }}
                    className="rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                  >
                    {tx('新建批次', 'Criar Lote', 'Create Batch', '新增批次')}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {batchClasses.map((b) => (
                  <div key={b.class_id} className="space-y-2.5 rounded-2xl border border-[#E2E8F0] bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-[#0F172A]">{tDyn(b.name)}</span>
                          <StatusPill tone={b.billing_mode === 'afterschool_430' ? 'blue' : 'orange'}>
                            {b.billing_mode === 'afterschool_430'
                              ? tx('430 社团 (1点=4课时)', 'Clube 430 (1 pt = 4 aulas)', 'Club 430 (1 pt = 4 lessons)', '430 社團 (1點=4課時)')
                              : tx('研学体验 (1点=1人次)', 'Visita (1 pt = 1 sessão)', 'Study Tour (1 pt = 1 session)', '研學體驗 (1點=1人次)')}
                          </StatusPill>
                        </div>
                        <div className="mt-0.5 text-xs text-[#475569]">
                          {tx(
                            '支持 45 席免花名册扫码/班级码入座，结班可批量打印实践结业证书',
                            'Suporta 45 lugares sem lista prévia via código de turma, com impressão em lote de certificados',
                            'Supports 45-seat roster-free class-code entry and batch completion certificates',
                            '支援 45 席免花名冊掃碼/班級碼入座，結班可批次列印實踐結業證書',
                          )}
                        </div>
                      </div>
                      <div className="yq-btn-group flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const ps = await fetchPlansRaw(b.class_id);
                              if (!ps[0]) {
                                notify(tx('该批次尚未配置课堂计划', 'Este lote ainda não tem plano de aula', 'No lesson plan configured for this batch', '該批次尚未配置課堂計劃'), 'warn');
                                return;
                              }
                              const sr = await apiRequest<{ class_code: string }>('/api/v1/sessions/start', {
                                method: 'POST',
                                role: 'teacher',
                                body: { class_id: b.class_id, plan_id: ps[0].plan_id, billing_mode: b.billing_mode ?? 'study_tour' },
                              });
                              await loadActiveSession();
                              setTab('classroom');
                              notify(
                                tx(
                                  `批次已开课！班级码：${sr.class_code}`,
                                  `Lote iniciado! Código da turma: ${sr.class_code}`,
                                  `Batch started! Class code: ${sr.class_code}`,
                                  `批次已開課！班級碼：${sr.class_code}`,
                                ),
                              );
                            } catch (err) {
                              if (!handleTeacherAuthErr(err)) notify(err instanceof Error ? err.message : tx('开课失败', 'Falha ao iniciar aula', 'Failed to start session', '開課失敗'), 'warn');
                            }
                          }}
                          className="yq-btn-primary yq-btn-sm rounded-xl bg-[#EA5B18] px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          {tx('开课生成班级码', 'Iniciar e Gerar Código', 'Start & Get Code', '開課產生班級碼')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadApiFile(
                              `/api/v1/exports/certificates?class_id=${encodeURIComponent(b.class_id)}`,
                              'teacher',
                              'certificates.html',
                              { openInNewTab: true },
                            ).catch((err) => {
                              if (!ctx.handleTeacherAuthErr(err)) {
                                ctx.notify(
                                  err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                                  'warn',
                                );
                              }
                            })
                          }
                          className="yq-btn-secondary yq-btn-sm rounded-xl border border-[#C5D6F5] bg-[#EAEFFA] px-3 py-1.5 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                        >
                          {tx('批量结业证书 PDF', 'Certificados PDF', 'Batch Certificates PDF', '批次結業證書 PDF')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadApiFile(
                              `/api/v1/exports/grades?class_id=${encodeURIComponent(b.class_id)}&format=xlsx`,
                              'teacher',
                              'grades.xlsx',
                            ).catch((err) => {
                              if (!ctx.handleTeacherAuthErr(err)) {
                                ctx.notify(
                                  err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                                  'warn',
                                );
                              }
                            })
                          }
                          className="yq-btn-secondary yq-btn-sm rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                        >
                          {tx('导出记录', 'Exportar Registos', 'Export Records', '匯出記錄')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: tx(`彻底清理批次「${tDyn(b.name)}」？`, `Eliminar definitivamente o lote "${tDyn(b.name)}"?`, `Permanently purge batch "${tDyn(b.name)}"?`, `徹底清理批次「${tDyn(b.name)}」？`),
                              description: tx(
                                '清理后将删除该批次全部作品与过程记录（计次对账记录不受影响）。',
                                'Serão apagados todos os trabalhos e registos deste lote (os registos de faturação mantêm-se).',
                                'Deletes all works and activity records for this batch (metering ledger records are preserved).',
                                '清理後將刪除該批次全部作品與過程記錄（計次對帳記錄不受影響）。',
                              ),
                              confirmLabel: tx('确认彻底清理', 'Confirmar Eliminação', 'Confirm Purge', '確認徹底清理'),
                              tone: 'danger',
                              onConfirm: async () => {
                                await apiRequest(`/api/v1/batches/${b.class_id}/purge`, { method: 'DELETE', role: 'teacher' });
                                await loadClasses();
                                await loadActiveSession();
                                setConfirmState(null);
                                notify(tx('批次数据已彻底清理', 'Dados do lote eliminados definitivamente', 'Batch data permanently purged', '批次數據已徹底清理'));
                              },
                            })
                          }
                          className="yq-btn-danger yq-btn-sm rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-1.5 text-xs font-bold text-[#B91C1C] cursor-pointer"
                        >
                          {tx('彻底清理', 'Eliminar Lote', 'Purge Batch', '徹底清理')}
                        </button>
                      </div>
                    </div>
                    {b.billing_mode === 'afterschool_430' && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs">
                        <span className="font-bold text-[#0E3386]">
                          {tx('430 社团课出勤核销（满 4 节自动扣 1 点）：', 'Presenças Clube 430 (1 pt a cada 4 aulas):', 'Club 430 Attendance (1 pt per 4 lessons):', '430 社團課出勤核銷（滿 4 節自動扣 1 點）：')}
                        </span>
                        <input
                          value={club430StudentInput}
                          onChange={(e) => setClub430StudentInput(e.target.value)}
                          placeholder={tx('输入出勤学号（逗号分隔，如 S01,S02）', 'N.ºs de aluno separados por vírgula (ex.: S01,S02)', 'Student IDs separated by commas (e.g., S01,S02)', '輸入出勤學號（逗號分隔，如 S01,S02）')}
                          className="flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={recordingAttendance}
                          onClick={async () => {
                            const nos = [...new Set(club430StudentInput.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean))];
                            if (!nos.length || attendanceRequest.current?.inFlight) return;
                            const key = JSON.stringify([b.class_id, nos.toSorted()]);
                            const request = attendanceRequest.current?.key === key
                              ? attendanceRequest.current
                              : { key, sessionId: `club430_${Date.now()}_${crypto.getRandomValues(new Uint32Array(1))[0].toString(16)}`, inFlight: false };
                            attendanceRequest.current = request;
                            request.inFlight = true;
                            setRecordingAttendance(true);
                            try {
                              const r = await apiRequest<{ total_deducted: number; balance: number }>('/api/v1/metering/430-checkin', {
                                method: 'POST',
                                role: 'teacher',
                                body: { class_id: b.class_id, session_id: request.sessionId, student_nos: nos },
                              });
                              attendanceRequest.current = null;
                              setClub430StudentInput('');
                              void apiRequest<NonNullable<typeof meterStatus>>('/api/v1/metering/status', { role: 'teacher' }).then(setMeterStatus).catch(() => {});
                              notify(
                                tx(
                                  `已登记 ${nos.length} 名社团学员 1 节课时（本次触发扣点 ${r.total_deducted} 点，剩余 ${r.balance} 点）`,
                                  `Registada 1 aula para ${nos.length} aluno(s) (${r.total_deducted} pt deduzido(s), saldo: ${r.balance} pts)`,
                                  `Recorded 1 lesson for ${nos.length} student(s) (${r.total_deducted} pt deducted, ${r.balance} pts left)`,
                                  `已登記 ${nos.length} 名社團學員 1 節課時（本次觸發扣點 ${r.total_deducted} 點，剩餘 ${r.balance} 點）`,
                                ),
                              );
                            } catch (err) {
                              notify(err instanceof Error ? err.message : tx('课时登记失败', 'Falha ao registar presença', 'Failed to record attendance', '課時登記失敗'), 'warn');
                            } finally {
                              request.inFlight = false;
                              setRecordingAttendance(false);
                            }
                          }}
                          className="rounded-lg bg-[#0E3386] px-3 py-1 font-bold text-white cursor-pointer"
                        >
                          {tx('登记 1 节有效课时', 'Registar 1 Aula', 'Record 1 Lesson', '登記 1 節有效課時')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {batchClasses.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-[#E2E8F0] p-8 text-center text-sm text-[#616E7C]">
                    {tx(
                      '暂无研学或 430 课后社团批次，上方选择核销口径即可快速新建',
                      'Ainda não existem lotes de visita de estudo ou clube. Escolha o regime acima para criar um.',
                      'No study tour or after-school club batches yet. Select a billing mode above to create one.',
                      '暫無研學或 430 課後社團批次，上方選擇核銷口徑即可快速新增',
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'settings' && (
            <div className="max-w-2xl space-y-6">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-lg font-black text-[#0F172A]">
                      <Globe className="h-5 w-5 text-[#0E3386]" />
                      {tx('界面语言', 'Idioma da Interface', 'Interface Language', '介面語言')}
                    </h2>
                    <p className="mt-1 text-xs text-[#475569]">
                      {tx(
                        '切换界面显示语言（简体中文 / 繁體中文 / Português / English），即时生效并保存在本机。',
                        'Alterne o idioma da interface (简体中文 / 繁體中文 / Português / English). Aplicado de imediato e guardado localmente.',
                        'Switch the interface display language (简体中文 / 繁體中文 / Português / English). Applied immediately and saved locally.',
                        '切換介面顯示語言（简体中文 / 繁體中文 / Português / English），即時生效並儲存在本機。',
                      )}
                    </p>
                  </div>
                  <LanguageSwitcher variant="segmented" />
                </div>
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-black text-[#0F172A]">{tx('授权状态', 'Estado da Licença', 'License Status', '授權狀態')}</h2>
                    {Boolean((licStatus?.license as Record<string, unknown> | undefined)?.license_type) && (
                      <StatusPill tone="blue">
                        {tLicenseType(String((licStatus?.license as Record<string, unknown>).license_type))}
                      </StatusPill>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={syncingHq}
                    onClick={() => void handleSyncOnlineLicense()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#1742A4] disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncingHq ? 'animate-spin' : ''}`} />
                    {syncingHq
                      ? tx('正在连接总部…', 'A ligar à sede…', 'Connecting to HQ…', '正在連線總部…')
                      : tx('联网刷新总部授权', 'Atualizar Licença Online', 'Refresh HQ License', '聯網重新整理總部授權')}
                  </button>
                </div>

                <div className="mt-4 grid gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-sm text-[#334155] sm:grid-cols-2">
                  <div>
                    <span className="text-xs text-[#64748B]">{tx('学校与场地：', 'Escola e Espaço:', 'School & Venue:', '學校與場地：')}</span>
                    <div className="font-bold text-[#0F172A]">
                      {tDyn(String(licStatus?.school_name ?? '—'))} · {tDyn(String(licStatus?.venue_name ?? '—'))}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-[#64748B]">{tx('本机设备序列号：', 'N.º de Série do Servidor:', 'Hardware Serial:', '本機設備序號：')}</span>
                    <div className="font-mono font-bold text-[#0E3386]">{String(licStatus?.server_serial ?? '—')}</div>
                  </div>
                  <div>
                    <span className="text-xs text-[#64748B]">{tx('系统版本与课纲：', 'Versão e Currículo:', 'Version & Curriculum:', '系統版本與課綱：')}</span>
                    <div className="font-semibold">
                      v{String(licStatus?.server_version ?? '')} · {tDyn(String(licStatus?.curriculum_version_label ?? ''))}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-[#64748B]">{tx('学生席位与服务期：', 'Lugares e Validade:', 'Seats & Service Term:', '學生席位與服務期：')}</span>
                    <div className="font-semibold tabular-nums">
                      {(licStatus?.license as Record<string, unknown> | undefined)?.student_seats
                        ? tx(
                            `${(licStatus?.license as Record<string, unknown>).student_seats} 席`,
                            `${(licStatus?.license as Record<string, unknown>).student_seats} lugares`,
                            `${(licStatus?.license as Record<string, unknown>).student_seats} seats`,
                            `${(licStatus?.license as Record<string, unknown>).student_seats} 席`,
                          )
                        : tx('未导入授权', 'Sem licença importada', 'No license imported', '未匯入授權')}
                      {tx(
                        `（在线 ${String(licStatus?.online_seats ?? 0)}）`,
                        ` (${String(licStatus?.online_seats ?? 0)} online)`,
                        ` (${String(licStatus?.online_seats ?? 0)} online)`,
                        `（在線 ${String(licStatus?.online_seats ?? 0)}）`,
                      )}
                      {(licStatus?.license as Record<string, unknown> | undefined)?.service_end_date
                        ? tx(
                            ` · 至 ${(licStatus?.license as Record<string, unknown>).service_end_date}`,
                            ` · até ${(licStatus?.license as Record<string, unknown>).service_end_date}`,
                            ` · until ${(licStatus?.license as Record<string, unknown>).service_end_date}`,
                            ` · 至 ${(licStatus?.license as Record<string, unknown>).service_end_date}`,
                          )
                        : ''}
                    </div>
                  </div>
                </div>

                {(() => {
                  const cp = (hqSync?.cloud_policy ?? licStatus?.cloud_policy) as
                    | {
                        hq_connected?: boolean;
                        registered?: boolean;
                        locked?: boolean;
                        lock_reason?: string | null;
                        announcement?: string | null;
                        synced_at?: string | null;
                        last_command_ack?: { command_type: string; acked_at: string; message: string } | null;
                      }
                    | undefined;
                  if (!cp) return null;
                  return (
                    <div className="mt-3 space-y-2 text-xs">
                      {cp.locked && (
                        <div className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3.5 py-2 font-bold text-[#B91C1C]">
                          {tx('总部远程锁定中：', 'Bloqueio remoto da sede ativo: ', 'HQ Remote Lock Active: ', '總部遠端鎖定中：')}
                          {cp.lock_reason
                            ? tDyn(cp.lock_reason)
                            : tx(
                                '本校新开课与学生接入已暂停，请联系管理员核实',
                                'Novas aulas e acessos de alunos estão suspensos. Contacte o administrador.',
                                'New sessions and student logins are paused. Please contact your administrator.',
                                '本校新開課與學生接入已暫停，請聯絡管理員核實',
                              )}
                        </div>
                      )}
                      {cp.announcement && (
                        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 font-semibold text-[#1E3A8A]">
                          {tx('总部公告：', 'Aviso da sede: ', 'HQ Notice: ', '總部公告：')}{tDyn(cp.announcement)}
                        </div>
                      )}
                      {cp.last_command_ack && (
                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-[#475569]">
                          {tx('最近云控指令：', 'Último comando remoto: ', 'Latest Remote Command: ', '最近雲控指令：')}
                          <strong className="text-[#0F172A]">{cp.last_command_ack.command_type}</strong> — {tDyn(cp.last_command_ack.message)}
                          <span className="ml-2 font-mono text-[11px] opacity-75">
                            {cp.last_command_ack.acked_at.replace('T', ' ').slice(0, 19)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {hqSync && (
                  <div
                    className={`mt-4 rounded-xl border p-3.5 text-xs ${
                      hqSync.hq_connected && hqSync.registered
                        ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#14532D]'
                        : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-extrabold">
                        <ShieldCheck className="h-4 w-4" />
                        {hqSync.hq_connected && hqSync.registered
                          ? tx('总部多单位授权中心已核验在线', 'Verificado online com a Central de Licenças', 'Verified Online with HQ License Center', '總部多單位授權中心已核驗在線')
                          : hqSync.hq_connected
                            ? tx('总部已连通，但该设备序列号尚未在总部建档', 'Ligado à sede, mas este n.º de série ainda não está registado', 'Connected to HQ, but this serial is not yet registered', '總部已連通，但該設備序號尚未在總部建檔')
                            : tx('暂未连通总部授权中心（沿用本地缓存）', 'Sem ligação à Central de Licenças (a usar cache local)', 'Cannot reach HQ License Center (using local cache)', '暫未連通總部授權中心（沿用本機快取）')}
                      </span>
                      <span className="font-mono text-[11px] opacity-80">
                        {hqSync.synced_at.replace('T', ' ').slice(0, 19)}
                      </span>
                    </div>
                    <div className="mt-1.5">{tDyn(hqSync.message)}</div>
                    {hqSync.hq_data?.license && (
                      <div className="mt-2.5 grid gap-2 rounded-lg bg-white/80 p-2.5 text-[#0F172A] sm:grid-cols-3">
                        <div>
                          <div className="text-[11px] text-[#64748B]">{tx('总部档案 / SKU', 'Registo / SKU', 'HQ Profile / SKU', '總部檔案 / SKU')}</div>
                          <div className="font-bold">
                            {hqSync.hq_data.org_code} · {hqSync.hq_data.license.sku}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#64748B]">{tx('授权席位 / 教师名额', 'Lugares / Docentes', 'Seats / Teachers', '授權席位 / 教師名額')}</div>
                          <div className="font-bold tabular-nums">
                            {tx(
                              `${hqSync.hq_data.license.student_seats} 席 / ${hqSync.hq_data.license.teacher_accounts} 师`,
                              `${hqSync.hq_data.license.student_seats} lugares / ${hqSync.hq_data.license.teacher_accounts} prof.`,
                              `${hqSync.hq_data.license.student_seats} seats / ${hqSync.hq_data.license.teacher_accounts} teachers`,
                              `${hqSync.hq_data.license.student_seats} 席 / ${hqSync.hq_data.license.teacher_accounts} 師`,
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#64748B]">{tx('总部点卡余额 / 课程包', 'Saldo Pontos / Pacotes', 'HQ Points / Packs', '總部點卡餘額 / 課程包')}</div>
                          <div className="font-bold tabular-nums">
                            {tx(
                              `${hqSync.hq_data.point_balance ?? 0} 点 · ${hqSync.hq_data.license.packs?.length ?? 0} 个包`,
                              `${hqSync.hq_data.point_balance ?? 0} pts · ${hqSync.hq_data.license.packs?.length ?? 0} pacotes`,
                              `${hqSync.hq_data.point_balance ?? 0} pts · ${hqSync.hq_data.license.packs?.length ?? 0} packs`,
                              `${hqSync.hq_data.point_balance ?? 0} 點 · ${hqSync.hq_data.license.packs?.length ?? 0} 個包`,
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <h2 className="text-lg font-black text-[#0F172A]">{tx('修改登录密码', 'Alterar Palavra-passe', 'Change Password', '修改登入密碼')}</h2>
                <div className="mt-3 space-y-3">
                  <input
                    aria-label={tx('当前密码', 'Palavra-passe atual', 'Current password', '目前密碼')}
                    name="current_password"
                    type="password"
                    autoComplete="current-password"
                    enterKeyHint="next"
                    value={oldPwd}
                    onChange={(e) => setOldPwd(e.target.value)}
                    placeholder={tx('当前密码', 'Palavra-passe atual', 'Current password', '目前密碼')}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm"
                  />
                  <input
                    aria-label={tx('新密码（至少 6 位）', 'Nova palavra-passe (mín. 6 caracteres)', 'New password (min. 6 characters)', '新密碼（至少 6 位）')}
                    name="new_password"
                    type="password"
                    autoComplete="new-password"
                    enterKeyHint="done"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder={tx('新密码（至少 6 位）', 'Nova palavra-passe (mín. 6 caracteres)', 'New password (min. 6 characters)', '新密碼（至少 6 位）')}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await apiRequest<{ ok: boolean; token?: string }>('/api/v1/auth/change-password', {
                          method: 'POST',
                          role: 'teacher',
                          body: { old_password: oldPwd, new_password: newPwd },
                        });
                        setOldPwd('');
                        setNewPwd('');
                        if (res.token) {
                          setAuthToken('teacher', res.token);
                          handleTeacherPasswordChanged(res.token);
                          notify(
                            tx(
                              '密码修改成功，当前会话已自动更新',
                              'Palavra-passe alterada e sessão atualizada automaticamente',
                              'Password changed and current session refreshed',
                              '密碼修改成功，目前工作階段已自動更新',
                            ),
                          );
                        } else {
                          handleTeacherPasswordChanged();
                        }
                      } catch (err) {
                        const isWrongPassword =
                          err instanceof ApiError &&
                          (err.code === 'INVALID_CURRENT_PASSWORD' || err.status === 400);
                        if (isWrongPassword || !handleTeacherAuthErr(err)) {
                          notify(err instanceof Error ? err.message : tx('修改失败', 'Falha ao alterar palavra-passe', 'Failed to update password', '修改失敗'), 'warn');
                        }
                      }
                    }}
                    className="rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                  >
                    {tx('确认修改', 'Confirmar Alteração', 'Update Password', '確認修改')}
                  </button>
                </div>
              </div>
            </div>
          )}
    </>
  );
};
