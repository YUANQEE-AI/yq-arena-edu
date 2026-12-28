import React from 'react';
import { TeacherCollection } from './TeacherCollection';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  getRobotSpec,
  hasCompletedChallenge,
  isParticipatingSeat,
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
} from 'lucide-react';
import { AppTopBar, StatusPill } from '../../components/AppChrome';
import { AuthLoginPage } from '../../components/AuthLoginPage';
import { ConfirmDialog, ToastBanner, type ConfirmDialogProps } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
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
  getServerBaseUrl,
  isDemoMode,
  isDesktopClient,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { SHOWCASE_HANDOFF_KEY, SHOWCASE_TOKEN_KEY } from '../showcase/showcase-types';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';
import { useI18n } from '../../i18n';
const SimViewport3D = React.lazy(() => import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })));


export const TeacherClassroomTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const { locale, tx, tOutcome, tWorkStatus, tUnit, tDyn } = useI18n();
  const [returning, setReturning] = React.useState(false);
  const noteLabel = tx('修改建议（选填）', 'Sugestão de melhoria (opcional)', 'Revision note (optional)', '修改建議（選填）');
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
    loadActiveSession,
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
                        {tDyn(activeSession.class_name)} · {tUnit(activeSession.active_unit_id, activeSession.active_unit_title)}
                      </h1>
                      <StatusPill tone={activeSession.paused ? 'orange' : 'green'}>
                        {activeSession.paused
                          ? tx('全班暂停中', 'Turma em Pausa', 'Class Paused', '全班暫停中')
                          : tx(`进行中 ${elapsedText}`, `Em curso ${elapsedText}`, `In Progress ${elapsedText}`, `進行中 ${elapsedText}`)}
                      </StatusPill>
                      {activeSession.focus_locked && (
                        <StatusPill tone="blue">
                          <Lock className="h-3 w-3" />
                          {tx('防脱离已开启', 'Foco Ativo', 'Focus Lock On', '防脫離已開啟')}
                        </StatusPill>
                      )}
                      <span className="rounded-lg border border-[#C5D6F5] bg-[#EAEFFA] px-3 py-0.5 font-mono text-sm font-black text-[#0E3386]">
                        {tx('班级码', 'Código', 'Class Code', '班級碼')} {activeSession.class_code}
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
                          notify(tx('当前单元暂无交互课件', 'Esta unidade não tem apresentação interativa', 'No interactive slides for this unit', '目前單元暫無互動課件'), 'info');
                        }
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-[#0E3386] px-3.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#0B286B] cursor-pointer"
                      title={tx(
                        '打开本课 4 页授课课件，在学生动手前进行原理导入讲解',
                        'Abrir apresentação de 4 diapositivos para introduzir os conceitos antes da prática',
                        'Open the 4-slide lesson deck to introduce key concepts before hands-on practice',
                        '開啟本課 4 頁授課課件，在學生動手前進行原理匯入講解',
                      )}
                    >
                      <BookOpen className="h-4 w-4 text-blue-200" />
                      <span>{tx('授课课件', 'Diapositivos', 'Lesson Slides', '授課課件')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const token = getAuthToken('teacher');
                        const desktop = isDesktopClient();
                        const pendingWin = !desktop ? window.open('', '_blank') : null;
                        let ticket: string | null = null;
                        if (token) {
                          try {
                            const r = await apiRequest<{ ok?: boolean; ticket?: string; expires_in?: number }>(
                              '/api/v1/showcase/handoff',
                              { method: 'POST', role: 'teacher' },
                            );
                            if (r.ok && r.ticket) {
                              ticket = r.ticket;
                            }
                          } catch (err) {
                            if (handleTeacherAuthErr(err)) {
                              pendingWin?.close();
                              return;
                            }
                            // Graceful fallback to same-origin storage handoff if endpoint unavailable
                          }
                          if (!ticket) {
                            try {
                              localStorage.setItem(
                                SHOWCASE_HANDOFF_KEY,
                                JSON.stringify({ token, expires_at: Date.now() + 60_000 }),
                              );
                            } catch {
                              // ignore storage quota errors
                            }
                            try {
                              sessionStorage.setItem(SHOWCASE_TOKEN_KEY, token);
                            } catch {
                              // ignore storage errors
                            }
                          }
                        }
                        const desktopBase = desktop ? getServerBaseUrl() : '';
                        const url = new URL(desktopBase ? `${desktopBase}/showcase` : window.location.href);
                        if (!desktopBase && url.protocol !== 'file:') url.pathname = '/showcase';
                        url.search = '';
                        url.hash = ticket
                          ? `/showcase?ticket=${encodeURIComponent(ticket)}`
                          : '/showcase';
                        if (pendingWin && !pendingWin.closed) {
                          try {
                            pendingWin.opener = null;
                          } catch {
                            // ignore read-only opener
                          }
                          pendingWin.location.replace(url.href);
                        } else {
                          window.open(url.href, '_blank', 'noopener');
                        }
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-[#0C1316] px-3.5 text-sm font-bold text-white shadow-xs ring-1 ring-[#EA5B18]/60 transition hover:bg-[#EA5B18] cursor-pointer"
                      title={tx('打开教室大屏展演模式', 'Abrir modo de ecrã de exposição da sala', 'Open classroom big-screen showcase mode', '開啟教室大屏展演模式')}
                    >
                      <Presentation className="h-4 w-4 text-[#EA5B18] group-hover:text-white" />
                      <span>{tx('大屏展演模式', 'Ecrã da Sala', 'Showcase Display', '大屏展演模式')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={activeSession.active_unit_index + 1 >= activeSession.units.length}
                      onClick={() => void sendControl('dispatch_unit')}
                      className="yq-btn-secondary cursor-pointer"
                    >
                      {tx(
                        `下发下一单元 (${activeSession.active_unit_index + 1}/${activeSession.units.length})`,
                        `Unidade Seguinte (${activeSession.active_unit_index + 1}/${activeSession.units.length})`,
                        `Next Unit (${activeSession.active_unit_index + 1}/${activeSession.units.length})`,
                        `下發下一單元 (${activeSession.active_unit_index + 1}/${activeSession.units.length})`,
                      )}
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
                      {activeSession.paused
                        ? tx('恢复全班', 'Retomar Turma', 'Resume All', '恢復全班')
                        : tx('全班暂停', 'Pausar Turma', 'Pause All', '全班暫停')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.focus_locked ? 'focus_unlock' : 'focus_lock')}
                      title={tx(
                        '开启后学生端进入专注模式，桌面端自动启用 Kiosk 置顶、底层系统禁键与防强杀守护（教师现场应急解锁：Ctrl+Shift+Alt+U）',
                        'Ativa o modo de foco nos postos de aluno (Kiosk em ecrã inteiro, bloqueio de atalhos e proteção no cliente desktop; desbloqueio de emergência: Ctrl+Shift+Alt+U)',
                        'Enables student focus mode with desktop kiosk pinning, system key blocking, and process guard (emergency unlock: Ctrl+Shift+Alt+U)',
                        '開啟後學生端進入專注模式，桌面端自動啟用 Kiosk 置頂、底層系統禁鍵與防強殺守護（教師現場應急解鎖：Ctrl+Shift+Alt+U）',
                      )}
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        activeSession.focus_locked
                          ? 'yq-seg yq-seg-active min-h-[38px] rounded-[10px] px-3.5 text-sm font-bold'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      {activeSession.focus_locked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                      <span>
                        {activeSession.focus_locked
                          ? tx('解除防脱离', 'Desativar Foco', 'Unlock Focus', '解除防脫離')
                          : tx('防脱离锁屏', 'Modo Foco', 'Focus Lock', '防脫離鎖屏')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.black_screen ? 'unblack_screen_all' : 'black_screen_all')}
                      title={tx(
                        '全班终端立即进入肃静黑屏并锁定操作（桌面端覆盖多显示器）',
                        'Coloca todos os postos em ecrã preto silencioso e bloqueia ações (cobre vários monitores no desktop)',
                        'Immediately blanks all student screens and locks input (covers multi-monitor setups on desktop)',
                        '全班終端立即進入肅靜黑屏並鎖定操作（桌面端覆蓋多顯示器）',
                      )}
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        activeSession.black_screen
                          ? 'min-h-[38px] rounded-[10px] bg-[#0F172A] px-3.5 text-sm font-bold text-white shadow-xs'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      <MonitorOff className="h-4 w-4" />
                      <span>
                        {activeSession.black_screen
                          ? tx('解除黑屏', 'Sair Ecrã Preto', 'Unblank Screens', '解除黑屏')
                          : tx('肃静黑屏', 'Ecrã Preto', 'Blank Screens', '肅靜黑屏')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl(activeSession.input_locked ? 'unlock_input_all' : 'lock_input_all')}
                      title={tx(
                        '锁定或解锁全班机位键盘与鼠标操作（桌面端走底层钩子拦截）',
                        'Bloqueia ou desbloqueia o teclado e o rato de todos os postos (interceção nativa no desktop)',
                        'Lock or unlock keyboard and mouse on all seats (OS-level hook on desktop)',
                        '鎖定或解鎖全班機位鍵盤與滑鼠操作（桌面端透過底層攔截）',
                      )}
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        activeSession.input_locked
                          ? 'min-h-[38px] rounded-[10px] bg-[#0E3386] px-3.5 text-sm font-bold text-white shadow-xs'
                          : 'yq-btn-secondary'
                      }`}
                    >
                      <Keyboard className="h-4 w-4" />
                      <span>
                        {activeSession.input_locked
                          ? tx('解锁键鼠', 'Desbl. Teclado/Rato', 'Unlock Input', '解鎖鍵鼠')
                          : tx('锁定键鼠', 'Bloq. Teclado/Rato', 'Lock Input', '鎖定鍵鼠')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendControl('reset_all')}
                      className="yq-btn-secondary cursor-pointer"
                    >
                      {tx('全班复位', 'Repor Todos', 'Reset All', '全班復位')}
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
                        <span>{tx('更多', 'Mais', 'More', '更多')}</span>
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
                                  if (!handleTeacherAuthErr(err)) notify(tx('加载本班花名册失败', 'Falha ao carregar lista da turma', 'Failed to load class roster', '載入本班花名冊失敗'), 'warn');
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                            >
                              <Users className="h-4 w-4 text-[#475569]" />
                              {tx('调座 / 缺勤', 'Lugares / Faltas', 'Seats / Absent', '調座 / 缺勤')}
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
                                if (!handleTeacherAuthErr(err)) notify(tx('加载课堂计划失败', 'Falha ao carregar planos de aula', 'Failed to load lesson plans', '載入課堂計劃失敗'), 'warn');
                              }
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                            title={tx('快速切换班级或机型实验', 'Alternar rapidamente de turma ou unidade', 'Quickly switch class or robotics lesson', '快速切換班級或機型實驗')}
                          >
                            <RefreshCw className="h-4 w-4 text-[#0E3386]" />
                            {tx('换课', 'Trocar Aula', 'Switch Lesson', '換課')}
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
                                notify(
                                  next
                                    ? tx('已开启机房认座模式', 'Modo de reivindicação de lugar ativado', 'Lab seat claim mode enabled', '已開啟機房認座模式')
                                    : tx('已关闭机房认座模式', 'Modo de reivindicação de lugar desativado', 'Lab seat claim mode disabled', '已關閉機房認座模式'),
                                );
                              } catch (err) {
                                notify(err instanceof Error ? err.message : tx('切换机房认座模式失败', 'Falha ao alternar modo de reivindicação', 'Failed to toggle seat claim mode', '切換機房認座模式失敗'), 'warn');
                              }
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                          >
                            <Compass className="h-4 w-4 text-[#0E3386]" />
                            {labClaimMode
                              ? tx('关闭机房认座模式', 'Desativar Reivindicação de Lugar', 'Disable Seat Claim Mode', '關閉機房認座模式')
                              : tx('开启机房认座模式', 'Ativar Reivindicação de Lugar', 'Enable Seat Claim Mode', '開啟機房認座模式')}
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
                            {tx('唤回全班窗口', 'Trazer Janelas à Frente', 'Recall All Windows', '喚回全班視窗')}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void sendControl('launch_client_all');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[#0F172A] transition hover:bg-[#EFF3F8] cursor-pointer"
                            title={tx(
                              '通过已部署的机房守护代理，远程启动尚未打开的桌面学生端',
                              'Inicia remotamente o cliente desktop de aluno através do agente da sala',
                              'Remotely launch unopened desktop student clients via the lab guard agent',
                              '透過已部署的機房守護代理，遠端啟動尚未開啟的桌面學生端',
                            )}
                          >
                            <MonitorPlay className="h-4 w-4 text-[#0E3386]" />
                            {tx('远程拉起学生客户端', 'Iniciar Clientes Remotamente', 'Launch Student Clients', '遠端啟動學生用戶端')}
                          </button>
                          <div className="my-1.5 h-px bg-[#E2E8F0]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setConfirmState({
                                title: tx('确认远程重启全班学生终端？', 'Reiniciar todos os postos de aluno?', 'Restart all student terminals?', '確認遠端重啟全班學生終端？'),
                                description: tx(
                                  '将向已安装桌面客户端或机房守护代理的全部学生终端发送 10 秒倒计时重启指令，请在收齐作品后执行。',
                                  'Será enviado um comando de reinício com contagem de 10 s a todos os postos com cliente desktop ou agente. Execute após recolher os trabalhos.',
                                  'Sends a 10-second countdown reboot command to all terminals running the desktop client or lab agent. Please collect student work first.',
                                  '將向已安裝桌面用戶端或機房守護代理的全部學生終端發送 10 秒倒數重啟指令，請在收齊作品後執行。',
                                ),
                                confirmLabel: tx('确认 10 秒后重启', 'Confirmar Reinício (10 s)', 'Reboot in 10s', '確認 10 秒後重啟'),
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
                            {tx('全班定时重启', 'Reiniciar Todos', 'Reboot All Seats', '全班定時重啟')}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setConfirmState({
                                title: tx('确认远程关闭全班学生终端？', 'Desligar todos os postos de aluno?', 'Shut down all student terminals?', '確認遠端關閉全班學生終端？'),
                                description: tx(
                                  '将向已安装桌面客户端或机房守护代理的全部学生终端发送 10 秒倒计时关机指令，适合课后统一关闭机房电脑。',
                                  'Será enviado um comando para desligar em 10 s a todos os postos com cliente desktop ou agente, ideal no final da aula.',
                                  'Sends a 10-second countdown shutdown command to all terminals running the desktop client or lab agent, ideal for closing the lab after class.',
                                  '將向已安裝桌面用戶端或機房守護代理的全部學生終端發送 10 秒倒數關機指令，適合課後統一關閉機房電腦。',
                                ),
                                confirmLabel: tx('确认 10 秒后关机', 'Confirmar Desligar (10 s)', 'Shut Down in 10s', '確認 10 秒後關機'),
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
                            {tx('全班定时关机', 'Desligar Todos', 'Shut Down All Seats', '全班定時關機')}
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
                            {tx('取消定时重启/关机', 'Cancelar Reinício/Desligar', 'Cancel Scheduled Power', '取消定時重啟/關機')}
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
                            {tx('清空全班', 'Limpar Turma', 'Clear All Workspaces', '清空全班')}
                          </button>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: tx('确定下课并收作品？', 'Terminar aula e recolher trabalhos?', 'End class and collect all work?', '確定下課並收作品？'),
                          description: tx(
                            '系统会收取已保存的草稿和退回作品。离线座位恢复连接后可补传课内编辑的版本。',
                            'Os rascunhos guardados e os trabalhos devolvidos serão recolhidos. As alterações feitas na aula podem ser sincronizadas ao restabelecer a ligação.',
                            'Saved drafts and returned work will be collected. Offline seats can sync in-class edits after reconnecting.',
                            '系統會收取已儲存的草稿和退回作品。離線座位恢復連線後可補傳課內編輯的版本。',
                          ),
                          confirmLabel: tx('确认下课收作品', 'Confirmar e Recolher', 'End & Collect', '確認下課收作品'),
                          tone: 'primary',
                          onConfirm: async () => {
                            setConfirmState(null);
                            await sendControl('end');
                          },
                        })
                      }
                      className="yq-btn-primary cursor-pointer"
                    >
                      {tx('下课收作品', 'Terminar Aula', 'End Class', '下課收作品')}
                    </button>
                  </div>
                </div>

                {/* 课堂实时 KPI 进度条 + 带计数的状态快捷筛选 */}
                {(() => {
                  const occupied = dashSeats.filter(isParticipatingSeat);
                  const doneCount = occupied.filter(hasCompletedChallenge).length;
                  const subCount = occupied.filter((s) => s.status === 'submitted').length;
                  const editingCount = occupied.filter(
                    (s) => s.status === 'editing' || s.status === 'running' || s.status === 'returned' || s.status === 'pending_sync',
                  ).length;
                  const notStartedCount = occupied.filter((s) => s.status === 'not_started').length;
                  const onlineCount = dashSeats.filter((s) => s.online).length;
                  const awaySeatsCount = dashSeats.filter((s) => s.online && !s.focused).length;
                  const pct = occupied.length ? Math.round((doneCount / occupied.length) * 100) : 0;
                  const filterTabs = [
                    { id: 'all' as const, label: tx('全部', 'Todos', 'All', '全部'), count: occupied.length },
                    { id: 'away' as const, label: tx('已脱离', 'Fora', 'Away', '已脫離'), count: awaySeatsCount },
                    { id: 'help' as const, label: tx('求助中', 'Ajuda', 'Help', '求助中'), count: helpQueue.length },
                    { id: 'completed' as const, label: tWorkStatus('completed'), count: doneCount },
                    { id: 'submitted' as const, label: tWorkStatus('submitted'), count: subCount },
                    { id: 'editing' as const, label: tWorkStatus('editing'), count: editingCount },
                    { id: 'not_started' as const, label: tWorkStatus('not_started'), count: notStartedCount },
                  ];
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="font-bold text-[#0F172A] tabular-nums">
                          {tx('完成率', 'Conclusão', 'Completion', '完成率')} <strong className="text-sm text-[#1D5C3B]">{pct}%</strong> ({doneCount}/{occupied.length})
                        </span>
                        <div className="hidden h-2 w-28 overflow-hidden rounded-full bg-[#E2E8F0] sm:block">
                          <div className="h-full rounded-full bg-[#16A34A] transition-[width] duration-300" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-[#475569] tabular-nums">
                          {tx('在线', 'Online', 'Online', '在線')} <strong className="text-[#0F172A]">{onlineCount}</strong> {tx('座', 'postos', 'seats', '座')}
                        </span>
                        <span className="text-[#475569] tabular-nums">
                          {tx('已提交', 'Submetidos', 'Submitted', '已提交')} <strong className="text-[#0E3386]">{subCount}</strong>{locale.startsWith('zh') ? tx(' 份', '', '', ' 份') : ''}
                        </span>
                        <span className={`tabular-nums ${helpQueue.length ? 'font-bold text-[#EA5B18]' : 'text-[#475569]'}`}>
                          {tx('待求助', 'Ajuda', 'Help', '待求助')} <strong>{helpQueue.length}</strong>
                        </span>
                        {awaySeatsCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FEECEB] px-2.5 py-0.5 font-bold text-[#B91C1C] tabular-nums">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {tx('脱离告警', 'Fora de foco', 'Away Alert', '脫離告警')} {awaySeatsCount}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <RubberSegment
                          aria-label={tx('座位状态筛选', 'Filtrar estado dos lugares', 'Filter seat status', '座位狀態篩選')}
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
                          title={tx('切换 45 席紧凑视图', 'Alternar vista compacta de 45 lugares', 'Toggle compact 45-seat grid', '切換 45 席緊湊檢視')}
                        >
                          {compact45View
                            ? tx('紧凑 45 席全览', 'Vista Compacta (45)', 'Compact 45-Seat', '緊湊 45 席全覽')
                            : tx('标准卡片视图', 'Vista de Cartões', 'Card View', '標準卡片檢視')}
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
                      {tx('举手求助队列（按先后）：', 'Fila de pedidos de ajuda (por ordem):', 'Help Queue (FIFO):', '舉手求助佇列（按先後）：')}
                    </span>
                    {helpQueue.map((h) => (
                      <button
                        key={h.help_id}
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/v1/sessions/${activeSession.session_id}/help/${h.seat_no}/resolve`, {
                              method: 'POST',
                              role: 'teacher',
                            });
                            notify(
                              tx(
                                `已标记 ${String(h.seat_no).padStart(2, '0')} 号座求助已处理`,
                                `Pedido de ajuda do lugar ${String(h.seat_no).padStart(2, '0')} resolvido`,
                                `Marked seat ${String(h.seat_no).padStart(2, '0')} help request resolved`,
                                `已標記 ${String(h.seat_no).padStart(2, '0')} 號座求助已處理`,
                              ),
                            );
                          } catch (err) {
                            if (!handleTeacherAuthErr(err)) {
                              notify(err instanceof Error ? err.message : tx('标记求助已处理失败', 'Falha ao resolver pedido', 'Failed to resolve help request', '標記求助已處理失敗'), 'warn');
                            }
                          }
                        }}
                        className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1.5 rounded-full bg-white border border-[#EA5B18] px-3 py-1 text-xs font-bold text-[#9A3412] hover:bg-[#EA5B18] hover:text-white transition cursor-pointer"
                        title={tx('点击标记已处理并熄灭求助灯', 'Clicar para marcar como resolvido e desligar o alerta', 'Click to mark resolved and clear the alert', '點擊標記已處理並熄滅求助燈')}
                      >
                        <span className="h-2 w-2 rounded-full bg-[#EA5B18]" />
                        {tx(
                          `${String(h.seat_no).padStart(2, '0')} 号座 · 点此已处理`,
                          `Lugar ${String(h.seat_no).padStart(2, '0')} · Resolver`,
                          `Seat ${String(h.seat_no).padStart(2, '0')} · Resolve`,
                          `${String(h.seat_no).padStart(2, '0')} 號座 · 點此已處理`,
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {/* 主体：左 45 席紧凑全览/标准看板 + 右 投屏预览（W10） */}
                <div className="grid gap-4 lg:grid-cols-12">
                  <div
                    className={`yq-contain-pane grid lg:col-span-8 ${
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
                        if (!isParticipatingSeat(s)) return false;
                        if (seatFilter === 'completed') return hasCompletedChallenge(s);
                        if (seatFilter === 'editing') {
                          return s.status === 'editing' || s.status === 'running' || s.status === 'returned' || s.status === 'pending_sync';
                        }
                        return s.status === seatFilter;
                      })
                      .map((s, seatIdx) => {
                      const isSel = selectedSeatNo === s.seat_no;
                      const isEmpty = !isParticipatingSeat(s);
                      const isAway = s.online && !s.focused;
                      const deferTileCls = seatIdx >= 15 ? 'yq-defer-tile ' : '';
                      if (compact45View) {
                        const dotCls = s.help_active
                          ? 'bg-[#DC2626] animate-pulse'
                          : isAway
                            ? 'bg-[#DC2626]'
                            : hasCompletedChallenge(s)
                              ? 'bg-[#16A34A]'
                              : s.status === 'running'
                                ? 'bg-[#EA5B18]'
                                : s.status === 'editing' || s.status === 'submitted' || s.online
                                  ? 'bg-[#2563EB]'
                                  : 'bg-[#CBD5E1]';
                        return (
                          <button
                            key={s.seat_no}
                            type="button"
                            onClick={() => setSelectedSeatNo(s.seat_no)}
                            className={`${deferTileCls}relative flex flex-col justify-between rounded-xl border p-2 text-left transition cursor-pointer ${
                              isSel
                                ? 'border-[#0E3386] bg-[#EAEFFA]/70 ring-2 ring-[#0E3386]/30'
                                : s.help_active
                                  ? 'border-[#EA5B18] bg-[#FFF3EC] ring-1 ring-[#EA5B18]/40'
                                  : isAway
                                    ? 'border-[#DC2626] bg-[#FEF2F2]'
                                    : hasCompletedChallenge(s)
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
                              {isEmpty ? tx('空座', 'Vazio', 'Empty', '空座') : s.display_names.join(' ')}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-[#64748B] tabular-nums">
                              <span className="truncate whitespace-nowrap">
                                {isAway ? tx('脱离中', 'Fora', 'Away', '脫離中') : tWorkStatus(s.status)}
                              </span>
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
                          : hasCompletedChallenge(s)
                            ? 'bg-[#16A34A]'
                            : s.status === 'running'
                              ? 'bg-[#EA5B18]'
                              : s.status === 'editing' || s.status === 'submitted' || s.online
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
                                try {
                                  await apiRequest(`/api/v1/sessions/${activeSession.session_id}/help/${s.seat_no}/resolve`, {
                                    method: 'POST',
                                    role: 'teacher',
                                  });
                                  notify(
                                    tx(
                                      `已处理 ${String(s.seat_no).padStart(2, '0')} 号座求助`,
                                      `Ajuda do lugar ${String(s.seat_no).padStart(2, '0')} resolvida`,
                                      `Resolved help for seat ${String(s.seat_no).padStart(2, '0')}`,
                                      `已處理 ${String(s.seat_no).padStart(2, '0')} 號座求助`,
                                    ),
                                  );
                                } catch (err) {
                                  if (!handleTeacherAuthErr(err)) {
                                    notify(err instanceof Error ? err.message : tx('标记求助已处理失败', 'Falha ao resolver pedido', 'Failed to resolve help request', '標記求助已處理失敗'), 'warn');
                                  }
                                }
                              }}
                              title={tx('举手求助中，点击标记已处理', 'Pedido de ajuda ativo — clicar para resolver', 'Hand raised — click to resolve', '舉手求助中，點擊標記已處理')}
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
                                  <span title={tx('该机位已被教师单独锁定', 'Posto bloqueado individualmente pelo professor', 'Seat individually locked by teacher', '該機位已被教師單獨鎖定')} className="text-[#0E3386]">
                                    <Lock className="h-3.5 w-3.5" />
                                  </span>
                                )}
                                {isAway && (
                                  <span
                                    title={tx(
                                      `学生已切出课堂窗口（本节课累计切出 ${s.away_count} 次）`,
                                      `Aluno saiu da janela da aula (${s.away_count} vez(es) nesta aula)`,
                                      `Student left classroom window (${s.away_count} time(s) this class)`,
                                      `學生已切出課堂視窗（本節課累計切出 ${s.away_count} 次）`,
                                    )}
                                    className="rounded bg-[#FEE2E2] px-1 py-0.5 text-[10px] font-extrabold text-[#B91C1C]"
                                  >
                                    {tx('脱离中', 'Fora', 'Away', '脫離中')}
                                  </span>
                                )}
                                {s.version_mismatch && (
                                  <span title={tx('本机软件版本偏旧，建议更新', 'Versão antiga neste posto; recomenda-se atualizar', 'Outdated client version; update recommended', '本機軟件版本偏舊，建議更新')} className="text-[#9A3412]">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                  </span>
                                )}
                                <span
                                  className={`h-2 w-2 rounded-full ${s.online ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                  title={s.online ? tx('在线', 'Online', 'Online', '在線') : tx('离线/未连', 'Offline', 'Offline', '離線/未連')}
                                />
                              </div>
                            </div>
                            <div
                              className={`mt-1.5 truncate text-[15px] leading-snug ${
                                isEmpty ? 'font-medium text-[#94A3B8]' : 'font-bold text-[#0F172A]'
                              }`}
                            >
                              {isEmpty ? tx('空座位', 'Lugar vazio', 'Empty Seat', '空座位') : s.display_names.join(' ')}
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
                                <span>{tx(`${s.run_count}次`, `${s.run_count}x`, `${s.run_count}x`, `${s.run_count}次`)}</span>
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
                        {tx(
                          `投屏预览 · ${String(selectedSeatNo).padStart(2, '0')} 号`,
                          `Pré-visualização · Lugar ${String(selectedSeatNo).padStart(2, '0')}`,
                          `Preview · Seat ${String(selectedSeatNo).padStart(2, '0')}`,
                          `投屏預覽 · ${String(selectedSeatNo).padStart(2, '0')} 號`,
                        )}
                      </h2>
                      <span className="rounded-full bg-[#EAEFFA] px-2.5 py-0.5 text-[11px] font-semibold text-[#0E3386]">
                        {tx('3D 实景同步重放', 'Repetição 3D Sincronizada', 'Synced 3D Replay', '3D 實景同步重放')}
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
                                    ? tx('客户端未开（后台守护在线）', 'Cliente fechado (Agente online)', 'Client closed (Guard online)', '用戶端未開（後台守護在線）')
                                    : tx('离线', 'Offline', 'Offline', '離線')
                                  : selAway
                                    ? tx(`已切出窗口（${selSeat.away_count} 次）`, `Fora da janela (${selSeat.away_count}x)`, `Window left (${selSeat.away_count}x)`, `已切出視窗（${selSeat.away_count} 次）`)
                                    : selSeat.away_count > 0
                                      ? tx(`专注中（曾切出 ${selSeat.away_count} 次）`, `Focado (saiu ${selSeat.away_count}x)`, `Focused (left ${selSeat.away_count}x)`, `專注中（曾切出 ${selSeat.away_count} 次）`)
                                      : tx('窗口专注中', 'Janela focada', 'Window Focused', '視窗專注中')}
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
                                ? tx('系统级护航', 'Proteção SO', 'OS Guard', '系統級護航')
                                : selSeat.agent_online
                                  ? tx('守护在线', 'Agente Online', 'Agent Online', '守護在線')
                                  : selSeat.client_platform === 'desktop'
                                    ? tx('桌面端', 'Desktop', 'Desktop', '桌面端')
                                    : tx('网页端', 'Web', 'Web', '網頁端')}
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
                              {selSeat.seat_locked ? tx('解锁', 'Desbloq.', 'Unlock', '解鎖') : tx('锁定', 'Bloquear', 'Lock', '鎖定')}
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
                              {selSeat.black_screen ? tx('解黑屏', 'Ver Ecrã', 'Unblank', '解黑屏') : tx('黑屏', 'Ecrã Preto', 'Blank', '黑屏')}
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
                              {selSeat.input_locked ? tx('解键鼠', 'Desbl. Ent.', 'Unlock Input', '解鍵鼠') : tx('锁键鼠', 'Bloq. Ent.', 'Lock Input', '鎖鍵鼠')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void sendControl('recall_seat', { seat_no: selectedSeatNo })}
                              className="yq-btn-sm inline-flex items-center gap-1 rounded-lg border border-[#F4C4AC] bg-[#FFF3EC] px-2.5 py-1 text-xs font-bold text-[#9A3412] transition hover:bg-[#EA5B18] hover:text-white cursor-pointer"
                              title={tx('强制将学生窗口唤回前台并回到当前任务编辑区', 'Força a janela do aluno para primeiro plano na tarefa atual', 'Force student window to foreground and return to current task', '強制將學生視窗喚回前台並回到目前任務編輯區')}
                            >
                              <BellRing className="h-3 w-3" />
                              {tx('唤回', 'Chamar', 'Recall', '喚回')}
                            </button>
                            {selSeat.agent_online && !selSeat.online && (
                              <button
                                type="button"
                                onClick={() => void sendControl('launch_client_seat', { seat_no: selectedSeatNo })}
                                className="yq-btn-sm inline-flex items-center gap-1 rounded-lg border border-[#B6DFC7] bg-[#E9F5EE] px-2.5 py-1 text-xs font-bold text-[#1D5C3B] transition hover:bg-[#1D5C3B] hover:text-white cursor-pointer"
                              >
                                <MonitorPlay className="h-3 w-3" />
                                {tx('拉起客户端', 'Iniciar Cliente', 'Launch Client', '啟動用戶端')}
                              </button>
                            )}
                            {(selSeat.os_guard_active || selSeat.agent_online) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    title: tx(
                                      `远程重启 ${String(selectedSeatNo).padStart(2, '0')} 号机位？`,
                                      `Reiniciar o lugar ${String(selectedSeatNo).padStart(2, '0')}?`,
                                      `Restart seat ${String(selectedSeatNo).padStart(2, '0')}?`,
                                      `遠端重啟 ${String(selectedSeatNo).padStart(2, '0')} 號機位？`,
                                    ),
                                    description: tx(
                                      '该终端将在 10 秒倒计时后执行 Windows 重启，请确认学生作品已保存。',
                                      'Este posto irá reiniciar o Windows após 10 segundos. Confirme que o trabalho foi guardado.',
                                      'This terminal will restart Windows after a 10-second countdown. Ensure student work is saved.',
                                      '該終端將在 10 秒倒數後執行 Windows 重新啟動，請確認學生作品已儲存。',
                                    ),
                                    confirmLabel: tx('确认重启', 'Confirmar Reinício', 'Confirm Reboot', '確認重啟'),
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
                                {tx('重启', 'Reiniciar', 'Reboot', '重啟')}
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
                              {tx('正在载入 3D 视口...', 'A carregar vista 3D...', 'Loading 3D viewport...', '正在載入 3D 視口...')}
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
                          {tx('请选择有记录的座位', 'Selecione um lugar com registos', 'Select a seat with run history', '請選擇有記錄的座位')}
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
                        {tx('全屏投影', 'Ecrã Inteiro', 'Fullscreen', '全螢幕投影')}
                      </button>
                      <button
                        type="button"
                        disabled={!projectionSim}
                        onClick={() => setReplayPlaying((p) => !p)}
                        aria-label={
                          replayPlaying
                            ? tx('暂停投屏回放', 'Pausar repetição', 'Pause replay', '暫停投屏回放')
                            : tx('播放投屏回放', 'Reproduzir repetição', 'Play replay', '播放投屏回放')
                        }
                        title={replayPlaying ? tx('暂停回放', 'Pausar', 'Pause', '暫停回放') : tx('播放回放', 'Reproduzir', 'Play', '播放回放')}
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
                                {tx(
                                  `看第 ${i + 1} 次 (${tOutcome(r.outcome)} ${r.duration_s}s)`,
                                  `Execução #${i + 1} (${tOutcome(r.outcome)} ${r.duration_s}s)`,
                                  `Run #${i + 1} (${tOutcome(r.outcome)} ${r.duration_s}s)`,
                                  `看第 ${i + 1} 次 (${tOutcome(r.outcome)} ${r.duration_s}s)`,
                                )}
                              </SelectItem>
                            ))
                          ) : (
                            <SelectItem value="__none__">{tx('暂无运行', 'Sem execuções', 'No runs yet', '暫無執行')}</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    {replayData && (
                      <div className="mt-3.5 space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-[#0F172A]">
                            {replayData.display_names.length
                              ? replayData.display_names.join(tx('　', ', ', ', ', '　'))
                              : tx('空座位', 'Lugar vazio', 'Empty Seat', '空座位')}
                          </span>
                          <span className="text-xs font-semibold tabular-nums text-[#64748B]">
                            {tx(`运行 ${replayData.runs.length} 次`, `${replayData.runs.length} execuções`, `${replayData.runs.length} runs`, `執行 ${replayData.runs.length} 次`)}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-[#475569]">
                          <span>
                            {tx('最好成绩：', 'Melhor tempo: ', 'Best Time: ', '最佳成績：')}
                            <strong className="text-[#0F172A]">
                              {(() => {
                                const ok = replayData.runs.filter((r) => r.outcome === 'completed');
                                return ok.length
                                  ? tx(
                                      `${Math.min(...ok.map((x) => x.duration_s))} 秒`,
                                      `${Math.min(...ok.map((x) => x.duration_s))} s`,
                                      `${Math.min(...ok.map((x) => x.duration_s))}s`,
                                      `${Math.min(...ok.map((x) => x.duration_s))} 秒`,
                                    )
                                  : tx('未完成', 'Não concluído', 'Incomplete', '未完成');
                              })()}
                            </strong>
                          </span>
                          {replayData.selected_run && (
                            <span>
                              {tx('结果：', 'Resultado: ', 'Result: ', '結果：')}<strong className="text-[#0F172A]">{tOutcome(replayData.selected_run.outcome)}</strong>
                            </span>
                          )}
                        </div>
                        {replayData.work && replayData.work.session_id === activeSession.session_id && replayData.work.seat_no === selectedSeatNo &&
                          replayData.work.unit_id === activeSession.active_unit_id && (
                          <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-[#0E3386] hover:underline"
                            onClick={() => ctx.setReviewTarget({ session_id: activeSession.session_id, seat_no: selectedSeatNo, unit_id: activeSession.active_unit_id, work_id: replayData.work?.work_id })}>
                            <Eye className="h-3.5 w-3.5" />{tx('查看保存的程序', 'Ver programa guardado', 'Review saved program', '檢視儲存的程式')}
                          </button>
                        )}
                        {replayData.work?.status === 'submitted' && replayData.work.session_id === activeSession.session_id &&
                          replayData.seat_no === selectedSeatNo && replayData.work.unit_id === activeSession.active_unit_id && (
                          <form key={`${replayData.work.work_id}:${replayData.work.saved_at}`} className="space-y-2"
                            onSubmit={async (event) => {
                              event.preventDefault();
                              if (returning) return;
                              const note = new FormData(event.currentTarget).get('note');
                              setReturning(true);
                              try {
                                await apiRequest(`/api/v1/sessions/${activeSession.session_id}/works/${selectedSeatNo}/return`, {
                                  method: 'POST',
                                  role: 'teacher',
                                  body: { unit_id: replayData.work?.unit_id, expected_saved_at: replayData.work?.saved_at, revision_note: note },
                                });
                                void loadActiveSession().catch(handleTeacherAuthErr);
                                notify(
                                  tx(
                                    `已退回 ${String(selectedSeatNo).padStart(2, '0')} 号座作品，学生可继续修改`,
                                    `Trabalho do lugar ${String(selectedSeatNo).padStart(2, '0')} devolvido para revisão`,
                                    `Returned seat ${String(selectedSeatNo).padStart(2, '0')} work for revision`,
                                    `已退回 ${String(selectedSeatNo).padStart(2, '0')} 號座作品，學生可繼續修改`,
                                  ),
                                );
                              } catch (err) {
                                if (!handleTeacherAuthErr(err)) {
                                  if (err instanceof ApiError && err.status === 409) void loadActiveSession().catch(handleTeacherAuthErr);
                                  notify(err instanceof Error ? err.message : tx('退回作品失败', 'Falha ao devolver trabalho', 'Failed to return work', '退回作品失敗'), 'warn');
                                }
                              } finally {
                                setReturning(false);
                              }
                            }}>
                            <input name="note" aria-label={noteLabel} placeholder={noteLabel} maxLength={160}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0E3386]" />
                            <button type="submit" disabled={returning}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#EA5B18] bg-[#FFF3EC] px-3 py-1.5 text-xs font-bold text-[#9A3412] hover:bg-[#f9e1d4] cursor-pointer disabled:opacity-50"
                            >
                              <Undo2 className="h-3.5 w-3.5" />
                              {tx('退回作品让同学继续修改', 'Devolver Trabalho para Revisão', 'Return Work for Revision', '退回作品讓同學繼續修改')}
                            </button>
                          </form>
                        )}
                        {replayData.snapshots.length > 0 && (
                          <div className="rounded-lg border border-[#E2E8F0] bg-white p-2 text-xs tabular-nums text-[#475569]">
                            {tx(
                              `清空前自动快照：${replayData.snapshots.length} 份可追溯（最近：${replayData.snapshots[0].created_at.slice(11, 19)}）`,
                              `Cópias automáticas antes de limpar: ${replayData.snapshots.length} (última: ${replayData.snapshots[0].created_at.slice(11, 19)})`,
                              `Pre-clear auto snapshots: ${replayData.snapshots.length} available (latest: ${replayData.snapshots[0].created_at.slice(11, 19)})`,
                              `清空前自動快照：${replayData.snapshots.length} 份可追溯（最近：${replayData.snapshots[0].created_at.slice(11, 19)}）`,
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              /* 未开课状态 */
              <div className="space-y-5">
              <div className="flex min-h-[224px] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center">
                <MonitorPlay className="h-12 w-12 text-[#0E3386]" />
                <h2 className="mt-3 text-xl font-black text-[#0F172A]">
                  {tx('当前没有进行中的课堂', 'Nenhuma aula em curso', 'No Active Class Session', '目前沒有進行中的課堂')}
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  {tx(
                    '选择班级与课堂计划开课，系统将自动生成 4 位班级码并向各机位推送任务。',
                    'Selecione uma turma e um plano de aula para iniciar. Será gerado um código de 4 dígitos e a tarefa será enviada aos postos.',
                    'Choose a class and lesson plan to start. A 4-digit class code will be generated and tasks pushed to all seats.',
                    '選擇班級與課堂計劃開課，系統將自動產生 4 位班級碼並向各機位推送任務。',
                  )}
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const allP = await fetchPlansRaw();
                      setModalPlans(allP);
                      const cid = normalClasses.find((c) => !c.archived)?.class_id ?? '';
                      setStartClassId(cid);
                      const matching = allP.filter((p) => p.class_id === cid);
                      setStartPlanId((matching[0] ?? allP[0])?.plan_id ?? '');
                      setShowStartClassModal(true);
                    } catch (err) {
                      if (!handleTeacherAuthErr(err)) notify(tx('加载课堂计划失败', 'Falha ao carregar planos de aula', 'Failed to load lesson plans', '載入課堂計劃失敗'), 'warn');
                    }
                  }}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#EA5B18] px-6 py-3 text-sm font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {tx('选择班级并开课', 'Selecionar Turma e Iniciar Aula', 'Select Class & Start', '選擇班級並開課')}
                </button>
              </div>
              <TeacherCollection ctx={ctx} />
              </div>
            )
          )}
    </>
  );
};
