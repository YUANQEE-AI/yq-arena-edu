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
  getServerBaseUrl,
  isDemoMode,
  isDesktopClient,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';
const SimViewport3D = React.lazy(() => import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })));


export const TeacherClassroomTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const {
    activeSession,
    allCatalogUnits,
    classes,
    compact45View,
    dashSeats,
    elapsedText,
    fetchPlansRaw,
    fullscreenReplay,
    handleTeacherAuthErr,
    helpQueue,
    labClaimMode,
    loadSeatReplay,
    moreMenuOpen,
    moreMenuRef,
    normalClasses,
    notify,
    projectionSim,
    replayData,
    replayPlaying,
    replayRunId,
    replayT,
    replayTRef,
    seatFilter,
    selectedSeatNo,
    sendControl,
    setCompact45View,
    setConfirmState,
    setFullscreenReplay,
    setLabClaimMode,
    setLectureModal,
    setModalPlans,
    setMoreMenuOpen,
    setReplayPlaying,
    setReplayRunId,
    setSeatFilter,
    setSelectedSeatNo,
    setShowClearAllModal,
    setShowStartClassModal,
    setShowTempSeatModal,
    setStartClassId,
    setStartPlanId,
    setTempSeatStudents,
    students,
    tab,
  } = ctx;
  return (
    <>
          {tab === 'classroom' && (
            activeSession ? (
              <div className="space-y-4">
                {/* 顶部控制栏（对应线框图 W10） */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFF3F8] pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-xl font-black text-[#0F172A]">
                        {activeSession.class_name} · {activeSession.active_unit_title}
                      </h1>
                      <StatusPill tone={activeSession.paused ? 'orange' : 'green'}>
                        {activeSession.paused ? '全班暂停中' : `进行中 ${elapsedText}`}
                      </StatusPill>
                      {activeSession.focus_locked && (
                        <StatusPill tone="blue">
                          <Lock className="h-3 w-3" />
                          防脱离已开启
                        </StatusPill>
                      )}
                      <span className="rounded-lg border border-[#C5D6F5] bg-[#EAEFFA] px-3 py-0.5 font-mono text-sm font-black text-[#0E3386]">
                        班级码 {activeSession.class_code}
                      </span>
                    </div>
                  </div>
                  <div className="yq-btn-group flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const curUnit = allCatalogUnits.find((u) => u.unit_id === activeSession.active_unit_id);
                        if (curUnit?.lesson) {
                          setLectureModal({
                            unit: curUnit,
                            slideIndex: 0,
                            revealedPredict: false,
                            revealedQuiz: {},
                          });
                        } else {
                          notify('当前单元暂无交互课件', 'info');
                        }
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-[#0E3386] px-3.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#0B286B] cursor-pointer"
                      title="打开本课 4 页授课课件，在学生动手前进行原理导入讲解"
                    >
                      <BookOpen className="h-4 w-4 text-blue-200" />
                      <span>授课课件</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const token = getAuthToken('teacher');
                        const desktopBase = isDesktopClient() ? getServerBaseUrl() : '';
                        const url = new URL(desktopBase ? `${desktopBase}/showcase` : window.location.href);
                        if (!desktopBase && url.protocol !== 'file:') url.pathname = '/showcase';
                        url.search = '';
                        url.hash = `/showcase${token ? `?st=${encodeURIComponent(token)}` : ''}`;
                        window.open(url.href, '_blank', 'noopener');
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-[#0C1316] px-3.5 text-sm font-bold text-white shadow-xs ring-1 ring-[#EA5B18]/60 transition hover:bg-[#EA5B18] cursor-pointer"
                      title="打开教室大屏展演模式"
                    >
                      <Presentation className="h-4 w-4 text-[#EA5B18] group-hover:text-white" />
                      <span>大屏展演模式</span>
                    </button>
                    <button
                      type="button"
                      disabled={activeSession.active_unit_index + 1 >= activeSession.units.length}
                      onClick={() => void sendControl('dispatch_unit')}
                      className="yq-btn-secondary cursor-pointer"
                    >
                      下发下一单元 ({activeSession.active_unit_index + 1}/{activeSession.units.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.paused ? 'resume' : 'pause')}
                      className={`cursor-pointer ${
                        activeSession.paused
                          ? 'yq-seg yq-seg-active min-h-[38px] rounded-[10px] px-4 text-sm font-bold'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      {activeSession.paused ? '恢复全班' : '全班暂停'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.focus_locked ? 'focus_unlock' : 'focus_lock')}
                      title="开启后学生端进入专注模式，桌面端自动启用 Kiosk 置顶、底层系统禁键与防强杀守护（教师现场应急解锁：Ctrl+Shift+Alt+U）"
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        activeSession.focus_locked
                          ? 'yq-seg yq-seg-active min-h-[38px] rounded-[10px] px-3.5 text-sm font-bold'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      {activeSession.focus_locked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                      <span>{activeSession.focus_locked ? '解除防脱离' : '防脱离锁屏'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.black_screen ? 'unblack_screen_all' : 'black_screen_all')}
                      title="全班终端立即进入肃静黑屏并锁定操作（桌面端覆盖多显示器）"
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        activeSession.black_screen
                          ? 'min-h-[38px] rounded-[10px] bg-[#0F172A] px-3.5 text-sm font-bold text-white shadow-xs'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      <MonitorOff className="h-4 w-4" />
                      <span>{activeSession.black_screen ? '解除黑屏' : '肃静黑屏'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.input_locked ? 'unlock_input_all' : 'lock_input_all')}
                      title="锁定或解锁全班机位键盘与鼠标操作（桌面端走底层钩子拦截）"
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        activeSession.input_locked
                          ? 'min-h-[38px] rounded-[10px] bg-[#0E3386] px-3.5 text-sm font-bold text-white shadow-xs'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      <Keyboard className="h-4 w-4" />
                      <span>{activeSession.input_locked ? '解锁键鼠' : '锁定键鼠'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl('reset_all')}
                      className="yq-btn-secondary cursor-pointer"
                    >
                      全班复位
                    </button>
                    <div ref={moreMenuRef} className="relative">
                      <button
                        type="button"
                        onClick={() => setMoreMenuOpen((v) => !v)}
                        aria-haspopup="menu"
                        aria-expanded={moreMenuOpen}
                        className="yq-btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                        <span>更多</span>
                      </button>
                      {moreMenuOpen && (
                        <div
                          role="menu"
                          className="yq-scale-in absolute right-0 top-[calc(100%+6px)] z-30 min-w-[168px] overflow-hidden rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-[0_12px_28px_-10px_rgba(15,23,42,0.22),0_2px_6px_rgba(15,23,42,0.06)]"
                        >
                          {!activeSession.is_batch && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={async () => {
                                setMoreMenuOpen(false);
                                try {
                                  const r = await apiRequest<{ students: StudentRow[] }>(
                                    `/api/v1/classes/${activeSession.class_id}/roster`,
                                    { role: 'teacher' },
                                  );
                                  setTempSeatStudents(r.students);
                                  setShowTempSeatModal(true);
                                } catch (err) {
                                  if (!handleTeacherAuthErr(err)) notify('加载本班花名册失败', 'warn');
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                            >
                              <Users className="h-4 w-4 text-[#475569]" />
                              调座 / 缺勤
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={async () => {
                              setMoreMenuOpen(false);
                              try {
                                const allP = await fetchPlansRaw();
                                setModalPlans(allP);
                                const cid = activeSession.class_id;
                                setStartClassId(cid);
                                const matching = allP.filter((p) => p.class_id === cid);
                                setStartPlanId((matching[0] ?? allP[0])?.plan_id ?? '');
                                setShowStartClassModal(true);
                              } catch (err) {
                                if (!handleTeacherAuthErr(err)) notify('加载课堂计划失败', 'warn');
                              }
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                            title="快速切换班级或机型实验"
                          >
                            <RefreshCw className="h-4 w-4 text-[#0E3386]" />
                            换课
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={async () => {
                              setMoreMenuOpen(false);
                              const next = !labClaimMode;
                              try {
                                await apiRequest('/api/v1/admin/lab-claim-mode', {
                                  method: 'POST',
                                  role: 'teacher',
                                  body: { enabled: next },
                                });
                                setLabClaimMode(next);
                                notify(next ? '已开启机房认座模式' : '已关闭机房认座模式');
                              } catch (err) {
                                notify(err instanceof Error ? err.message : '切换机房认座模式失败', 'warn');
                              }
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                          >
                            <Compass className="h-4 w-4 text-[#0E3386]" />
                            {labClaimMode ? '关闭机房认座模式' : '开启机房认座模式'}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void sendControl('recall_all');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                          >
                            <BellRing className="h-4 w-4 text-[#EA5B18]" />
                            唤回全班窗口
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void sendControl('launch_client_all');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                            title="通过已部署的机房守护代理，远程启动尚未打开的桌面学生端"
                          >
                            <MonitorPlay className="h-4 w-4 text-[#0E3386]" />
                            远程拉起学生客户端
                          </button>
                          <div className="my-1.5 h-px bg-[#E2E8F0]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setConfirmState({
                                title: '确认远程重启全班学生终端？',
                                description: '将向已安装桌面客户端或机房守护代理的全部学生终端发送 10 秒倒计时重启指令，请在收齐作品后执行。',
                                confirmLabel: '确认 10 秒后重启',
                                tone: 'warn',
                                onConfirm: async () => {
                                  setConfirmState(null);
                                  await sendControl('reboot_all', { confirmed: true, delay_s: 10 });
                                },
                              });
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#9A3412] transition hover:bg-[#FFF3EC] cursor-pointer"
                          >
                            <Power className="h-4 w-4" />
                            全班定时重启
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setConfirmState({
                                title: '确认远程关闭全班学生终端？',
                                description: '将向已安装桌面客户端或机房守护代理的全部学生终端发送 10 秒倒计时关机指令，适合课后统一关闭机房电脑。',
                                confirmLabel: '确认 10 秒后关机',
                                tone: 'danger',
                                onConfirm: async () => {
                                  setConfirmState(null);
                                  await sendControl('shutdown_all', { confirmed: true, delay_s: 10 });
                                },
                              });
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#B91C1C] transition hover:bg-[#FEECEB] cursor-pointer"
                          >
                            <Power className="h-4 w-4" />
                            全班定时关机
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void sendControl('cancel_power_all');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#475569] transition hover:bg-[#EFF3F8] cursor-pointer"
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                            取消定时重启/关机
                          </button>
                          <div className="my-1.5 h-px bg-[#E2E8F0]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setShowClearAllModal(true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#B91C1C] transition hover:bg-[#FEECEB] cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                            清空全班
                          </button>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: '确定下课并收作品？',
                          description: '所有尚未提交的在线座位作品将自动提交，并标注“下课自动提交”；离线座位将记为待补传。',
                          confirmLabel: '确认下课收作品',
                          tone: 'primary',
                          onConfirm: async () => {
                            setConfirmState(null);
                            await sendControl('end');
                          },
                        })
                      }
                      className="yq-btn-primary cursor-pointer"
                    >
                      下课收作品
                    </button>
                  </div>
                </div>

                {/* 课堂实时 KPI 进度条 + 带计数的状态快捷筛选 */}
                {(() => {
                  const occupied = dashSeats.filter((s) => s.display_names.length > 0);
                  const doneCount = occupied.filter((s) => s.status === 'completed' || s.status === 'submitted').length;
                  const completedOnly = occupied.filter((s) => s.status === 'completed').length;
                  const subCount = occupied.filter((s) => s.status === 'submitted').length;
                  const editingCount = occupied.filter(
                    (s) => s.status === 'editing' || s.status === 'running' || s.status === 'returned' || s.status === 'pending_sync',
                  ).length;
                  const notStartedCount = occupied.filter((s) => s.status === 'not_started').length;
                  const onlineCount = dashSeats.filter((s) => s.online).length;
                  const awaySeatsCount = dashSeats.filter((s) => s.online && !s.focused).length;
                  const pct = occupied.length ? Math.round((doneCount / occupied.length) * 100) : 0;
                  const filterTabs = [
                    { id: 'all' as const, label: '全部', count: occupied.length },
                    { id: 'away' as const, label: '已脱离', count: awaySeatsCount },
                    { id: 'help' as const, label: '求助中', count: helpQueue.length },
                    { id: 'completed' as const, label: '已完成', count: completedOnly },
                    { id: 'submitted' as const, label: '已提交', count: subCount },
                    { id: 'editing' as const, label: '编辑中', count: editingCount },
                    { id: 'not_started' as const, label: '未开始', count: notStartedCount },
                  ];
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="font-bold text-[#0F172A] tabular-nums">
                          完成率 <strong className="text-sm text-[#1D5C3B]">{pct}%</strong> ({doneCount}/{occupied.length})
                        </span>
                        <div className="hidden h-2 w-28 overflow-hidden rounded-full bg-[#E2E8F0] sm:block">
                          <div className="h-full rounded-full bg-[#16A34A] transition-[width] duration-300" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-[#475569] tabular-nums">
                          在线 <strong className="text-[#0F172A]">{onlineCount}</strong> 座
                        </span>
                        <span className="text-[#475569] tabular-nums">
                          已提交 <strong className="text-[#0E3386]">{subCount}</strong> 份
                        </span>
                        <span className={`tabular-nums ${helpQueue.length ? 'font-bold text-[#EA5B18]' : 'text-[#475569]'}`}>
                          待求助 <strong>{helpQueue.length}</strong>
                        </span>
                        {awaySeatsCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FEECEB] px-2.5 py-0.5 font-bold text-[#B91C1C] tabular-nums">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            脱离告警 {awaySeatsCount}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <RubberSegment
                          aria-label="座位状态筛选"
                          value={seatFilter}
                          onChange={(v) => setSeatFilter(v as typeof seatFilter)}
                          items={filterTabs.map(({ id, label, count }) => ({
                            value: id,
                            label: (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <span>{label}</span>
                                <span
                                  className={`text-[11px] ${
                                    (id === 'help' || id === 'away') && count > 0 && seatFilter !== id
                                      ? 'font-extrabold text-[#EA5B18]'
                                      : 'opacity-75'
                                  }`}
                                >
                                  {count}
                                </span>
                              </span>
                            ),
                          }))}
                          size="sm"
                          radius={999}
                          inset={3}
                          trackColor="#EFF3F8"
                          thumbColor="#0E3386"
                          textColor="#475569"
                          activeTextColor="#FFFFFF"
                        />
                        <button
                          type="button"
                          onClick={() => setCompact45View((v) => !v)}
                          className={`yq-seg yq-btn-sm cursor-pointer ${compact45View ? 'yq-seg-active' : ''}`}
                          title="切换 45 席紧凑视图"
                        >
                          {compact45View ? '紧凑 45 席全览' : '标准卡片视图'}
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* 求助队列条（按先后排序，一键标记已处理 TE-13） */}
                {helpQueue.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-2 text-sm">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-[#9A3412]">
                      <Hand className="h-4 w-4" />
                      举手求助队列（按先后）：
                    </span>
                    {helpQueue.map((h) => (
                      <button
                        key={h.help_id}
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/v1/sessions/${activeSession.session_id}/help/${h.seat_no}/resolve`, {
                            method: 'POST',
                            role: 'teacher',
                          });
                          notify(`已标记 ${String(h.seat_no).padStart(2, '0')} 号座求助已处理`);
                        }}
                        className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1.5 rounded-full bg-white border border-[#EA5B18] px-3 py-1 text-xs font-bold text-[#9A3412] hover:bg-[#EA5B18] hover:text-white transition cursor-pointer"
                        title="点击标记已处理并熄灭求助灯"
                      >
                        <span className="h-2 w-2 rounded-full bg-[#EA5B18]" />
                        {String(h.seat_no).padStart(2, '0')} 号座 · 点此已处理
                      </button>
                    ))}
                  </div>
                )}

                {/* 主体：左 45 席紧凑全览/标准看板 + 右 投屏预览（W10） */}
                <div className="grid gap-4 lg:grid-cols-12">
                  <div
                    className={`grid lg:col-span-8 ${
                      compact45View
                        ? 'grid-cols-5 gap-1.5 sm:grid-cols-9'
                        : 'grid-cols-2 gap-2.5 sm:grid-cols-5'
                    }`}
                  >
                    {dashSeats
                      .filter((s) => {
                        if (seatFilter === 'all') return true;
                        if (seatFilter === 'away') return s.online && !s.focused;
                        if (seatFilter === 'help') return s.help_active;
                        if (s.display_names.length === 0) return false;
                        if (seatFilter === 'editing') {
                          return s.status === 'editing' || s.status === 'running' || s.status === 'returned' || s.status === 'pending_sync';
                        }
                        return s.status === seatFilter;
                      })
                      .map((s) => {
                      const isSel = selectedSeatNo === s.seat_no;
                      const isEmpty = s.display_names.length === 0;
                      const isAway = s.online && !s.focused;
                      if (compact45View) {
                        const dotCls = s.help_active
                          ? 'bg-[#DC2626] animate-pulse'
                          : isAway
                            ? 'bg-[#DC2626]'
                            : s.status === 'submitted' || s.status === 'completed'
                              ? 'bg-[#16A34A]'
                              : s.status === 'running'
                                ? 'bg-[#EA5B18]'
                                : s.status === 'editing' || s.online
                                  ? 'bg-[#2563EB]'
                                  : 'bg-[#CBD5E1]';
                        return (
                          <button
                            key={s.seat_no}
                            type="button"
                            onClick={() => setSelectedSeatNo(s.seat_no)}
                            className={`relative flex flex-col justify-between rounded-xl border p-2 text-left transition cursor-pointer ${
                              isSel
                                ? 'border-[#0E3386] bg-[#EAEFFA]/70 ring-2 ring-[#0E3386]/30'
                                : s.help_active
                                  ? 'border-[#EA5B18] bg-[#FFF3EC] ring-1 ring-[#EA5B18]/40'
                                  : isAway
                                    ? 'border-[#DC2626] bg-[#FEF2F2]'
                                    : s.status === 'completed' || s.status === 'submitted'
                                      ? 'border-[#B6DFC7] bg-[#E9F5EE]/75 hover:border-[#1D5C3B]'
                                      : isEmpty
                                        ? 'border-dashed border-[#CBD5E1] bg-[#F8FAFC]/70 text-[#94A3B8]'
                                        : 'border-[#E2E8F0] bg-white hover:border-[#0E3386]/50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono text-xs font-black text-[#0F172A] tabular-nums">
                                {String(s.seat_no).padStart(2, '0')}
                              </span>
                              <div className="flex items-center gap-0.5">
                                {s.seat_locked && <Lock className="h-3 w-3 text-[#0E3386]" />}
                                {s.help_active && <Hand className="h-3 w-3 text-[#EA5B18]" />}
                                <span className={`h-2 w-2 rounded-full ${dotCls}`} />
                              </div>
                            </div>
                            <div className="mt-1 truncate text-[11px] font-bold text-[#334155]">
                              {isEmpty ? '空座' : s.display_names.join(' ')}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-[#64748B] tabular-nums">
                              <span className="truncate whitespace-nowrap">{isAway ? '脱离中' : tWorkStatus(s.status)}</span>
                              {s.best_duration_s !== null && (
                                <span className="shrink-0 font-mono font-bold text-[#1D5C3B]">
                                  {Math.round(s.best_duration_s)}s
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      }
                      const pillTone =
                        s.status === 'submitted'
                          ? 'blue'
                          : s.status === 'completed'
                            ? 'green'
                            : s.status === 'running'
                              ? 'blue'
                              : s.status === 'returned' || s.status === 'pending_sync'
                                ? 'orange'
                                : 'neutral';
                      const topAccentCls = isAway
                        ? 'bg-[#DC2626]'
                        : s.help_active
                          ? 'bg-[#EA5B18]'
                          : s.status === 'submitted' || s.status === 'completed'
                            ? 'bg-[#16A34A]'
                            : s.status === 'running'
                              ? 'bg-[#EA5B18]'
                              : s.status === 'editing' || s.online
                                ? 'bg-[#0E3386]'
                                : 'bg-transparent';
                      return (
                        <div
                          key={s.seat_no}
                          onClick={() => setSelectedSeatNo(s.seat_no)}
                          className={`relative flex min-h-[114px] flex-col justify-between overflow-hidden rounded-2xl border p-3 pt-3.5 transition duration-150 cursor-pointer ${
                            isSel
                              ? 'border-[#0E3386] bg-white shadow-[0_8px_20px_-10px_rgba(14,51,134,0.32)] ring-2 ring-[#0E3386]/20'
                              : isAway
                                ? 'border-[#DC2626] bg-[#FEF2F2] ring-2 ring-[#DC2626]/20 hover:-translate-y-0.5 hover:shadow-sm'
                                : s.help_active
                                  ? 'border-[#EA5B18] bg-[#FFF7F2] ring-2 ring-[#EA5B18]/15 hover:-translate-y-0.5 hover:shadow-sm'
                                  : isEmpty
                                    ? 'border-dashed border-[#CBD5E1]/90 bg-[#F8FAFC]/70 hover:border-[#94A3B8]'
                                    : 'border-[#E2E8F0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:-translate-y-0.5 hover:border-[#0E3386]/50 hover:shadow-[0_6px_14px_-8px_rgba(15,23,42,0.16)]'
                          }`}
                        >
                          {!isEmpty && (
                            <span
                              aria-hidden="true"
                              className={`pointer-events-none absolute inset-x-0 top-0 h-[3px] ${topAccentCls}`}
                            />
                          )}
                          {/* 求助灯（点击直接标记已处理 TE-13） */}
                          {s.help_active && (
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                await apiRequest(`/api/v1/sessions/${activeSession.session_id}/help/${s.seat_no}/resolve`, {
                                  method: 'POST',
                                  role: 'teacher',
                                });
                                notify(`已处理 ${String(s.seat_no).padStart(2, '0')} 号座求助`);
                              }}
                              title="举手求助中，点击标记已处理"
                              className="help-beacon absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-[#EA5B18] border-2 border-white cursor-pointer"
                            />
                          )}

                          <div>
                            <div className="flex items-center justify-between">
                              <span
                                className={`font-mono text-xs font-bold tabular-nums ${
                                  isSel ? 'text-[#0E3386]' : 'text-[#64748B]'
                                }`}
                              >
                                {String(s.seat_no).padStart(2, '0')}
                              </span>
                              <div className="flex items-center gap-1">
                                {s.seat_locked && (
                                  <span title="该机位已被教师单独锁定" className="text-[#0E3386]">
                                    <Lock className="h-3.5 w-3.5" />
                                  </span>
                                )}
                                {isAway && (
                                  <span
                                    title={`学生已切出课堂窗口（本节课累计切出 ${s.away_count} 次）`}
                                    className="rounded bg-[#FEE2E2] px-1 py-0.5 text-[10px] font-extrabold text-[#B91C1C]"
                                  >
                                    脱离中
                                  </span>
                                )}
                                {s.version_mismatch && (
                                  <span title="本机软件版本偏旧，建议更新" className="text-[#9A3412]">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                  </span>
                                )}
                                <span
                                  className={`h-2 w-2 rounded-full ${s.online ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                  title={s.online ? '在线' : '离线/未连'}
                                />
                              </div>
                            </div>
                            <div
                              className={`mt-1.5 truncate text-[15px] leading-snug ${
                                isEmpty ? 'font-medium text-[#94A3B8]' : 'font-bold text-[#0F172A]'
                              }`}
                            >
                              {isEmpty ? '空座位' : s.display_names.join(' ')}
                            </div>
                          </div>

                          {!isEmpty && (
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1">
                              <StatusPill tone={pillTone}>{tWorkStatus(s.status)}</StatusPill>
                              <div className="flex shrink-0 items-center gap-1 text-[10.5px] font-semibold whitespace-nowrap tabular-nums text-[#64748B]">
                                {s.best_duration_s !== null && (
                                  <span className="rounded bg-[#E9F5EE] px-1 py-0.5 font-mono font-bold text-[#1D5C3B]">
                                    {Math.round(s.best_duration_s)}s
                                  </span>
                                )}
                                <span>{s.run_count}次</span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* 右侧投屏预览面板（按记录确定性 3D 重放） */}
                  <div className="flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] lg:col-span-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-black tabular-nums text-[#0F172A]">
                        投屏预览 · {String(selectedSeatNo).padStart(2, '0')} 号
                      </h2>
                      <span className="rounded-full bg-[#EAEFFA] px-2.5 py-0.5 text-[11px] font-semibold text-[#0E3386]">
                        3D 实景同步重放
                      </span>
                    </div>

                    {/* 单座实时系统级防脱离控制条 */}
                    {(() => {
                      const selSeat = dashSeats.find((d) => d.seat_no === selectedSeatNo);
                      if (!selSeat) return null;
                      const selAway = selSeat.online && !selSeat.focused;
                      return (
                        <div className="mt-2.5 space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-semibold">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  !selSeat.online ? 'bg-slate-300' : selAway ? 'bg-red-500' : 'bg-emerald-500'
                                }`}
                              />
                              <span className={selAway ? 'font-bold text-[#B91C1C]' : 'text-[#334155]'}>
                                {!selSeat.online
                                  ? selSeat.agent_online
                                    ? '客户端未开（后台守护在线）'
                                    : '离线'
                                  : selAway
                                    ? `已切出窗口（${selSeat.away_count} 次）`
                                    : selSeat.away_count > 0
                                      ? `专注中（曾切出 ${selSeat.away_count} 次）`
                                      : '窗口专注中'}
                              </span>
                            </div>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                                selSeat.os_guard_active || selSeat.agent_online
                                  ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                                  : selSeat.client_platform === 'desktop'
                                    ? 'bg-[#EAEFFA] text-[#0E3386]'
                                    : 'bg-white text-[#64748B] ring-1 ring-[#E2E8F0]'
                              }`}
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {selSeat.os_guard_active
                                ? '系统级护航'
                                : selSeat.agent_online
                                  ? '守护在线'
                                  : selSeat.client_platform === 'desktop'
                                    ? '桌面端'
                                    : '网页端'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void sendControl(selSeat.seat_locked ? 'unlock_seat' : 'lock_seat', {
                                  seat_no: selectedSeatNo,
                                })
                              }
                              className={`yq-btn-sm inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                                selSeat.seat_locked
                                  ? 'border-[#0E3386] bg-[#0E3386] text-white'
                                  : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#0E3386] hover:text-[#0E3386]'
                              }`}
                            >
                              {selSeat.seat_locked ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                              {selSeat.seat_locked ? '解锁' : '锁定'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void sendControl(selSeat.black_screen ? 'unblack_screen_seat' : 'black_screen_seat', {
                                  seat_no: selectedSeatNo,
                                })
                              }
                              className={`yq-btn-sm inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                                selSeat.black_screen
                                  ? 'border-[#0F172A] bg-[#0F172A] text-white'
                                  : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#0F172A]'
                              }`}
                            >
                              <MonitorOff className="h-3 w-3" />
                              {selSeat.black_screen ? '解黑屏' : '黑屏'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void sendControl(selSeat.input_locked ? 'unlock_input_seat' : 'lock_input_seat', {
                                  seat_no: selectedSeatNo,
                                })
                              }
                              className={`yq-btn-sm inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                                selSeat.input_locked
                                  ? 'border-[#0E3386] bg-[#0E3386] text-white'
                                  : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#0E3386]'
                              }`}
                            >
                              <Keyboard className="h-3 w-3" />
                              {selSeat.input_locked ? '解键鼠' : '锁键鼠'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void sendControl('recall_seat', { seat_no: selectedSeatNo })}
                              className="yq-btn-sm inline-flex items-center gap-1 rounded-lg border border-[#F4C4AC] bg-[#FFF3EC] px-2.5 py-1 text-xs font-bold text-[#9A3412] transition hover:bg-[#EA5B18] hover:text-white cursor-pointer"
                              title="强制将学生窗口唤回前台并回到当前任务编辑区"
                            >
                              <BellRing className="h-3 w-3" />
                              唤回
                            </button>
                            {selSeat.agent_online && !selSeat.online && (
                              <button
                                type="button"
                                onClick={() => void sendControl('launch_client_seat', { seat_no: selectedSeatNo })}
                                className="yq-btn-sm inline-flex items-center gap-1 rounded-lg border border-[#B6DFC7] bg-[#E9F5EE] px-2.5 py-1 text-xs font-bold text-[#1D5C3B] transition hover:bg-[#1D5C3B] hover:text-white cursor-pointer"
                              >
                                <MonitorPlay className="h-3 w-3" />
                                拉起客户端
                              </button>
                            )}
                            {(selSeat.os_guard_active || selSeat.agent_online) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    title: `远程重启 ${String(selectedSeatNo).padStart(2, '0')} 号机位？`,
                                    description: '该终端将在 10 秒倒计时后执行 Windows 重启，请确认学生作品已保存。',
                                    confirmLabel: '确认重启',
                                    tone: 'warn',
                                    onConfirm: async () => {
                                      setConfirmState(null);
                                      await sendControl('reboot_seat', { seat_no: selectedSeatNo, confirmed: true, delay_s: 10 });
                                    },
                                  })
                                }
                                className="yq-btn-sm inline-flex items-center gap-1 rounded-lg border border-[#F5BDBD] bg-[#FEECEB] px-2.5 py-1 text-xs font-bold text-[#B91C1C] transition hover:bg-[#B91C1C] hover:text-white cursor-pointer"
                              >
                                <Power className="h-3 w-3" />
                                重启
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="mt-3 aspect-[4/3] w-full overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#EFF3F8]">
                      {replayData && !fullscreenReplay ? (
                        <React.Suspense
                          fallback={
                            <div className="flex h-full items-center justify-center bg-[#EFF3F8] text-xs font-semibold text-[#64748B]">
                              正在载入 3D 视口...
                            </div>
                          }
                        >
                          <SimViewport3D
                            scene={replayData.scene}
                            taskAnchors={replayData.task.scene.anchors}
                            modelId={replayData.task.robot.model_id}
                            frames={projectionSim?.frames ?? []}
                            currentTime={replayT}
                            liveTimeRef={replayTRef}
                            totalDurationS={projectionSim?.durationS ?? 0}
                            isPlaying={replayPlaying}
                            collisionPos={projectionSim?.collisionPos ?? null}
                            cameraMode="top"
                            showCameraControls={false}
                            showFpsBadge={false}
                            compact
                          />
                        </React.Suspense>
                      ) : (
                        <div className="flex h-full items-center justify-center bg-[#EFF3F8] text-sm text-[#64748B]">
                          请选择有记录的座位
                        </div>
                      )}
                    </div>

                    <div className="yq-btn-group mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={!projectionSim}
                        onClick={() => setFullscreenReplay(true)}
                        className="yq-btn-primary flex-1 cursor-pointer"
                      >
                        <Maximize2 className="h-4 w-4" />
                        全屏投影
                      </button>
                      <button
                        type="button"
                        disabled={!projectionSim}
                        onClick={() => setReplayPlaying((p) => !p)}
                        aria-label={replayPlaying ? '暂停投屏回放' : '播放投屏回放'}
                        title={replayPlaying ? '暂停回放' : '播放回放'}
                        className="yq-btn-secondary px-3 cursor-pointer"
                      >
                        {replayPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      </button>
                      <Select
                        disabled={!replayData?.runs.length}
                        value={replayData?.runs.length ? replayRunId : '__none__'}
                        onValueChange={(next) => {
                          if (!next || next === '__none__') return;
                          setReplayRunId(next);
                          void loadSeatReplay(activeSession.session_id, selectedSeatNo, next);
                        }}
                      >
                        <SelectTrigger className="border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-xs font-bold text-[#0F172A]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {replayData?.runs.length ? (
                            replayData.runs.map((r, i) => (
                              <SelectItem key={r.run_id} value={r.run_id}>
                                看第 {i + 1} 次 ({tOutcome(r.outcome)} {r.duration_s}s)
                              </SelectItem>
                            ))
                          ) : (
                            <SelectItem value="__none__">暂无运行</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    {replayData && (
                      <div className="mt-3.5 space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-[#0F172A]">
                            {replayData.display_names.length ? replayData.display_names.join('　') : '空座位'}
                          </span>
                          <span className="text-xs font-semibold tabular-nums text-[#64748B]">
                            运行 {replayData.runs.length} 次
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-[#475569]">
                          <span>
                            最好成绩：
                            <strong className="text-[#0F172A]">
                              {(() => {
                                const ok = replayData.runs.filter((r) => r.outcome === 'completed');
                                return ok.length ? `${Math.min(...ok.map((x) => x.duration_s))} 秒` : '未完成';
                              })()}
                            </strong>
                          </span>
                          {replayData.selected_run && (
                            <span>
                              结果：<strong className="text-[#0F172A]">{tOutcome(replayData.selected_run.outcome)}</strong>
                            </span>
                          )}
                        </div>
                        {replayData.work?.status === 'submitted' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/v1/sessions/${activeSession.session_id}/works/${selectedSeatNo}/return`, {
                                method: 'POST',
                                role: 'teacher',
                                body: {},
                              });
                              await loadSeatReplay(activeSession.session_id, selectedSeatNo);
                              notify(`已退回 ${String(selectedSeatNo).padStart(2, '0')} 号座作品，学生可继续修改`);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#EA5B18] bg-[#FFF3EC] px-3 py-1.5 text-xs font-bold text-[#9A3412] hover:bg-[#f9e1d4] cursor-pointer"
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                            退回作品让同学继续修改
                          </button>
                        )}
                        {replayData.snapshots.length > 0 && (
                          <div className="rounded-lg border border-[#E2E8F0] bg-white p-2 text-xs tabular-nums text-[#475569]">
                            清空前自动快照：{replayData.snapshots.length} 份可追溯（最近：{replayData.snapshots[0].created_at.slice(11, 19)}）
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              /* 未开课状态 */
              <div className="flex h-full min-h-[380px] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-8 text-center">
                <MonitorPlay className="h-12 w-12 text-[#0E3386]" />
                <h2 className="mt-3 text-xl font-black text-[#0F172A]">当前没有进行中的课堂</h2>
                <p className="mt-1 text-sm text-[#475569]">选择班级与课堂计划开课，系统将自动生成 4 位班级码并向各机位推送任务。</p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const allP = await fetchPlansRaw();
                      setModalPlans(allP);
                      const cid = normalClasses[0]?.class_id ?? '';
                      setStartClassId(cid);
                      const matching = allP.filter((p) => p.class_id === cid);
                      setStartPlanId((matching[0] ?? allP[0])?.plan_id ?? '');
                      setShowStartClassModal(true);
                    } catch (err) {
                      if (!handleTeacherAuthErr(err)) notify('加载课堂计划失败', 'warn');
                    }
                  }}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#EA5B18] px-6 py-3 text-sm font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" />
                  选择班级并开课
                </button>
              </div>
            )
          )}
    </>
  );
};
