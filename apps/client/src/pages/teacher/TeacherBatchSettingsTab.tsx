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


export const TeacherBatchSettingsTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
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
        notify(res.license_updated ? '已同步总部并自动激活最新授权' : '已联网刷新总部授权状态');
      } else {
        notify(res.message, 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '联网刷新失败', 'warn');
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
                  <h1 className="text-2xl font-black text-[#0F172A]">研学与 430 课后服务</h1>
                  <p className="mt-1 text-sm text-[#475569]">
                    管理研学体验（1 点 = 1 人·次，10 分钟内退座免扣）与 430 课后社团（1 点 = 1 生·4 课时）批次，支持对账单与结业证书导出。
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={buildDownloadUrl('/api/v1/exports/metering-statement?format=html', 'teacher')}
                    target="_blank"
                    rel="noreferrer"
                    className="yq-btn-secondary inline-flex items-center gap-1.5 text-xs font-bold"
                  >
                    <Printer className="h-4 w-4 text-[#0E3386]" />
                    打印对账单 PDF
                  </a>
                  <a
                    href={buildDownloadUrl('/api/v1/exports/metering-statement?format=csv', 'teacher')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5 text-xs font-bold"
                  >
                    <Download className="h-4 w-4 text-[#1D5C3B]" />
                    导出对账单 CSV
                  </a>
                </div>
              </div>

              {/* 离线点数池状态卡 */}
              {meterStatus && (
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">当前计次模式</div>
                    <div className="mt-1 text-sm font-black text-[#0F172A]">
                      {meterStatus.meter_enabled ? 'EDU-Y1 商业计次已启用' : '自由体验（非计次授权）'}
                    </div>
                  </div>
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">剩余可用点数</div>
                    <div className={`mt-1 text-2xl font-black tabular-nums ${meterStatus.balance <= 10 && meterStatus.meter_enabled ? 'text-[#B91C1C]' : 'text-[#0E3386]'}`}>
                      {meterStatus.balance} <span className="text-xs font-bold">点</span>
                    </div>
                  </div>
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">累计充值 / 净核销</div>
                    <div className="mt-1 text-base font-black text-[#0F172A] tabular-nums">
                      +{meterStatus.total_recharged} / -{meterStatus.total_consumed}
                    </div>
                  </div>
                  <div className="yq-panel p-4">
                    <div className="text-xs font-semibold text-[#64748B]">账本校验</div>
                    <div className={`mt-1 text-sm font-black ${meterStatus.security_locked ? 'text-[#B91C1C]' : 'text-[#1D5C3B]'}`}>
                      {meterStatus.security_locked ? '校验异常 (E408)' : '正常'}
                    </div>
                  </div>
                </div>
              )}

              {/* 新建研学 / 430 课后批次 */}
              <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="text-[#475569]">必选核销口径：</span>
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
                        ? '例如：2027 春季 430 具身智能社团 A 班'
                        : '例如：2027-04-12 拱北小学春季研学团'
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
                            grade: batchBillingMode === 'afterschool_430' ? '430课后社团' : '研学批次',
                            is_batch: true,
                            billing_mode: batchBillingMode,
                          },
                        });
                        await apiRequest('/api/v1/lesson-plans', {
                          method: 'POST',
                          role: 'teacher',
                          body: {
                            class_id: r.class_id,
                            title: batchBillingMode === 'afterschool_430' ? '430 社团课 · 巡检三个点位' : '研学体验 · 巡检三个点位',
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
                        notify(`已创建${batchBillingMode === 'afterschool_430' ? '公办 430 课后社团' : '研学体验'}批次`);
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '创建批次失败', 'warn');
                      }
                    }}
                    className="rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                  >
                    新建批次
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {batchClasses.map((b) => (
                  <div key={b.class_id} className="space-y-2.5 rounded-2xl border border-[#E2E8F0] bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-[#0F172A]">{b.name}</span>
                          <StatusPill tone={b.billing_mode === 'afterschool_430' ? 'blue' : 'orange'}>
                            {b.billing_mode === 'afterschool_430' ? '430 社团 (1点=4课时)' : '研学体验 (1点=1人次)'}
                          </StatusPill>
                        </div>
                        <div className="mt-0.5 text-xs text-[#475569]">支持 45 席免花名册扫码/班级码入座，结班可批量打印实践结业证书</div>
                      </div>
                      <div className="yq-btn-group flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const ps = await fetchPlansRaw(b.class_id);
                              if (!ps[0]) {
                                notify('该批次尚未配置课堂计划', 'warn');
                                return;
                              }
                              const sr = await apiRequest<{ class_code: string }>('/api/v1/sessions/start', {
                                method: 'POST',
                                role: 'teacher',
                                body: { class_id: b.class_id, plan_id: ps[0].plan_id, billing_mode: b.billing_mode ?? 'study_tour' },
                              });
                              await loadActiveSession();
                              setTab('classroom');
                              notify(`批次已开课！班级码：${sr.class_code}`);
                            } catch (err) {
                              if (!handleTeacherAuthErr(err)) notify(err instanceof Error ? err.message : '开课失败', 'warn');
                            }
                          }}
                          className="yq-btn-primary yq-btn-sm rounded-xl bg-[#EA5B18] px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          开课生成班级码
                        </button>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/certificates?class_id=${b.class_id}`, 'teacher')}
                          target="_blank"
                          rel="noreferrer"
                          className="yq-btn-secondary yq-btn-sm rounded-xl border border-[#C5D6F5] bg-[#EAEFFA] px-3 py-1.5 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa]"
                        >
                          批量结业证书 PDF
                        </a>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/grades?class_id=${b.class_id}&format=xlsx`, 'teacher')}
                          className="yq-btn-secondary yq-btn-sm rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFF3F8]"
                        >
                          导出记录
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: `彻底清理批次「${b.name}」？`,
                              description: '清理后将删除该批次全部作品与过程记录（计次对账记录不受影响）。',
                              confirmLabel: '确认彻底清理',
                              tone: 'danger',
                              onConfirm: async () => {
                                await apiRequest(`/api/v1/batches/${b.class_id}/purge`, { method: 'DELETE', role: 'teacher' });
                                await loadClasses();
                                await loadActiveSession();
                                setConfirmState(null);
                                notify('批次数据已彻底清理');
                              },
                            })
                          }
                          className="yq-btn-danger yq-btn-sm rounded-xl border border-[#F5BDBD] bg-[#FEECEB] px-3 py-1.5 text-xs font-bold text-[#B91C1C] cursor-pointer"
                        >
                          彻底清理
                        </button>
                      </div>
                    </div>
                    {b.billing_mode === 'afterschool_430' && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs">
                        <span className="font-bold text-[#0E3386]">430 社团课出勤核销（满 4 节自动扣 1 点）：</span>
                        <input
                          value={club430StudentInput}
                          onChange={(e) => setClub430StudentInput(e.target.value)}
                          placeholder="输入出勤学号（逗号分隔，如 S01,S02）"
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
                              notify(`已登记 ${nos.length} 名社团学员 1 节课时（本次触发扣点 ${r.total_deducted} 点，剩余 ${r.balance} 点）`);
                            } catch (err) {
                              notify(err instanceof Error ? err.message : '课时登记失败', 'warn');
                            } finally {
                              request.inFlight = false;
                              setRecordingAttendance(false);
                            }
                          }}
                          className="rounded-lg bg-[#0E3386] px-3 py-1 font-bold text-white cursor-pointer"
                        >
                          登记 1 节有效课时
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {batchClasses.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-[#E2E8F0] p-8 text-center text-sm text-[#616E7C]">
                    暂无研学或 430 课后社团批次，上方选择核销口径即可快速新建
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'settings' && (
            <div className="max-w-2xl space-y-6">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black text-[#0F172A]">授权状态</h2>
                  </div>
                  <button
                    type="button"
                    disabled={syncingHq}
                    onClick={() => void handleSyncOnlineLicense()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#1742A4] disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncingHq ? 'animate-spin' : ''}`} />
                    {syncingHq ? '正在连接总部…' : '联网刷新总部授权'}
                  </button>
                </div>

                <div className="mt-4 grid gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-sm text-[#334155] sm:grid-cols-2">
                  <div>
                    <span className="text-xs text-[#64748B]">学校与场地：</span>
                    <div className="font-bold text-[#0F172A]">
                      {String(licStatus?.school_name ?? '—')} · {String(licStatus?.venue_name ?? '—')}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-[#64748B]">本机设备序列号：</span>
                    <div className="font-mono font-bold text-[#0E3386]">{String(licStatus?.server_serial ?? '—')}</div>
                  </div>
                  <div>
                    <span className="text-xs text-[#64748B]">系统版本与课纲：</span>
                    <div className="font-semibold">
                      v{String(licStatus?.server_version ?? '')} · {String(licStatus?.curriculum_version_label ?? '')}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-[#64748B]">学生席位与服务期：</span>
                    <div className="font-semibold tabular-nums">
                      {(licStatus?.license as Record<string, unknown> | undefined)?.student_seats
                        ? `${(licStatus?.license as Record<string, unknown>).student_seats} 席`
                        : '未导入授权'}
                      （在线 {String(licStatus?.online_seats ?? 0)}）
                      {(licStatus?.license as Record<string, unknown> | undefined)?.service_end_date
                        ? ` · 至 ${(licStatus?.license as Record<string, unknown>).service_end_date}`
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
                          总部远程锁定中：{cp.lock_reason || '本校新开课与学生接入已暂停，请联系管理员核实'}
                        </div>
                      )}
                      {cp.announcement && (
                        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 font-semibold text-[#1E3A8A]">
                          总部公告：{cp.announcement}
                        </div>
                      )}
                      {cp.last_command_ack && (
                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-[#475569]">
                          最近云控指令：<strong className="text-[#0F172A]">{cp.last_command_ack.command_type}</strong> — {cp.last_command_ack.message}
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
                          ? '总部多单位授权中心已核验在线'
                          : hqSync.hq_connected
                            ? '总部已连通，但该设备序列号尚未在总部建档'
                            : '暂未连通总部授权中心（沿用本地缓存）'}
                      </span>
                      <span className="font-mono text-[11px] opacity-80">
                        {hqSync.synced_at.replace('T', ' ').slice(0, 19)}
                      </span>
                    </div>
                    <div className="mt-1.5">{hqSync.message}</div>
                    {hqSync.hq_data?.license && (
                      <div className="mt-2.5 grid gap-2 rounded-lg bg-white/80 p-2.5 text-[#0F172A] sm:grid-cols-3">
                        <div>
                          <div className="text-[11px] text-[#64748B]">总部档案 / SKU</div>
                          <div className="font-bold">
                            {hqSync.hq_data.org_code} · {hqSync.hq_data.license.sku}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#64748B]">授权席位 / 教师名额</div>
                          <div className="font-bold tabular-nums">
                            {hqSync.hq_data.license.student_seats} 席 / {hqSync.hq_data.license.teacher_accounts} 师
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#64748B]">总部点卡余额 / 课程包</div>
                          <div className="font-bold tabular-nums">
                            {hqSync.hq_data.point_balance ?? 0} 点 · {hqSync.hq_data.license.packs?.length ?? 0} 个包
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <h2 className="text-lg font-black text-[#0F172A]">修改登录密码</h2>
                <div className="mt-3 space-y-3">
                  <input
                    aria-label="当前密码"
                    name="current_password"
                    type="password"
                    autoComplete="current-password"
                    enterKeyHint="next"
                    value={oldPwd}
                    onChange={(e) => setOldPwd(e.target.value)}
                    placeholder="当前密码"
                    className="w-full rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm"
                  />
                  <input
                    aria-label="新密码（至少 6 位）"
                    name="new_password"
                    type="password"
                    autoComplete="new-password"
                    enterKeyHint="done"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder="新密码（至少 6 位）"
                    className="w-full rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiRequest('/api/v1/auth/change-password', {
                          method: 'POST',
                          role: 'teacher',
                          body: { old_password: oldPwd, new_password: newPwd },
                        });
                        setOldPwd('');
                        setNewPwd('');
                        notify('密码修改成功');
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '修改失败', 'warn');
                      }
                    }}
                    className="rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                  >
                    确认修改
                  </button>
                </div>
              </div>
            </div>
          )}
    </>
  );
};
