import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION,
  BLOCK_CATALOG,
  DEFAULT_STUDENT_SEATS,
  formatErrorMessage,
  MAX_STUDENT_SEATS,
  programToPythonLines,
  tOutcome,
  type BlockType,
  type DifficultyLevel,
  type ErrorCode,
  type LicenseType,
  type Program,
  type RunRecord,
  type TaskDescription,
} from '@yq-edu/shared';
import {
  LightweightKinematicBackend,
  type SceneDefinition,
  type SimExecutionResult,
} from '@yq-edu/sim-engine';
import type { TrainedReplayData } from '@yq-edu/curriculum';
import {
  Play,
  Pause,
  RotateCcw,
  BookOpen,
  Hand,
  Send,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Code2,
  Sliders,
  Film,
  Printer,
  Camera,
  CloudOff,
  CloudUpload,
  Delete,
  X,
  Scale,
  Trophy,
  Sparkles,
  ZoomIn,
  Bot,
  Rocket,
  Target,
  ChevronRight,
  ChevronLeft,
  Volume2,
  Lock,
  ShieldCheck,
  Eye,
  Cpu,
  Zap,
  Lightbulb,
  Award,
  Compass,
  StepForward,
  Copy,
  Check,
  Download,
} from 'lucide-react';
import {
  downloadStudentReportPng,
  openPrintableStudentReport,
  type StudentReportData,
} from '../../utils/student-report';
import { AppTopBar, SpeakButton, StatusPill } from '../../components/AppChrome';
import { AudioSettingsPopover } from '../../components/AudioSettingsPopover';
import { ToastBanner } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { SafetyMascotBanner } from '../../components/SafetyMascotBanner';
import { SceneIllustration } from '../../components/SceneIllustration';
import { SeatSwipeCheckin } from '../../components/SeatSwipeCheckin';
import { Step, Stepper } from '../../components/Stepper';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { CameraMode, SimViewportHandle } from '../../sim3d/SimViewport3D';
import type { BlocklyEditorHandle } from '../../blockly/BlocklyEditor';

const SimViewport3D = React.lazy(() =>
  import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })),
);
const BlocklyEditor = React.lazy(() =>
  import('../../blockly/BlocklyEditor').then((m) => ({ default: m.BlocklyEditor })),
);

import {
  ApiError,
  apiRequest,
  getBrowserDeviceToken,
  getClientId,
  getDesktopBridge,
  getServerBaseUrl,
  getSimulatedOffline,
  isDemoMode,
  onServerVersionUpdate,
  openClassroomWebSocket,
  setBrowserDeviceToken,
  setRuntimeMode,
  setSimulatedOffline,
} from '../../api/client';
import {
  cacheTaskCardOffline,
  enqueuePendingRun,
  getLocalDraft,
  getPendingRuns,
  getUnsyncedDrafts,
  markDraftSynced,
  removePendingRun,
  saveLocalDraft,
} from '../../api/offline-cache';
import { speakAuto, speakOffline, stopSpeaking } from '../../utils/tts';
import {
  playGentleRetrySound,
  playShutterSound,
  playSuccessChord,
  playTapSound,
} from '../../utils/sound';

import {
  classifyBrainStage,
  countAllBlocks,
  extractPlannedAnchors,
  findBlockTypeById,
  formatClock,
  hasGuardBlock,
  renderPythonSyntax,
  STUDENT_MASCOTS,
  WorkspaceModuleFallback,
} from './student-helpers';
import type {
  BrainStage,
  CapturedPhoto,
  DemoQuickUnit,
  JoinResponse,
  SeatIdentifyResp,
  StudentPreviewInput,
  StudentScreen,
  StudentToast,
} from './student-types';
import { ExitConfirmModal, PauseOverlay, PhotoLightbox } from './StudentOverlays';
import { StudentStartScreen } from './StudentStartScreen';
import { StudentCodeEntryScreen } from './StudentCodeEntryScreen';
import { StudentTaskCardScreen } from './StudentTaskCardScreen';
import { StudentSubmittedScreen } from './StudentSubmittedScreen';
import { StudentReplayScreen } from './StudentReplayScreen';
import { StudentResultModal } from './StudentResultModal';
import { StudentLessonDrawer } from './StudentLessonDrawer';

export type { StudentPreviewInput };

const ipGuideImg = STUDENT_MASCOTS.guide;
const ipInspectImg = STUDENT_MASCOTS.inspect;
const ipConfusedImg = STUDENT_MASCOTS.confused;
const ipEncourageImg = STUDENT_MASCOTS.encourage;
const ipWaitImg = STUDENT_MASCOTS.wait;

export const StudentFlow: React.FC<{
  onGoHome: () => void;
  /** 教师端单元/备课预览模式（TE-07：与学生端完全一致的运行体验） */
  preview?: StudentPreviewInput;
  /** 通知顶层路由当前是否处于课堂防脱离锁定态 */
  onClassroomLockChange?: (locked: boolean) => void;
}> = ({ onGoHome, preview, onClassroomLockChange }) => {
  const isPreview = Boolean(preview);

  const [screen, setScreen] = useState<StudentScreen>(isPreview ? 'task_card' : 'start');
  const [demoMode, setDemoMode] = useState<boolean>(() => isDemoMode());
  const [simSeatMac, setSimSeatMac] = useState('00:1A:2B:07:01:07'); // 仅演示模式使用
  const [simMacManual, setSimMacManual] = useState(false);
  const [seatCapacity, setSeatCapacity] = useState(DEFAULT_STUDENT_SEATS);
  const [occupiedSeats, setOccupiedSeats] = useState<number[]>([]);
  const [identify, setIdentify] = useState<SeatIdentifyResp | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [claimingSeat, setClaimingSeat] = useState(false);
  const [hotUpdateVersion, setHotUpdateVersion] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [demoKitUnits, setDemoKitUnits] = useState<DemoQuickUnit[]>([]);
  const [switchingDemoUnit, setSwitchingDemoUnit] = useState(false);

  // W01 班级码进入（纯触控大数字键盘，零键盘输入 ST-02）
  const [classCodeInput, setClassCodeInput] = useState('');
  const [codeStep, setCodeStep] = useState(1);
  const [pickedSeat, setPickedSeat] = useState<number>(7);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeConflictSeat, setCodeConflictSeat] = useState<number | null>(null);
  const [lockCountdown, setLockCountdown] = useState(0);
  const [readingKey, setReadingKey] = useState<string | null>(null);
  const readTokenRef = useRef(0);

  // 课堂上下文
  const [ctx, setCtx] = useState<JoinResponse | null>(() => {
    if (!preview) return null;
    return {
      ok: true,
      claim_token: 'preview',
      session_id: 'preview_session',
      class_id: 'preview',
      class_name: '教师预览',
      plan_title: '单元预览模式',
      seat_no: 0,
      display_names: ['教师预览'],
      display_mode: 'name',
      is_batch: false,
      paused: false,
      unit_index: 0,
      unit_total: 1,
      level: preview.level,
      enable_python_view: Boolean(preview.enablePythonView ?? preview.level >= 3),
      weight_ranges: preview.level === 4 ? { 完成: { min: 0.3, max: 0.8, default: 0.6 }, 用时: { min: 0.1, max: 0.5, default: 0.2 }, 无碰撞: { min: 0.1, max: 0.5, default: 0.2 } } : null,
      task: preview.task,
      scene: preview.scene,
      initial_program: preview.initialProgram,
      work: null,
      recent_runs: [],
      help_active: false,
      trained_replay: preview.trainedReplay,
      version_mismatch: false,
    };
  });

  // 编辑区与参数状态
  const editorRef = useRef<BlocklyEditorHandle | null>(null);
  const viewportRef = useRef<SimViewportHandle | null>(null);
  const [program, setProgram] = useState<Program>(
    preview?.initialProgram ?? { program_version: '1.0', unit_id: 'BASE-XQ-03', view: 'blocks', blocks: [] },
  );
  const [params, setParams] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const p of preview?.task.params ?? []) out[p.name] = p.default;
    return out;
  });
  const [weights, setWeights] = useState<Record<string, number>>({ 完成: 0.6, 用时: 0.2, 无碰撞: 0.2 });
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [workStatus, setWorkStatus] = useState<'editing' | 'submitted' | 'returned' | 'pending_sync'>('editing');
  const [lastSavedText, setLastSavedText] = useState<string>('已自动保存');
  const [helpActive, setHelpActive] = useState(false);
  const [classPaused, setClassPaused] = useState(false);
  const [focusLocked, setFocusLocked] = useState(false);
  const [seatLocked, setSeatLocked] = useState(false);
  const [blackScreen, setBlackScreen] = useState(false);
  const [blackScreenMsg, setBlackScreenMsg] = useState('');
  const [inputLocked, setInputLocked] = useState(false);
  const [powerNotice, setPowerNotice] = useState<{ mode: 'reboot' | 'shutdown'; delayS: number } | null>(null);
  const [showPython, setShowPython] = useState(() => Boolean(preview && (preview.enablePythonView || preview.level >= 3)));
  const [showWeights, setShowWeights] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'warn' | 'ok' } | null>(null);

  // 离线连接与补传状态（ST-12）
  const [wsConnected, setWsConnected] = useState(true);
  const [simOffline, setSimOfflineState] = useState(getSimulatedOffline());
  const [pendingCount, setPendingCount] = useState(0);
  const wsRef = useRef<{ send: (d: Record<string, unknown>) => void; close: () => void } | null>(null);
  const telemetryRef = useRef<{ loadTimeMs?: number; fps?: number }>({});

  // 仿真回放状态（ST-06 / ST-07）
  const [cameraMode, setCameraMode] = useState<CameraMode>('follow');
  const [speedMult, setSpeedMult] = useState<1 | 2 | 4>(1);
  const [simResult, setSimResult] = useState<SimExecutionResult | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPausedRun, setIsPausedRun] = useState(false);
  const [playTime, setPlayTimeState] = useState(0);
  const playTimeRef = useRef(0);
  const setPlayTime = useCallback((t: number) => {
    playTimeRef.current = t;
    setPlayTimeState(t);
  }, []);
  const handleViewportTelemetry = useCallback((info: { loadTimeMs: number; fps: number }) => {
    telemetryRef.current = info;
  }, []);
  const [stepStatusText, setStepStatusText] = useState<string | null>(null);
  const [copiedPy, setCopiedPy] = useState(false);
  const stepStopTimeRef = useRef<number | null>(null);
  const pyScrollRef = useRef<HTMLDivElement | null>(null);
  const [capturedPhotos, setCapturedPhotos] = useState<Array<{ label: string; t: number; url: string | null }>>([]);
  const [showResultModal, setShowResultModal] = useState(false);
  const [recentRuns, setRecentRuns] = useState<RunRecord[]>([]);
  const [activeOverlayLabel, setActiveOverlayLabel] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{ label: string; t: number; url: string } | null>(null);
  const [splitPct, setSplitPct] = useState(51);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const lastShutterCountRef = useRef(0);

  // W05 双屏同步回放状态（ST-10）
  const [replayRunId, setReplayRunId] = useState<string | null>(null);
  const [replayTime, setReplayTimeState] = useState(0);
  const replayTimeRef = useRef(0);
  const setReplayTime = useCallback((t: number) => {
    replayTimeRef.current = t;
    setReplayTimeState(t);
  }, []);
  const [replayPlaying, setReplayPlaying] = useState(true);

  // 具身智能课程学习旅程状态（2步课前导学、工作台课程指南抽屉、交互式大脑提示、课后快答与徽章）
  const [cardStep, setCardStep] = useState<'brief' | 'principles'>('brief');
  const [selectedLoopNode, setSelectedLoopNode] = useState<'see' | 'think' | 'act' | 'feedback'>('see');
  const [selectedConceptIdx, setSelectedConceptIdx] = useState(0);
  const [predictChoice, setPredictChoice] = useState<number | null>(null);
  const [showLessonDrawer, setShowLessonDrawer] = useState(false);
  const [guideTab, setGuideTab] = useState<'mission' | 'principles' | 'context'>('mission');
  const [pinnedBrainStage, setPinnedBrainStage] = useState<BrainStage | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [activeQuizIdx, setActiveQuizIdx] = useState(0);

  useEffect(() => {
    setCardStep('brief');
    setSelectedLoopNode('see');
    setSelectedConceptIdx(0);
    setPredictChoice(null);
    setQuizAnswers(ctx?.quiz_state?.answers ?? {});
    setActiveQuizIdx(0);
    setShowLessonDrawer(false);
    setGuideTab('mission');
    setPinnedBrainStage(null);
  }, [ctx?.session_id, ctx?.task.unit_id]);

  const showToast = useCallback((text: string, tone: 'info' | 'warn' | 'ok' = 'info') => {
    setToast({ text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  // 锁定倒计时（E106）
  useEffect(() => {
    if (lockCountdown <= 0) return;
    const t = window.setInterval(() => setLockCountdown((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [lockCountdown]);

  // 活跃座位占用引用（用于离开/切回入口/关闭标签页时主动释放，防止 409 E102 死锁）
  const activeClaimRef = useRef<{ session_id: string; seat_no: number; claim_token: string } | null>(null);
  useEffect(() => {
    if (!isPreview && ctx) {
      activeClaimRef.current = {
        session_id: ctx.session_id,
        seat_no: ctx.seat_no,
        claim_token: ctx.claim_token,
      };
    } else {
      activeClaimRef.current = null;
    }
  }, [isPreview, ctx]);

  const releaseActiveSeat = useCallback((useBeacon = false) => {
    const claim = activeClaimRef.current;
    if (!claim) return;
    activeClaimRef.current = null;
    const payload = JSON.stringify(claim);
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        const url = `${getServerBaseUrl()}/api/v1/student/leave`;
        navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }));
        return;
      } catch {
        // fallback below
      }
    }
    void apiRequest('/api/v1/student/leave', { method: 'POST', body: claim }).catch(() => {});
  }, []);

  const returnToStart = useCallback(() => {
    stopSpeaking();
    setIsPlaying(false);
    setIsPausedRun(false);
    wsRef.current?.close();
    wsRef.current = null;
    releaseActiveSeat(false);
    setCtx(null);
    setScreen('start');
  }, [releaseActiveSeat]);

  const splitCleanupRef = useRef<(() => void) | null>(null);

  // 离开页面或关闭标签页时释放 TTS、拖拽监听与座位占用
  useEffect(() => {
    const onPageHide = () => releaseActiveSeat(true);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      splitCleanupRef.current?.();
      stopSpeaking();
      wsRef.current?.close();
      releaseActiveSeat(true);
    };
  }, [releaseActiveSeat]);

  // 切换子页面时停止朗读并暂停隐藏中的仿真回放
  useEffect(() => {
    stopSpeaking();
    if (screen !== 'workspace') {
      setIsPlaying(false);
      setIsPausedRun(false);
    }
  }, [screen]);

  // 拉取授权机位上限（45 席标准整班 / 扩容 60-120）与静默热更新通知
  useEffect(() => {
    if (isPreview) return;
    const unsubVer = onServerVersionUpdate((ver) => setHotUpdateVersion(ver));
    void apiRequest<{ seat_capacity?: number; runtime_mode?: 'production' | 'demo'; occupied_seats?: number[] }>('/api/v1/discovery')
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        setDemoMode(isD);
        if (typeof d.seat_capacity === 'number' && d.seat_capacity >= 1) {
          setSeatCapacity(Math.min(MAX_STUDENT_SEATS, Math.max(1, d.seat_capacity)));
        }
        if (Array.isArray(d.occupied_seats)) {
          setOccupiedSeats(d.occupied_seats);
        }
      })
      .catch(() => {});
    return () => unsubVer();
  }, [isPreview]);

  // DEMO-KIT 便携演示盒专属：加载全量 48 单元快切列表（仅 license_type === 'demo' 时生效）
  useEffect(() => {
    if (isPreview || ctx?.license_type !== 'demo') {
      setDemoKitUnits([]);
      return;
    }
    void apiRequest<{ ok: boolean; units: DemoQuickUnit[] }>('/api/v1/demo-kit/units')
      .then((r) => {
        if (Array.isArray(r.units)) setDemoKitUnits(r.units);
      })
      .catch(() => {});
  }, [isPreview, ctx?.license_type]);

  const handleSwitchDemoUnit = async (unitId: string) => {
    if (!ctx || switchingDemoUnit || unitId === ctx.task.unit_id) return;
    setSwitchingDemoUnit(true);
    try {
      const r = await apiRequest<{
        ok: boolean;
        task: TaskDescription;
        scene: SceneDefinition;
        initial_program: Program;
        reference_program: Program;
        trained_replay: TrainedReplayData | null;
        level: DifficultyLevel;
      }>(`/api/v1/demo-kit/units/${encodeURIComponent(unitId)}`);
      const nextParams: Record<string, number> = {};
      for (const p of r.task.params) nextParams[p.name] = p.default;
      setCtx((prev) =>
        prev
          ? {
              ...prev,
              task: r.task,
              scene: r.scene,
              initial_program: r.initial_program,
              reference_program: r.reference_program,
              trained_replay: r.trained_replay,
              level: r.level,
              enable_python_view: true,
            }
          : prev,
      );
      setProgram(r.initial_program);
      setParams(nextParams);
      setRecentRuns([]);
      setSimResult(null);
      setIsPlaying(false);
      setIsPausedRun(false);
      setPlayTime(0);
      setWorkStatus('editing');
      setShowResultModal(false);
      setCapturedPhotos([]);
      setCardStep('brief');
      setSelectedLoopNode('see');
      setSelectedConceptIdx(0);
      setPredictChoice(null);
      setQuizAnswers({});
      setActiveQuizIdx(0);
      setPinnedBrainStage(null);
      setShowLessonDrawer(false);
      showToast(`已切换演示单元：${r.task.title}`, 'ok');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '演示切课失败', 'warn');
    } finally {
      setSwitchingDemoUnit(false);
    }
  };

  // 纯浏览器无 MAC 三层渐进认座（固定内网 IP -> 浏览器持久化 device_token -> 兼容可选 MAC -> 4位班级码+45格选座兜底）
  const refreshIdentify = useCallback(async (mac: string, manualOverride = false) => {
    if (isPreview) return;
    setStartError(null);
    try {
      const desktop = getDesktopBridge();
      const realMac = desktop ? await desktop.getMacAddress() : null;
      const useMac = demoMode
        ? (manualOverride ? mac : realMac || mac) || '00:1A:2B:07:01:07'
        : realMac || undefined;
      const deviceToken = getBrowserDeviceToken();
      const resp = await apiRequest<SeatIdentifyResp & { ok: boolean }>('/api/v1/seats/identify', {
        method: 'POST',
        body: {
          device_token: deviceToken,
          ...(useMac ? { mac_address: useMac } : {}),
          client_version: APP_VERSION,
        },
      });
      setIdentify(resp);
      if (typeof resp.seat_capacity === 'number' && resp.seat_capacity >= 1) {
        setSeatCapacity(Math.min(MAX_STUDENT_SEATS, Math.max(1, resp.seat_capacity)));
      }
      if (Array.isArray(resp.occupied_seats)) {
        setOccupiedSeats(resp.occupied_seats);
      }
      if (resp.seat_no) setPickedSeat(resp.seat_no);
    } catch {
      setIdentify(null);
      setStartError(formatErrorMessage('E101', 'student'));
    }
  }, [isPreview, demoMode]);

  const handleBrowserSeatClaim = async (seatNo: number) => {
    if (claimingSeat) return;
    setClaimingSeat(true);
    setStartError(null);
    try {
      const deviceToken = getBrowserDeviceToken();
      const r = await apiRequest<{ ok: boolean; seat_no: number; device_token: string }>('/api/v1/seats/claim', {
        method: 'POST',
        body: { seat_no: seatNo, device_token: deviceToken },
      });
      if (r.device_token) setBrowserDeviceToken(r.device_token);
      setPickedSeat(r.seat_no);
      showToast(`已记住这台电脑是 ${String(r.seat_no).padStart(2, '0')} 号座位`, 'ok');
      await refreshIdentify(simSeatMac, false);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : '机房认座失败');
    } finally {
      setClaimingSeat(false);
    }
  };

  useEffect(() => {
    if (!isPreview && screen === 'start') {
      void refreshIdentify(simSeatMac, simMacManual);
    }
  }, [isPreview, screen, simSeatMac, simMacManual, refreshIdentify]);

  // 在 W01 等待开课界面监听 session_started / seating_updated 自动刷新
  useEffect(() => {
    if (isPreview || screen !== 'start') return;
    const conn = openClassroomWebSocket({
      role: 'student',
      onMessage: (msg) => {
        const ev = String(msg.event ?? '');
        if (ev === 'session_started' || ev === 'seating_updated' || ev === 'session_ended') {
          void refreshIdentify(simSeatMac, simMacManual);
        }
      },
    });
    return () => conn.close();
  }, [isPreview, screen, simSeatMac, simMacManual, refreshIdentify]);

  const applyJoinPayload = useCallback(async (data: JoinResponse, jumpToTaskCard = true) => {
    setCtx(data);
    setClassPaused(data.paused);
    setFocusLocked(Boolean(data.focus_locked));
    setSeatLocked(Boolean(data.seat_locked));
    setBlackScreen(Boolean(data.black_screen));
    setBlackScreenMsg(data.black_screen ? '请抬头看老师 · 课堂肃静模式' : '');
    setInputLocked(Boolean(data.input_locked));
    setPowerNotice(null);
    setHelpActive(data.help_active);
    setRecentRuns(data.recent_runs);
    setSimResult(null);
    setIsPlaying(false);
    setIsPausedRun(false);
    setPlayTime(0);
    setShowResultModal(false);
    setSessionEnded(false);
    setShowPython(Boolean(data.enable_python_view || data.level >= 3));
    setCapturedPhotos([]);
    setCodeConflictSeat(null);
    setCardStep('brief');
    setSelectedLoopNode('see');
    setSelectedConceptIdx(0);
    setPredictChoice(null);
    setActiveQuizIdx(0);
    setPinnedBrainStage(null);
    setShowLessonDrawer(false);
    setQuizAnswers(data.quiz_state?.answers ?? {});

    // 缓存任务卡以支持断网后打开（ST-03，零姓名）
    await cacheTaskCardOffline(data.task.unit_id, data.task.meta).catch(() => {});

    // 检查本地是否有未补传的离线草稿（ST-12）
    const localDraft = await getLocalDraft(data.session_id, data.seat_no, data.task.unit_id).catch(() => undefined);
    const defaultParams: Record<string, number> = {};
    for (const p of data.task.params) defaultParams[p.name] = p.default;

    let restoredWeights: Record<string, number> | undefined;
    if (localDraft && !localDraft.synced && (!data.work || localDraft.saved_at > data.work.saved_at)) {
      setProgram(localDraft.program);
      setParams({ ...defaultParams, ...localDraft.params });
      restoredWeights = localDraft.weights;
      setWorkStatus('pending_sync');
      setLastSavedText('有本机暂存待补传');
    } else if (data.work) {
      setProgram(data.work.program);
      setParams({ ...defaultParams, ...data.work.params });
      restoredWeights = data.work.weights;
      setWorkStatus(data.work.status);
      setLastSavedText(data.work.status === 'submitted' ? '已提交' : '已同步到服务器');
    } else {
      setProgram(data.initial_program);
      setParams(defaultParams);
      setWorkStatus('editing');
      setLastSavedText('已自动保存');
    }

    if (data.task.scoring.metrics.length > 0) {
      const wm: Record<string, number> = {};
      for (const m of data.task.scoring.metrics) wm[m.name] = m.weight;
      if (restoredWeights && Object.keys(restoredWeights).length > 0) {
        for (const k of Object.keys(wm)) {
          if (typeof restoredWeights[k] === 'number' && Number.isFinite(restoredWeights[k])) {
            wm[k] = restoredWeights[k];
          }
        }
      }
      setWeights(wm);
    }

    if (jumpToTaskCard) {
      setScreen(data.work?.status === 'submitted' ? 'submitted' : 'task_card');
    }
  }, []);

  const joinSeat = async (opts: { seatNo: number; classCode?: string; forceReclaim?: boolean }) => {
    setStartError(null);
    setCodeError(null);
    setCodeConflictSeat(null);
    try {
      const savedToken = sessionStorage.getItem(`yq_claim_${opts.seatNo}`) ?? undefined;
      const resp = await apiRequest<JoinResponse>('/api/v1/student/join', {
        method: 'POST',
        body: {
          seat_no: opts.seatNo,
          class_code: opts.classCode,
          claim_token: savedToken,
          client_version: APP_VERSION,
          client_id: getClientId(),
          force_reclaim: opts.forceReclaim ?? !opts.classCode,
        },
      });
      sessionStorage.setItem(`yq_claim_${opts.seatNo}`, resp.claim_token);
      await applyJoinPayload(resp, true);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'E106' && err.data?.retry_after_s) {
          setLockCountdown(Number(err.data.retry_after_s));
        }
        const msg = err.message;
        if (screen === 'code_entry') {
          setCodeError(msg);
          if (err.status === 409 || err.code === 'E102') {
            setCodeConflictSeat(opts.seatNo);
          }
        } else {
          setStartError(msg);
        }
        speakAuto(msg);
      } else {
        const msg = formatErrorMessage('E101', 'student');
        if (screen === 'code_entry') setCodeError(msg);
        else setStartError(msg);
      }
    }
  };

  // 保存作品（ST-12：先存本机 IndexedDB 零姓名，再上传服务器；断网提示 E301 并标记待补传）
  const persistWork = useCallback(
    async (nextProg: Program, nextParams: Record<string, number>, submit = false) => {
      if (isPreview || !ctx) return;
      const savedAt = new Date().toISOString();
      // 始终先写入零姓名本地缓存
      await saveLocalDraft({
        session_id: ctx.session_id,
        seat_no: ctx.seat_no,
        unit_id: ctx.task.unit_id,
        program: nextProg,
        params: nextParams,
        weights: ctx.level === 4 ? weights : undefined,
        submit,
        saved_at: savedAt,
        synced: false,
      }).catch(() => {});

      try {
        const res = await apiRequest<{ ok: true; status: 'editing' | 'submitted' }>('/api/v1/student/works', {
          method: 'POST',
          body: {
            session_id: ctx.session_id,
            seat_no: ctx.seat_no,
            unit_id: ctx.task.unit_id,
            program: nextProg,
            params: nextParams,
            weights: ctx.level === 4 ? weights : undefined,
            submit,
            saved_at: savedAt,
          },
        });
        await markDraftSynced(`${ctx.session_id}:${ctx.seat_no}:${ctx.task.unit_id}`).catch(() => {});
        setWorkStatus(res.status);
        setLastSavedText(submit ? '已提交到老师电脑' : `已保存 ${new Date().toTimeString().slice(0, 5)}`);
        if (submit) {
          setShowResultModal(false);
          setScreen('submitted');
          showToast('作品已提交', 'ok');
          speakAuto('作品已提交', { delayMs: 220 });
        }
      } catch (err) {
        // 区分业务终态（409 已提交 / 404 课堂已结束）与真实断网，避免污染离线补传队列
        if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
          await markDraftSynced(`${ctx.session_id}:${ctx.seat_no}:${ctx.task.unit_id}`).catch(() => {});
          if (err.status === 409) {
            setWorkStatus('submitted');
            setLastSavedText('作品已提交（如需修改请老师退回）');
          } else {
            setLastSavedText('当前课堂已结束');
          }
          showToast(err.message, 'info');
          return;
        }
        setWorkStatus('pending_sync');
        setLastSavedText('已暂存本机，连上后自动补传');
        const unsynced = await getUnsyncedDrafts().catch(() => []);
        const runs = await getPendingRuns().catch(() => []);
        setPendingCount(unsynced.length + runs.length);
        showToast(formatErrorMessage('E301', 'student'), 'warn');
      }
    },
    [ctx, isPreview, weights, showToast],
  );

  // 恢复连接后自动补传离线暂存作品与运行记录（ST-12，跳过不可重试的 404/409 避免队头阻塞）
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const workStatusRef = useRef(workStatus);
  workStatusRef.current = workStatus;

  const flushOfflineQueue = useCallback(async () => {
    if (isPreview || getSimulatedOffline()) return;
    const drafts = await getUnsyncedDrafts().catch(() => []);
    const runs = await getPendingRuns().catch(() => []);
    let flushed = 0;
    let activeSubmitted = false;
    const curCtx = ctxRef.current;

    for (const d of drafts) {
      try {
        await apiRequest('/api/v1/student/works', {
          method: 'POST',
          body: {
            session_id: d.session_id,
            seat_no: d.seat_no,
            unit_id: d.unit_id,
            program: d.program,
            params: d.params,
            weights: d.weights,
            submit: d.submit,
            saved_at: d.saved_at,
          },
        });
        await markDraftSynced(d.key);
        flushed++;
        if (
          d.submit &&
          curCtx &&
          d.session_id === curCtx.session_id &&
          d.seat_no === curCtx.seat_no &&
          d.unit_id === curCtx.task.unit_id
        ) {
          activeSubmitted = true;
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 404 || err.status === 400)) {
          await markDraftSynced(d.key).catch(() => {});
          if (
            err.status === 409 &&
            curCtx &&
            d.session_id === curCtx.session_id &&
            d.seat_no === curCtx.seat_no &&
            d.unit_id === curCtx.task.unit_id
          ) {
            activeSubmitted = true;
          }
          continue;
        }
        return;
      }
    }

    for (const r of runs) {
      try {
        await apiRequest('/api/v1/student/runs', { method: 'POST', body: r });
        await removePendingRun(r.run_id);
        flushed++;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 400 || err.status === 409)) {
          await removePendingRun(r.run_id).catch(() => {});
          continue;
        }
        return;
      }
    }

    const remD = await getUnsyncedDrafts().catch(() => []);
    const remR = await getPendingRuns().catch(() => []);
    setPendingCount(remD.length + remR.length);
    if (activeSubmitted) {
      setWorkStatus('submitted');
      setLastSavedText('已补传并提交到老师电脑');
    } else if (flushed > 0) {
      setWorkStatus((s) => (s === 'pending_sync' ? 'editing' : s));
      setLastSavedText(`已补传 ${flushed} 条记录`);
    }
    if (flushed > 0) {
      showToast(`重新连上啦，已自动补传 ${flushed} 条记录`, 'ok');
    }
  }, [isPreview, showToast]);

  // 每 30 秒兜底自动保存 + 编辑后 3 秒防抖自动保存（避免下课收作品或意外刷新丢失最后编辑）
  const latestProgRef = useRef(program);
  latestProgRef.current = program;
  const latestParamsRef = useRef(params);
  latestParamsRef.current = params;
  const autosaveSeedRef = useRef<string>('');
  useEffect(() => {
    if (isPreview || !ctx || screen === 'start' || screen === 'code_entry' || workStatus === 'submitted') return;
    const id = window.setInterval(() => {
      void persistWork(latestProgRef.current, latestParamsRef.current, false);
    }, 30000);
    return () => clearInterval(id);
  }, [isPreview, ctx, screen, workStatus, persistWork]);

  useEffect(() => {
    if (isPreview || !ctx || screen !== 'workspace' || workStatus === 'submitted' || sessionEnded) return;
    const ctxKey = `${ctx.session_id}:${ctx.seat_no}:${ctx.task.unit_id}`;
    if (autosaveSeedRef.current !== ctxKey) {
      autosaveSeedRef.current = ctxKey;
      return;
    }
    const timer = window.setTimeout(() => {
      void persistWork(latestProgRef.current, latestParamsRef.current, false);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [program, params, weights, isPreview, ctx?.session_id, ctx?.seat_no, ctx?.task.unit_id, screen, workStatus, sessionEnded, persistWork]);

  // 订阅 WebSocket 实时课堂事件（IF-05：开课、下发、暂停、复位、清空、下课、退回、求助熄灯）
  const persistWorkRef = useRef(persistWork);
  persistWorkRef.current = persistWork;
  const joinSeatRef = useRef(joinSeat);
  joinSeatRef.current = joinSeat;
  const flushQueueRef = useRef(flushOfflineQueue);
  flushQueueRef.current = flushOfflineQueue;
  const sessionEndedRef = useRef(sessionEnded);
  sessionEndedRef.current = sessionEnded;
  const refreshIdentifyRef = useRef(() => refreshIdentify(simSeatMac, simMacManual));
  refreshIdentifyRef.current = () => refreshIdentify(simSeatMac, simMacManual);

  useEffect(() => {
    if (isPreview || !ctx || simOffline) {
      wsRef.current?.close();
      wsRef.current = null;
      if (simOffline) setWsConnected(false);
      return;
    }
    const conn = openClassroomWebSocket({
      role: 'student',
      sessionId: ctx.session_id,
      seatNo: ctx.seat_no,
      clientVersion: APP_VERSION,
      onStatusChange: (connected) => {
        setWsConnected(connected);
        if (connected) void flushQueueRef.current();
      },
      onMessage: (msg) => {
        const curCtx = ctxRef.current;
        if (!curCtx) return;
        const ev = String(msg.event ?? '');
        if (ev === 'pause_all') {
          const p = Boolean(msg.paused);
          setClassPaused(p);
          if (p) setIsPausedRun(true);
          else setIsPausedRun(false);
        } else if (ev === 'focus_lock') {
          const locked = Boolean(msg.locked);
          setFocusLocked(locked);
          showToast(
            locked ? '老师已开启课堂专注模式（防切出）' : '老师已解除课堂防脱离锁定',
            locked ? 'info' : 'ok',
          );
        } else if (ev === 'seat_lock' && Number(msg.seat_no) === curCtx.seat_no) {
          const locked = Boolean(msg.locked);
          setSeatLocked(locked);
          if (locked) setIsPausedRun(true);
          else setIsPausedRun(false);
          showToast(
            locked ? '老师已锁定你的座位，请抬头看老师' : '老师已解锁你的座位，可以继续操作',
            locked ? 'warn' : 'ok',
          );
        } else if (ev === 'black_screen' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          const enabled = Boolean(msg.enabled);
          setBlackScreen(enabled);
          setBlackScreenMsg(enabled ? String(msg.message ?? '请抬头看老师 · 课堂肃静模式') : '');
          if (enabled) setIsPausedRun(true);
          else setIsPausedRun(false);
          showToast(enabled ? '老师已开启课堂肃静黑屏' : '老师已解除课堂黑屏', enabled ? 'warn' : 'ok');
        } else if (ev === 'input_lock' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          const locked = Boolean(msg.locked);
          setInputLocked(locked);
          if (locked) setIsPausedRun(true);
          else setIsPausedRun(false);
          showToast(locked ? '老师已锁定键鼠操作，请专心听讲' : '老师已解锁键鼠操作', locked ? 'warn' : 'ok');
        } else if (ev === 'power_action' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          const mode = String(msg.mode ?? '') as 'reboot' | 'shutdown' | 'cancel';
          const delayS = Number(msg.delay_s ?? 10);
          void getDesktopBridge()?.executePowerAction?.(mode, delayS).catch(() => {});
          if (mode === 'cancel') {
            setPowerNotice(null);
            showToast('老师已取消终端定时重启/关机指令', 'ok');
          } else if (mode === 'reboot' || mode === 'shutdown') {
            setPowerNotice({ mode, delayS });
            showToast(
              `收到教师端系统指令：终端将在 ${delayS} 秒后${mode === 'reboot' ? '重启' : '关机'}`,
              'warn',
            );
          }
        } else if (ev === 'force_recall' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          void getDesktopBridge()?.recallWindow?.();
          setShowResultModal(false);
          setShowClearConfirm(false);
          setShowSubmitConfirm(false);
          setScreen((prev) => (prev === 'task_card' || prev === 'replay' ? 'workspace' : prev));
          showToast('老师已将你唤回当前课堂任务！', 'warn');
          speakAuto('老师正在呼唤你回到当前任务');
        } else if (ev === 'reset_all') {
          setIsPlaying(false);
          setIsPausedRun(false);
          setPlayTime(0);
          setSimResult(null);
          setShowResultModal(false);
          showToast(formatErrorMessage('E207', 'student'), 'info');
        } else if (ev === 'clear_all') {
          setIsPlaying(false);
          setIsPausedRun(false);
          setPlayTime(0);
          setSimResult(null);
          setShowResultModal(false);
          setProgram(curCtx.initial_program);
          setWorkStatus('editing');
          setLastSavedText('老师已重置编辑区');
          setScreen((prev) => (prev === 'submitted' || prev === 'replay' ? 'workspace' : prev));
          editorRef.current?.loadProgram(curCtx.initial_program);
          showToast('老师清空了编辑区（已自动备份快照）', 'info');
        } else if (ev === 'dispatch_unit') {
          const saveBeforeSwitch =
            workStatusRef.current === 'submitted'
              ? Promise.resolve()
              : persistWorkRef.current(latestProgRef.current, latestParamsRef.current, false);
          void saveBeforeSwitch.finally(() => {
            void joinSeatRef.current({ seatNo: curCtx.seat_no, forceReclaim: true });
            showToast('老师下发了新任务！', 'ok');
          });
        } else if (ev === 'session_started') {
          if (sessionEndedRef.current || (msg.session_id && String(msg.session_id) !== curCtx.session_id)) {
            setSessionEnded(false);
            setFocusLocked(false);
            setSeatLocked(false);
            setBlackScreen(false);
            setInputLocked(false);
            setPowerNotice(null);
            setHelpActive(false);
            setCtx(null);
            setScreen('start');
            void refreshIdentifyRef.current();
            showToast('老师已开启新课堂，请进入新任务', 'ok');
          }
        } else if (ev === 'session_ended') {
          setIsPlaying(false);
          setFocusLocked(false);
          setSeatLocked(false);
          setBlackScreen(false);
          setInputLocked(false);
          setPowerNotice(null);
          setSessionEnded(true);
          setWorkStatus('submitted');
          setLastSavedText('下课自动提交');
          setShowResultModal(false);
          setScreen('submitted');
          showToast('下课啦，作品已自动提交并保存', 'ok');
        } else if (ev === 'work_returned' && Number(msg.seat_no) === curCtx.seat_no) {
          setWorkStatus('returned');
          setHelpActive(false);
          setLastSavedText('老师已退回，可继续修改');
          setScreen('workspace');
          showToast('老师退回了作品，可继续优化后再提交', 'info');
        } else if (ev === 'help_resolved' && Number(msg.seat_no) === curCtx.seat_no) {
          setHelpActive(false);
          showToast('老师已处理你的求助', 'ok');
        } else if (ev === 'seating_updated') {
          void joinSeatRef.current({ seatNo: curCtx.seat_no, forceReclaim: true });
        }
      },
    });
    wsRef.current = conn;
    return () => {
      conn.close();
      if (wsRef.current === conn) wsRef.current = null;
    };
  }, [isPreview, ctx?.session_id, ctx?.seat_no, simOffline, showToast]);

  // 课堂防脱离与 Windows 系统级管控联动（Kiosk + WH_KEYBOARD_LL + 黑屏 + 锁键鼠 + 防强杀守护）
  const antiEscapeActive = !isPreview && Boolean(ctx) && (focusLocked || seatLocked || blackScreen || inputLocked);
  useEffect(() => {
    onClassroomLockChange?.(antiEscapeActive);
    const desktop = getDesktopBridge();
    if (desktop?.setClassroomLock) {
      void desktop.setClassroomLock(focusLocked || seatLocked).catch(() => {});
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!antiEscapeActive) return;
      e.preventDefault();
      e.returnValue = '';
    };
    if (antiEscapeActive) {
      window.addEventListener('beforeunload', onBeforeUnload);
    }
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [antiEscapeActive, focusLocked, seatLocked, onClassroomLockChange]);

  useEffect(() => {
    if (isPreview) return;
    const desktop = getDesktopBridge();
    if (desktop?.setBlackScreen) {
      void desktop.setBlackScreen(Boolean(ctx) && blackScreen, blackScreenMsg).catch(() => {});
    }
  }, [isPreview, ctx, blackScreen, blackScreenMsg]);

  useEffect(() => {
    if (isPreview) return;
    const desktop = getDesktopBridge();
    if (desktop?.setInputLock) {
      void desktop.setInputLock(Boolean(ctx) && inputLocked).catch(() => {});
    }
  }, [isPreview, ctx, inputLocked]);

  // 退出学生端组件时务必释放 Kiosk 锁屏、黑屏、锁键鼠与底层钩子
  useEffect(() => {
    const desktop = getDesktopBridge();
    const unsubLock = desktop?.onClassroomLockChanged?.((locked) => {
      if (!locked) {
        setFocusLocked(false);
        setSeatLocked(false);
      }
    });
    const unsubGuard = desktop?.onSystemGuardEvent?.((ev) => {
      if (ev && ev.event === 'emergency_unlock') {
        setFocusLocked(false);
        setSeatLocked(false);
        setBlackScreen(false);
        setInputLocked(false);
        showToast('已通过教师现场应急组合键解除全部系统级锁定', 'info');
      }
    });
    return () => {
      unsubLock?.();
      unsubGuard?.();
      onClassroomLockChange?.(false);
      void desktop?.setClassroomLock?.(false).catch(() => {});
      void desktop?.setBlackScreen?.(false).catch(() => {});
      void desktop?.setInputLock?.(false).catch(() => {});
    };
  }, [onClassroomLockChange, showToast]);

  // 向教师端上报客户端平台类型与 Windows 底层系统护航状态
  useEffect(() => {
    if (isPreview || !ctx || !wsConnected) return;
    const desktop = getDesktopBridge();
    if (!desktop) {
      wsRef.current?.send({ type: 'guard_state', client_platform: 'web', os_guard_active: false });
      return;
    }
    void (desktop.getSystemGuardStatus?.() ?? Promise.resolve(null))
      .then((st) => {
        wsRef.current?.send({
          type: 'guard_state',
          client_platform: 'desktop',
          os_guard_active: Boolean(st?.nativeHelperAvailable || st?.policy?.kioskPolicyActive),
        });
      })
      .catch(() => {
        wsRef.current?.send({ type: 'guard_state', client_platform: 'desktop', os_guard_active: false });
      });
  }, [isPreview, ctx, wsConnected, antiEscapeActive]);

  // 学生窗口专注/切屏状态实时上报教师端看板（防脱离监测）
  useEffect(() => {
    if (isPreview || !ctx || !wsConnected) return;
    const reportFocus = (focused: boolean) => {
      wsRef.current?.send({ type: 'focus_state', focused });
    };
    reportFocus(!document.hidden && document.hasFocus());

    const onVisibility = () => reportFocus(!document.hidden);
    const onBlur = () => reportFocus(false);
    const onFocus = () => reportFocus(true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    const unsubElectronFocus = getDesktopBridge()?.onWindowFocusChange?.((focused) => reportFocus(focused));
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      unsubElectronFocus?.();
    };
  }, [isPreview, ctx, wsConnected]);

  // 切换模拟断网测试（方便验收 E301 与 ST-12 离线补传）
  const toggleSimulatedOffline = () => {
    const next = !simOffline;
    setSimulatedOffline(next);
    setSimOfflineState(next);
    if (next) {
      setWsConnected(false);
      showToast(formatErrorMessage('E301', 'student'), 'warn');
    } else {
      void flushOfflineQueue();
    }
  };

  // 举手求助（ST-11 / IF-08）
  const toggleHelp = async () => {
    const next = !helpActive;
    setHelpActive(next);
    if (isPreview) {
      showToast(next ? '（预览）已亮起求助灯' : '（预览）已取消求助', 'info');
      return;
    }
    const sid = ctx?.session_id ?? identify?.active_session?.session_id ?? identify?.active_session_id ?? undefined;
    const sno = ctx?.seat_no ?? identify?.seat_no ?? (screen === 'code_entry' ? pickedSeat : undefined);
    if (!sid || !sno) {
      showToast('已举手，请等老师过来', 'info');
      return;
    }
    try {
      await apiRequest('/api/v1/student/help', {
        method: 'POST',
        body: { session_id: sid, seat_no: sno, active: next, unit_id: ctx?.task.unit_id },
      });
      showToast(next ? '已告诉老师，请稍等' : '已取消举手', next ? 'ok' : 'info');
    } catch {
      showToast('暂时没连上老师电脑，请直接举手', 'warn');
    }
  };

  // 第四档评分权重调节（ST-16：严格约束每项处于教师 [min, max] 且总和恒等于 100%）
  const handleWeightChange = (targetKey: string, newPct: number) => {
    const keys = Object.keys(weights);
    if (keys.length < 2) return;
    const rangeOf = (k: string) => {
      const r = ctx?.weight_ranges?.[k] ?? { min: 0.1, max: 0.8 };
      return { min: Math.round(r.min * 100), max: Math.round(r.max * 100) };
    };
    const others = keys.filter((k) => k !== targetKey);
    const otherMinSum = others.reduce((acc, k) => acc + rangeOf(k).min, 0);
    const otherMaxSum = others.reduce((acc, k) => acc + rangeOf(k).max, 0);
    const tr = rangeOf(targetKey);
    const feasibleMin = Math.max(tr.min, 100 - otherMaxSum);
    const feasibleMax = Math.min(tr.max, 100 - otherMinSum);
    const targetInt = Math.max(feasibleMin, Math.min(feasibleMax, Math.round(newPct)));

    const pctMap: Record<string, number> = { [targetKey]: targetInt };
    const curOtherSum = others.reduce((acc, k) => acc + Math.round((weights[k] ?? 0) * 100), 0);
    let remain = 100 - targetInt;

    // 先按比例分配并钳位到各自 [min, max]
    for (const k of others) {
      const r = rangeOf(k);
      const raw = curOtherSum > 0 ? (Math.round((weights[k] ?? 0) * 100) / curOtherSum) * remain : remain / others.length;
      pctMap[k] = Math.max(r.min, Math.min(r.max, Math.round(raw)));
    }
    // 迭代微调余量，确保每项不越界且总和严格 = 100
    let diff = 100 - keys.reduce((acc, k) => acc + pctMap[k], 0);
    let guard = 0;
    while (diff !== 0 && guard < 200) {
      guard++;
      let moved = false;
      for (const k of others) {
        if (diff === 0) break;
        const r = rangeOf(k);
        if (diff > 0 && pctMap[k] < r.max) {
          pctMap[k] += 1;
          diff -= 1;
          moved = true;
        } else if (diff < 0 && pctMap[k] > r.min) {
          pctMap[k] -= 1;
          diff += 1;
          moved = true;
        }
      }
      if (!moved) break;
    }
    const next: Record<string, number> = {};
    for (const k of keys) next[k] = Math.round(pctMap[k]) / 100;
    setWeights(next);
  };

  // 运行确定性仿真（ST-07 / RT-02 / RT-03 / RT-10）
  const handleRun = async () => {
    if (!ctx) return;
    if (classPaused) return;
    if (isPlaying && isPausedRun) {
      stepStopTimeRef.current = null;
      setStepStatusText(null);
      setIsPausedRun(false);
      return;
    }

    const currentProg = editorRef.current?.getProgram() ?? program;
    setProgram(currentProg);
    // 运行前自动保存作品（ST-07 / ST-12）
    if (workStatus !== 'submitted') {
      void persistWork(currentProg, params, false);
    }

    const backend = new LightweightKinematicBackend();
    backend.loadScene(ctx.scene, ctx.task.scene.anchors);
    const result = backend.executeProgram(ctx.task, currentProg, params, {
      allowedBlocks: ctx.task.blocks.whitelist,
      customWeights: ctx.level === 4 ? weights : undefined,
      seed: ctx.task.seed,
    });

    setSimResult(result);
    setPlayTime(0);
    stepStopTimeRef.current = null;
    setStepStatusText(null);
    setIsPlaying(true);
    setIsPausedRun(false);
    setShowResultModal(false);
    setActiveOverlayLabel(null);
    wsRef.current?.send({ type: 'running_state', running: true });

    // 从机器人前置相机捕获真实 3D 拍照缩略图（RT-08）
    const snaps = result.photoCaptures.map((p) => ({
      label: p.label,
      t: p.t,
      url: viewportRef.current?.capturePhotoAtPose(p.cameraPose.pos, p.cameraPose.lookAt) ?? null,
    }));
    setCapturedPhotos(snaps);

    // 构造运行记录
    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newRec: RunRecord = {
      run_id: runId,
      session_id: ctx.session_id,
      seat_no: ctx.seat_no,
      student_nos: [],
      unit_id: ctx.task.unit_id,
      program: currentProg,
      params: { ...result.effectiveParams },
      weights: ctx.level === 4 ? { ...weights } : undefined,
      seed: result.seed,
      started_at: new Date().toISOString(),
      duration_s: result.durationS,
      outcome: result.outcome,
      error_code: result.errorCode,
      auto_score: result.autoScore,
      collision_pos: result.collisionPos,
      photos_count: result.photosCount,
      events: result.events,
      speed_multiplier: speedMult,
      load_time_ms: telemetryRef.current.loadTimeMs,
      avg_fps: telemetryRef.current.fps,
    };

    if (isPreview) {
      setRecentRuns((prev) => [...prev, newRec]);
      return;
    }

    try {
      const resp = await apiRequest<{ ok: true; recent_runs: RunRecord[] }>('/api/v1/student/runs', {
        method: 'POST',
        body: newRec,
      });
      setRecentRuns(resp.recent_runs);
    } catch {
      setRecentRuns((prev) => [...prev, newRec]);
      await enqueuePendingRun({
        ...newRec,
        speed_multiplier: speedMult,
      }).catch(() => {});
      const pending = await getPendingRuns().catch(() => []);
      setPendingCount((c) => Math.max(c, pending.length));
    }
  };

  // 重放某一条历史运行记录（ST-09）
  const replaySpecificRun = (rec: RunRecord) => {
    if (!ctx) return;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(ctx.scene, ctx.task.scene.anchors);
    const res = backend.executeProgram(ctx.task, rec.program, rec.params, {
      allowedBlocks: ctx.task.blocks.whitelist,
      customWeights: rec.weights,
      seed: rec.seed,
    });
    setSimResult(res);
    setCapturedPhotos([]);
    setPlayTime(0);
    setIsPlaying(true);
    setIsPausedRun(false);
    setShowResultModal(false);
    showToast(`正在重放（用时 ${rec.duration_s} 秒）`, 'info');
  };

  // 仿真时间步回放驱动（1x / 2x / 4x 仅影响播放速率，判定 100% 不变 RT-10）
  // 副作用移出 setPlayTime 纯更新函数，避免 StrictMode 重复播放音效/语音与 WS 上报；
  // 3D 视口直接读取 60fps playTimeRef，React 状态降频至 ~12Hz 同步高亮积木与事件气泡，减少约 80% 整树重渲染
  useEffect(() => {
    if (!isPlaying || isPausedRun || classPaused || !simResult) return;
    let last = performance.now();
    let lastUiSync = last;
    let raf = 0;
    let curT = playTimeRef.current;
    const totalT = Math.max(0.4, simResult.durationS);
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      curT += dt * speedMult * 2.2; // 流畅教学播放节奏（真实判定时长仍以 simResult.durationS 精确展示）
      const stepStop = stepStopTimeRef.current;
      if (stepStop !== null && curT >= stepStop && stepStop < totalT - 0.02) {
        playTimeRef.current = stepStop;
        stepStopTimeRef.current = null;
        setPlayTime(stepStop);
        setIsPausedRun(true);
        return;
      }
      if (curT >= totalT) {
        stepStopTimeRef.current = null;
        setStepStatusText(null);
        playTimeRef.current = totalT;
        setPlayTime(totalT);
        setIsPlaying(false);
        setIsPausedRun(false);
        setShowResultModal(true);
        wsRef.current?.send({ type: 'running_state', running: false });
        if (simResult.outcome === 'completed') playSuccessChord();
        else playGentleRetrySound();
        const msg = formatErrorMessage(simResult.errorCode, 'student');
        speakAuto(msg, { delayMs: 320 });
        return;
      }
      playTimeRef.current = curT;
      if (now - lastUiSync >= 80) {
        lastUiSync = now;
        setPlayTimeState(curT);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, isPausedRun, classPaused, simResult, speedMult]);

  // 同步当前高亮积木与实时识别气泡（ST-06 / RT-08）
  const activeBlockId = useMemo(() => {
    if (!simResult || !isPlaying) return null;
    let found: string | null = null;
    for (const f of simResult.frames) {
      if (f.t <= playTime && f.blockId) found = f.blockId;
      else if (f.t > playTime) break;
    }
    return found;
  }, [simResult, isPlaying, playTime]);

  useEffect(() => {
    if (!simResult || !isPlaying) {
      setActiveOverlayLabel(null);
      return;
    }
    const recentEv = [...simResult.events]
      .reverse()
      .find((e) => e.t <= playTime && playTime - e.t < 2.2 && ['photo', 'recognize', 'read_meter', 'load_cargo', 'unload_cargo', 'obstacle_wait', 'pick', 'place'].includes(e.type));
    if (!recentEv) {
      setActiveOverlayLabel(null);
    } else if (recentEv.type === 'photo') {
      setActiveOverlayLabel(`📷 已在${recentEv.label ?? ''}拍照`);
    } else if (recentEv.type === 'load_cargo') {
      setActiveOverlayLabel(`📦 已在${recentEv.label ?? '装货点'}装货`);
    } else if (recentEv.type === 'unload_cargo') {
      setActiveOverlayLabel(`✅ 已在${recentEv.label ?? '卸货点'}卸货`);
    } else if (recentEv.type === 'pick') {
      setActiveOverlayLabel(`🤖 已抓起${recentEv.label ?? '物体'}`);
    } else if (recentEv.type === 'place') {
      setActiveOverlayLabel(`✅ 已放到${recentEv.label ?? '目标区'}`);
    } else {
      setActiveOverlayLabel(recentEv.detail ?? recentEv.label ?? null);
    }
  }, [simResult, isPlaying, playTime]);

  // W05 双屏同步回放计算
  const bestRun = useMemo(() => {
    const done = recentRuns.filter((r) => r.outcome === 'completed');
    if (done.length === 0) return recentRuns[recentRuns.length - 1] ?? null;
    return done.reduce((a, b) => (a.duration_s <= b.duration_s ? a : b));
  }, [recentRuns]);

  const selectedReplayRun = useMemo(() => {
    if (replayRunId) return recentRuns.find((r) => r.run_id === replayRunId) ?? bestRun;
    return bestRun;
  }, [recentRuns, replayRunId, bestRun]);

  const studentReplaySim = useMemo(() => {
    if (screen !== 'replay' || !ctx || !selectedReplayRun) return null;
    const b = new LightweightKinematicBackend();
    b.loadScene(ctx.scene, ctx.task.scene.anchors);
    return b.executeProgram(ctx.task, selectedReplayRun.program, selectedReplayRun.params, {
      allowedBlocks: ctx.task.blocks.whitelist,
      seed: selectedReplayRun.seed,
    });
  }, [screen, ctx, selectedReplayRun]);

  const maxReplayDuration = useMemo(() => {
    const tA = ctx?.trained_replay?.duration_s ?? 0;
    const tB = studentReplaySim?.durationS ?? 0;
    return Math.max(1, tA, tB);
  }, [ctx?.trained_replay, studentReplaySim]);

  useEffect(() => {
    if (screen !== 'replay' || !replayPlaying || classPaused) return;
    let last = performance.now();
    let lastUiSync = last;
    let raf = 0;
    let curT = replayTimeRef.current;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      curT += dt * 3.0;
      if (curT >= maxReplayDuration) {
        replayTimeRef.current = maxReplayDuration;
        setReplayTime(maxReplayDuration);
        setReplayPlaying(false);
        return;
      }
      replayTimeRef.current = curT;
      if (now - lastUiSync >= 66) {
        lastUiSync = now;
        setReplayTimeState(curT);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [screen, replayPlaying, maxReplayDuration, classPaused]);

  const pythonLines = useMemo(() => programToPythonLines(program, params), [program, params]);
  const highlightedBlockId = activeBlockId ?? selectedBlockId;

  useEffect(() => {
    if (!showPython || !highlightedBlockId || !pyScrollRef.current) return;
    const el = pyScrollRef.current.querySelector(`[data-block-id="${highlightedBlockId}"]`) as HTMLElement | null;
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [showPython, highlightedBlockId]);

  const computeStepSegments = (res: SimExecutionResult) => {
    const segs: Array<{ blockId: string; startT: number; endT: number; label: string }> = [];
    for (const f of res.frames) {
      if (!f.blockId) continue;
      const last = segs[segs.length - 1];
      if (last && last.blockId === f.blockId) {
        last.endT = f.t;
      } else {
        const bType = findBlockTypeById(program.blocks, f.blockId);
        const label = bType ? (BLOCK_CATALOG[bType as BlockType]?.label ?? bType) : '执行步骤';
        segs.push({ blockId: f.blockId, startT: f.t, endT: f.t, label });
      }
    }
    return segs;
  };

  const handleStep = () => {
    if (!ctx || classPaused) return;
    let res = simResult;
    let curT = playTimeRef.current;
    if (!res || curT >= Math.max(0.4, res.durationS) - 0.02) {
      const currentProg = editorRef.current?.getProgram() ?? program;
      setProgram(currentProg);
      const backend = new LightweightKinematicBackend();
      backend.loadScene(ctx.scene, ctx.task.scene.anchors);
      res = backend.executeProgram(ctx.task, currentProg, params, {
        allowedBlocks: ctx.task.blocks.whitelist,
        customWeights: ctx.level === 4 ? weights : undefined,
        seed: ctx.task.seed,
      });
      setSimResult(res);
      curT = 0;
      playTimeRef.current = 0;
      setPlayTime(0);
    }
    const segs = computeStepSegments(res);
    const nextIdx = segs.findIndex((s) => s.endT > curT + 0.02);
    if (nextIdx >= 0) {
      const seg = segs[nextIdx];
      stepStopTimeRef.current = seg.endT;
      setStepStatusText(`单步 ${nextIdx + 1}/${segs.length} · ${seg.label}`);
      setSelectedBlockId(seg.blockId);
      setIsPlaying(true);
      setIsPausedRun(false);
    } else {
      stepStopTimeRef.current = null;
      setStepStatusText(null);
      setIsPlaying(true);
      setIsPausedRun(false);
    }
  };

  const buildStudentReportData = (overrideOutcome?: SimExecutionResult | null): StudentReportData | null => {
    if (!ctx) return null;
    const targetRun = bestRun ?? recentRuns[recentRuns.length - 1] ?? null;
    const sim = overrideOutcome ?? simResult;
    const rawOut = sim?.outcome ?? targetRun?.outcome ?? 'draft';
    const out: StudentReportData['outcome'] =
      rawOut === 'completed' || rawOut === 'collision' || rawOut === 'timeout' || rawOut === 'incomplete'
        ? rawOut
        : 'draft';
    const pyText = pythonLines.map((x) => x.line).join('\n');
    return {
      className: ctx.class_name,
      seatNo: ctx.seat_no,
      studentNames: ctx.display_names,
      unitId: ctx.task.unit_id,
      unitTitle: ctx.task.title,
      sceneName: ctx.scene.name,
      robotName: ctx.task.robot.model_id,
      outcome: out,
      durationS: sim?.durationS ?? targetRun?.duration_s ?? 0,
      autoScore: sim?.autoScore ?? targetRun?.auto_score ?? 80,
      attempts: Math.max(1, recentRuns.length),
      blockCount: totalBlockCount,
      photosCount: sim?.photosCount ?? targetRun?.photos_count ?? 0,
      safetyDistanceM: params.safety_distance ?? ctx.task.constraints.safety_distance_m,
      snapshotDataUrl: viewportRef.current?.captureSnapshot() ?? null,
      pythonCode: pyText,
    };
  };

  const activeBrainEventType = useMemo(() => {
    if (!simResult || !isPlaying) return null;
    const recentEv = [...simResult.events]
      .reverse()
      .find((e) => e.t <= playTime && playTime - e.t < 1.5);
    return recentEv?.type ?? null;
  }, [simResult, isPlaying, playTime]);

  const activeBrainStage = useMemo<BrainStage | null>(() => {
    const blockType = findBlockTypeById(program.blocks, highlightedBlockId);
    return classifyBrainStage(blockType, activeBrainEventType);
  }, [program.blocks, highlightedBlockId, activeBrainEventType]);
  // 对比表展示全部运行记录（不再只截取最近 3 次），便于孩子观察每次改参数后的变化
  const compareRuns = recentRuns;
  const totalBlockCount = useMemo(() => countAllBlocks(program.blocks), [program]);
  const guardInProgram = useMemo(() => hasGuardBlock(program.blocks), [program]);
  const plannedRouteAnchors = useMemo(() => extractPlannedAnchors(program.blocks), [program]);

  const reachedAnchorIds = useMemo(() => {
    if (!simResult) return [];
    const set = new Set<string>();
    for (const ev of simResult.events) {
      if (ev.t <= playTime && ev.type === 'reach_anchor' && ev.anchorId) {
        set.add(ev.anchorId);
      }
    }
    return Array.from(set);
  }, [simResult, playTime]);

  const photoFlashActive = useMemo(() => {
    if (!simResult || !isPlaying) return false;
    return simResult.events.some((ev) => ev.type === 'photo' && ev.t <= playTime && playTime - ev.t < 0.7);
  }, [simResult, isPlaying, playTime]);

  // 拍照瞬间触发柔和快门音效
  useEffect(() => {
    if (!simResult || !isPlaying) {
      lastShutterCountRef.current = 0;
      return;
    }
    const cnt = simResult.events.filter((ev) => ev.type === 'photo' && ev.t <= playTime).length;
    if (cnt > lastShutterCountRef.current) {
      lastShutterCountRef.current = cnt;
      playShutterSound();
    }
  }, [simResult, isPlaying, playTime]);

  const startSplitDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const host = splitContainerRef.current;
    if (!host) return;
    splitCleanupRef.current?.();
    const onMove = (ev: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      const pct = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      setSplitPct(Math.max(36, Math.min(66, Math.round(pct * 10) / 10)));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (splitCleanupRef.current === cleanup) splitCleanupRef.current = null;
    };
    splitCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  // 快捷键盘操作：导学卡支持左右键翻页，实训页支持 Ctrl/Cmd+Enter 运行、空格暂停/继续
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      const editable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable) ||
        Boolean(target?.closest('.blocklyHtmlInput'));
      if (editable) return;

      if (screen === 'task_card' && ctx?.task.meta.lesson) {
        if (ev.key === 'ArrowRight') {
          stopSpeaking();
          setCardStep('principles');
        } else if (ev.key === 'ArrowLeft') {
          stopSpeaking();
          setCardStep('brief');
        }
        return;
      }

      if (screen === 'workspace') {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
          ev.preventDefault();
          if (!isPlaying || isPausedRun) void handleRun();
          return;
        }
        if (ev.key === ' ' && !showResultModal && !showClearConfirm && !showSubmitConfirm && !showLessonDrawer) {
          ev.preventDefault();
          if (isPlaying && !isPausedRun) setIsPausedRun(true);
          else void handleRun();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [screen, ctx?.task.meta.lesson, isPlaying, isPausedRun, showResultModal, showClearConfirm, showSubmitConfirm, showLessonDrawer]);


  if (screen === 'start') {
    return (
      <StudentStartScreen
        onGoHome={onGoHome}
        wsConnected={wsConnected}
        startError={startError}
        demoMode={demoMode}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        simSeatMac={simSeatMac}
        setSimSeatMac={setSimSeatMac}
        simMacManual={simMacManual}
        setSimMacManual={setSimMacManual}
        identify={identify}
        seatCapacity={seatCapacity}
        claimingSeat={claimingSeat}
        refreshIdentify={refreshIdentify}
        handleBrowserSeatClaim={handleBrowserSeatClaim}
        joinSeat={joinSeat}
        setClassCodeInput={setClassCodeInput}
        setCodeError={setCodeError}
        setCodeConflictSeat={setCodeConflictSeat}
        setCodeStep={setCodeStep}
        setScreen={setScreen}
      />
    );
  }

  if (screen === 'code_entry') {
    return (
      <StudentCodeEntryScreen
        onGoHome={onGoHome}
        wsConnected={wsConnected}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        identify={identify}
        ctx={ctx}
        seatCapacity={seatCapacity}
        occupiedSeats={occupiedSeats}
        classCodeInput={classCodeInput}
        setClassCodeInput={setClassCodeInput}
        codeError={codeError}
        setCodeError={setCodeError}
        codeConflictSeat={codeConflictSeat}
        setCodeConflictSeat={setCodeConflictSeat}
        codeStep={codeStep}
        setCodeStep={setCodeStep}
        pickedSeat={pickedSeat}
        setPickedSeat={setPickedSeat}
        lockCountdown={lockCountdown}
        joinSeat={joinSeat}
        setScreen={setScreen}
      />
    );
  }

  if (screen === 'task_card' && ctx) {
    return (
      <StudentTaskCardScreen
        ctx={ctx}
        isPreview={isPreview}
        onGoHome={onGoHome}
        wsConnected={wsConnected}
        simOffline={simOffline}
        workStatus={workStatus}
        recentRuns={recentRuns}
        cardStep={cardStep}
        setCardStep={setCardStep}
        selectedLoopNode={selectedLoopNode}
        setSelectedLoopNode={setSelectedLoopNode}
        selectedConceptIdx={selectedConceptIdx}
        setSelectedConceptIdx={setSelectedConceptIdx}
        predictChoice={predictChoice}
        setPredictChoice={setPredictChoice}
        readingKey={readingKey}
        setReadingKey={setReadingKey}
        readTokenRef={readTokenRef}
        setScreen={setScreen}
        setShowExitConfirm={setShowExitConfirm}
        classPaused={classPaused}
        seatLocked={seatLocked}
        blackScreen={blackScreen}
        blackScreenMsg={blackScreenMsg}
        inputLocked={inputLocked}
        powerNotice={powerNotice}
        antiEscapeActive={antiEscapeActive}
        showExitConfirm={showExitConfirm}
        returnToStart={returnToStart}
      />
    );
  }

  if (screen === 'submitted' && ctx) {
    return (
      <StudentSubmittedScreen
        ctx={ctx}
        isPreview={isPreview}
        wsConnected={wsConnected}
        simOffline={simOffline}
        sessionEnded={sessionEnded}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        workStatus={workStatus}
        recentRuns={recentRuns}
        bestRun={bestRun}
        activeQuizIdx={activeQuizIdx}
        setActiveQuizIdx={setActiveQuizIdx}
        quizAnswers={quizAnswers}
        setQuizAnswers={setQuizAnswers}
        setReplayRunId={setReplayRunId}
        setReplayTime={setReplayTime}
        setReplayPlaying={setReplayPlaying}
        setScreen={setScreen}
        showExitConfirm={showExitConfirm}
        setShowExitConfirm={setShowExitConfirm}
        returnToStart={returnToStart}
        toast={toast}
        setToast={setToast}
        showToast={showToast}
        classPaused={classPaused}
        seatLocked={seatLocked}
        blackScreen={blackScreen}
        blackScreenMsg={blackScreenMsg}
        inputLocked={inputLocked}
        powerNotice={powerNotice}
        antiEscapeActive={antiEscapeActive}
      />
    );
  }

  if (screen === 'replay' && ctx) {
    return (
      <StudentReplayScreen
        ctx={ctx}
        isPreview={isPreview}
        workStatus={workStatus}
        wsConnected={wsConnected}
        recentRuns={recentRuns}
        bestRun={bestRun}
        selectedReplayRun={selectedReplayRun}
        studentReplaySim={studentReplaySim}
        maxReplayDuration={maxReplayDuration}
        replayTime={replayTime}
        replayTimeRef={replayTimeRef}
        replayPlaying={replayPlaying}
        setReplayRunId={setReplayRunId}
        setReplayTime={setReplayTime}
        setReplayPlaying={setReplayPlaying}
        setScreen={setScreen}
        classPaused={classPaused}
        seatLocked={seatLocked}
        blackScreen={blackScreen}
        blackScreenMsg={blackScreenMsg}
        inputLocked={inputLocked}
        powerNotice={powerNotice}
      />
    );
  }

  if (!ctx) return null;

  // ============================================================================
  // 页面 3：W03 学生端主界面（Blockly + 3D 视窗 + 参数滑块 + P1 Python 对照）
  // ============================================================================
  const lockedBySubmit = workStatus === 'submitted';
  const showScore = ctx.level >= ctx.task.scoring.visible_from_level;

  return (
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel={
          isPreview
            ? '教师预览（学生视角）'
            : `学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座（${ctx.display_names.join(' ')}）`
        }
        subtitle={`第 ${ctx.level} 档 · ${lastSavedText}`}
        connected={wsConnected && !simOffline}
        onGoHome={
          isPreview
            ? onGoHome
            : lockedBySubmit
              ? () => setScreen('submitted')
              : antiEscapeActive
                ? undefined
                : () => setShowExitConfirm(true)
        }
        rightSlot={
          <div className="flex items-center gap-2">
            {ctx.license_type === 'demo' && demoKitUnits.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] px-2 py-1">
                <span className="hidden text-[11px] font-extrabold text-[#9A3412] sm:inline">演示快切:</span>
                <select
                  aria-label="演示快切单元"
                  disabled={switchingDemoUnit}
                  value={ctx.task.unit_id}
                  onChange={(e) => void handleSwitchDemoUnit(e.target.value)}
                  className="max-w-[180px] rounded-lg border border-[#F4C4AC] bg-white px-2 py-0.5 text-xs font-bold text-[#0F172A] outline-none cursor-pointer"
                >
                  {demoKitUnits.map((u) => (
                    <option key={u.unit_id} value={u.unit_id}>
                      [{u.scene_name}] {u.title} ({u.model_id})
                    </option>
                  ))}
                </select>
                {ctx.reference_program && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!ctx.reference_program) return;
                      editorRef.current?.loadProgram(ctx.reference_program);
                      setProgram(ctx.reference_program);
                      showToast('已载入参考程序', 'ok');
                    }}
                    className="rounded-lg bg-[#EA5B18] px-2 py-0.5 text-[11px] font-bold text-white hover:bg-[#D44D0F] cursor-pointer whitespace-nowrap"
                  >
                    满分程序
                  </button>
                )}
              </div>
            )}
            {lockedBySubmit && !isPreview && (
              <button
                type="button"
                onClick={() => setScreen('submitted')}
                className="rounded-xl bg-[#236B46] px-3 py-1 text-xs font-bold text-white hover:bg-[#1D5C3B] cursor-pointer whitespace-nowrap"
              >
                返回提交成果页
              </button>
            )}
            {antiEscapeActive && (
              <StatusPill tone="blue">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">专注课堂中</span>
              </StatusPill>
            )}
            <AudioSettingsPopover />
            {!isPreview && demoMode && (
              <button
                type="button"
                onClick={toggleSimulatedOffline}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold ring-1 transition cursor-pointer ${
                  simOffline
                    ? 'bg-[#FFF3EC] text-[#9A3412] ring-[#F4C4AC]'
                    : 'bg-[#EFF3F8] text-[#475569] ring-[#E2E8F0] hover:bg-[#E2E8F0]'
                }`}
                title="体验断网暂存与恢复后自动补传"
              >
                {simOffline ? <CloudOff className="h-3.5 w-3.5 shrink-0" /> : <CloudUpload className="h-3.5 w-3.5 shrink-0" />}
                {simOffline ? `断网测试中${pendingCount ? ` (${pendingCount}待传)` : ''}` : '模拟断网'}
              </button>
            )}
          </div>
        }
      />

      {/* PRD V2.0 自动静默热更新提示条（替代旧版 E501 镜像告警） */}
      {hotUpdateVersion && (
        <div className="flex items-center justify-center gap-3 bg-[#EAEFFA] border-b border-[#C5D6F5] px-4 py-1.5 text-xs font-bold text-[#0E3386]">
          <Sparkles className="h-4 w-4" />
          <span>系统已更新至 v{hotUpdateVersion}，请刷新页面</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-[#0E3386] px-2.5 py-0.5 text-white hover:bg-[#0B286B] cursor-pointer"
          >
            立即刷新
          </button>
        </div>
      )}

      {/* 顶部任务动作栏（紧凑单行，不抢占积木与 3D 空间） */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#E2E8F0]/70 bg-white/85 px-4 py-2 backdrop-blur-xl sm:px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="truncate text-[21px] font-black tracking-tight text-[#0F172A] sm:text-[23px]">
            {ctx.task.title}
          </h1>
          <StatusPill tone={lockedBySubmit ? 'green' : workStatus === 'returned' ? 'orange' : 'blue'}>
            {lockedBySubmit ? '已提交' : workStatus === 'returned' ? '老师已退回' : workStatus === 'pending_sync' ? '暂存本机' : '编辑中'}
          </StatusPill>
          {recentRuns.length > 0 && (
            <span className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-xs font-bold text-[#475569] tabular-nums sm:inline-flex">
              已试 <strong className="text-[#0F172A]">{recentRuns.length}</strong> 次
              {bestRun?.outcome === 'completed' && (
                <span className="text-[#1D5C3B]">· 最快 {bestRun.duration_s}s</span>
              )}
            </span>
          )}
          {isPreview && preview?.referenceProgram && (
            <button
              type="button"
              onClick={() => editorRef.current?.loadProgram(preview.referenceProgram!)}
              className="rounded-xl border border-[#0E3386] bg-[#EAEFFA] px-3 py-1 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
            >
              载入参考程序
            </button>
          )}
        </div>

        <div className="yq-btn-group flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPython((v) => !v)}
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
              showPython
                ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
            }`}
            title="打开积木 ↔ Python 代码双视图"
          >
            <Code2 className="h-4 w-4" />
            Python
          </button>
          {ctx.level === 4 && (
            <button
              type="button"
              onClick={() => setShowWeights((v) => !v)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
                showWeights
                  ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                  : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
              }`}
            >
              <Scale className="h-4 w-4" />
              评分权重
            </button>
          )}
          {ctx.trained_replay && recentRuns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setReplayRunId(bestRun?.run_id ?? null);
                setReplayTime(0);
                setReplayPlaying(true);
                setScreen('replay');
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-white px-3.5 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
            >
              <Film className="h-4 w-4" />
              看回放
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowLessonDrawer((v) => !v)}
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
              showLessonDrawer
                ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
            }`}
          >
            <BookOpen className="h-4 w-4 text-[#0E3386]" />
            课程指南
          </button>
          <button
            type="button"
            onClick={() => void toggleHelp()}
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl border-2 px-3.5 text-sm font-bold transition cursor-pointer ${
              helpActive
                ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
            }`}
          >
            <Hand className="h-4 w-4" />
            {helpActive ? '已举手' : '举手求助'}
          </button>
          {!isPreview && (
            lockedBySubmit ? (
              <button
                type="button"
                onClick={() => setScreen('submitted')}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#236B46] px-5 text-sm font-extrabold text-white transition hover:bg-[#1D5C3B] cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                返回复盘与测验
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(true)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-5 text-sm font-extrabold text-white shadow-xs transition cursor-pointer ${
                  bestRun?.outcome === 'completed'
                    ? 'bg-[#236B46] ring-2 ring-[#236B46]/25 hover:bg-[#1D5C3B]'
                    : 'bg-[#252C34] hover:bg-[#EA5B18]'
                }`}
              >
                <Send className="h-4 w-4" />
                提交作品
              </button>
            )
          )}
        </div>
      </div>

      {/* 主体可拖拽双栏区：大屏左右分栏，窄桌面窗口（<1024px）自动上下排布避免积木画布过窄 */}
      <div
        ref={splitContainerRef}
        className="flex flex-1 min-h-0 flex-col gap-2.5 overflow-y-auto p-3 lg:flex-row lg:gap-0 lg:overflow-hidden"
      >
        {/* 左侧：积木编辑区 + 撤销/重做/清空 */}
        <div
          className="flex min-h-[380px] min-w-0 flex-1 flex-col gap-2.5 lg:min-h-0 lg:flex-none lg:basis-[var(--split-pct)]"
          style={{ '--split-pct': `${splitPct}%` } as React.CSSProperties}
        >
          <div className="flex-1 min-h-0">
            <React.Suspense fallback={<WorkspaceModuleFallback label="正在载入积木编辑器..." />}>
              <BlocklyEditor
                ref={editorRef}
                unitId={ctx.task.unit_id}
                allowedBlocks={ctx.task.blocks.whitelist}
                anchors={ctx.task.scene.anchors}
                program={program}
                globalParams={params}
                activeBlockId={activeBlockId}
                readOnly={lockedBySubmit}
                canUndo={canUndo}
                canRedo={canRedo}
                blockCount={totalBlockCount}
                onRequestClear={() => setShowClearConfirm(true)}
                onChange={(next) => setProgram(next)}
                onSelectBlock={(bid) => setSelectedBlockId(bid)}
                onUndoRedoState={(u, r) => {
                  setCanUndo(u);
                  setCanRedo(r);
                }}
              />
            </React.Suspense>
          </div>
        </div>

        {/* 可拖拽分栏手柄（双击恢复默认比例） */}
        <div
          onPointerDown={startSplitDrag}
          onDoubleClick={() => setSplitPct(51)}
          title="左右拖拽调整编辑区与 3D 视窗宽度（双击恢复默认）"
          className="group hidden lg:flex w-3 shrink-0 cursor-col-resize items-center justify-center"
        >
          <div className="h-12 w-1 rounded-full bg-[#CBD5E1] transition group-hover:h-20 group-hover:bg-[#0E3386]" />
        </div>

        {/* 右侧：交互式机器人大脑三格状态灯 + 3D 仿真视窗（或 Python 对照）+ 运行控制 + 参数滑块 */}
        <div className="flex min-h-[380px] flex-1 min-w-0 flex-col gap-2 lg:min-h-0">
          {ctx.task.meta.lesson && (() => {
            const lesson = ctx.task.meta.lesson;
            const stageDisplay = isPlaying ? activeBrainStage : (pinnedBrainStage ?? activeBrainStage);
            const stageDetail =
              stageDisplay === 'see'
                ? lesson.loop_breakdown.see
                : stageDisplay === 'think'
                  ? lesson.loop_breakdown.think
                  : stageDisplay === 'act'
                    ? lesson.loop_breakdown.act
                    : null;
            return (
              <div className="shrink-0 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white/95 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="hidden text-[11px] font-extrabold text-[#64748B] sm:inline">机器人大脑</span>
                    {(
                      [
                        {
                          id: 'see' as const,
                          label: '看 · 感知',
                          icon: Eye,
                          activeCls: 'border-[#3B82F6] bg-[#EFF6FF] text-[#1D4ED8] shadow-xs',
                        },
                        {
                          id: 'think' as const,
                          label: '想 · 决策',
                          icon: Cpu,
                          activeCls: 'border-[#8B5CF6] bg-[#F5F3FF] text-[#6D28D9] shadow-xs',
                        },
                        {
                          id: 'act' as const,
                          label: '动 · 执行',
                          icon: Zap,
                          activeCls: 'border-[#EA5B18] bg-[#FFF7ED] text-[#C2410C] shadow-xs',
                        },
                      ] as const
                    ).map((lamp, idx) => {
                      const LIcon = lamp.icon;
                      const on = stageDisplay === lamp.id;
                      return (
                        <React.Fragment key={lamp.id}>
                          <button
                            type="button"
                            onClick={() => {
                              playTapSound();
                              setPinnedBrainStage((cur) => (cur === lamp.id ? null : lamp.id));
                            }}
                            title="点击查看本课该阶段原理说明"
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-extrabold transition cursor-pointer ${
                              on
                                ? lamp.activeCls
                                : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                            }`}
                          >
                            <LIcon className={`h-3 w-3 ${on && isPlaying ? 'animate-pulse' : ''}`} />
                            {lamp.label}
                          </button>
                          {idx < 2 && <ChevronRight className="h-3 w-3 text-[#CBD5E1]" />}
                        </React.Fragment>
                      );
                    })}
                  </div>
                  <span className="hidden truncate text-[11px] font-semibold text-[#64748B] xl:inline">
                    {activeBrainStage === 'see'
                      ? '实时：感知环境与安全检测'
                      : activeBrainStage === 'think'
                        ? '实时：条件与循环决策中'
                        : activeBrainStage === 'act'
                          ? '实时：执行移动或作业动作'
                          : '点击查看本课原理'}
                  </span>
                </div>
                {pinnedBrainStage && stageDetail && (
                  <div className="flex items-center justify-between gap-2 border-t border-[#EEF2F6] bg-[#F8FAFC] px-3 py-1.5 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[#EA5B18]" />
                      <span className="truncate font-semibold text-[#334155]">{stageDetail}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setGuideTab('principles');
                          setShowLessonDrawer(true);
                        }}
                        className="text-[11px] font-extrabold text-[#0E3386] hover:underline cursor-pointer"
                      >
                        展开原理
                      </button>
                      <button
                        type="button"
                        onClick={() => setPinnedBrainStage(null)}
                        aria-label="收起提示"
                        className="rounded p-0.5 text-[#94A3B8] hover:bg-white hover:text-[#475569] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
          <div className={`grid flex-1 min-h-0 gap-2.5 ${showPython ? 'grid-rows-2' : 'grid-rows-1'}`}>
            <div className="min-h-0">
              <React.Suspense fallback={<WorkspaceModuleFallback label="正在载入 3D 仿真视口..." />}>
                <SimViewport3D
                  ref={viewportRef}
                  scene={ctx.scene}
                  taskAnchors={ctx.task.scene.anchors}
                  modelId={ctx.task.robot.model_id}
                  frames={simResult?.frames ?? []}
                  currentTime={playTime}
                  liveTimeRef={playTimeRef}
                  totalDurationS={simResult?.durationS ?? 0}
                  isPlaying={isPlaying && !isPausedRun}
                  collisionPos={simResult?.collisionPos ?? null}
                  safetyDistance={params.safety_distance ?? ctx.task.constraints.safety_distance_m}
                  guardActive={guardInProgram}
                  cameraMode={cameraMode}
                  onCameraModeChange={setCameraMode}
                  plannedRouteAnchors={plannedRouteAnchors}
                  reachedAnchorIds={reachedAnchorIds}
                  photoFlashActive={photoFlashActive}
                  activeOverlayLabel={activeOverlayLabel}
                  onTelemetry={handleViewportTelemetry}
                />
              </React.Suspense>
            </div>

            {/* W06 Python 代码对照视图（ST-15 P0：语法着色 + 双向点击高亮 + 一键复制） */}
            {showPython && (
              <div className="flex flex-col overflow-hidden rounded-2xl border border-[#16202A] bg-[#16202A] text-slate-100 shadow-sm">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
                  <span className="flex items-center gap-2 text-sm font-bold">
                    <Code2 className="h-4 w-4 text-emerald-400" />
                    Python 双视图（点击代码行定位积木）
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const txt = pythonLines.map((x) => x.line).join('\n');
                        void navigator.clipboard?.writeText(txt).then(() => {
                          setCopiedPy(true);
                          window.setTimeout(() => setCopiedPy(false), 1500);
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2 py-0.5 text-[11px] font-bold text-slate-200 transition hover:bg-white/15 cursor-pointer"
                    >
                      {copiedPy ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                      {copiedPy ? '已复制' : '复制代码'}
                    </button>
                    <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300 ring-1 ring-emerald-400/30">
                      {stepStatusText ?? (activeBlockId ? '运行中' : selectedBlockId ? '已定位' : '同步中')}
                    </span>
                  </div>
                </div>
                <div ref={pyScrollRef} className="flex-1 overflow-auto p-3 font-mono text-[13.5px] leading-relaxed select-text">
                  {pythonLines.map((item, idx) => {
                    const isHi = Boolean(highlightedBlockId && item.blockId === highlightedBlockId);
                    return (
                      <div
                        key={idx}
                        data-block-id={item.blockId ?? undefined}
                        onClick={() => {
                          if (!item.blockId) return;
                          setSelectedBlockId(item.blockId);
                          editorRef.current?.selectBlock(item.blockId);
                        }}
                        className={`flex rounded-md px-2 py-0.5 transition-colors duration-150 ${
                          item.blockId ? 'cursor-pointer hover:bg-white/[0.06]' : ''
                        } ${
                          isHi
                            ? 'bg-[#EA5B18]/30 text-amber-100 ring-1 ring-[#EA5B18]/60'
                            : ''
                        }`}
                      >
                        <span className="mr-3 w-6 shrink-0 select-none text-right text-xs text-slate-500 tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="whitespace-pre">{renderPythonSyntax(item.line)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 紧凑单行运行控制栏（零水平溢出，全部按钮直接可见） */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 yq-panel px-2.5 py-2">
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleRun()}
                disabled={isPlaying && !isPausedRun}
                title="快捷键：Ctrl+Enter / 空格"
                className="yq-btn-primary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EA5B18] px-3 text-[13px] font-extrabold text-white shadow-xs transition hover:bg-[#D44D0F] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {isPlaying ? (isPausedRun ? '继续' : '运行中') : recentRuns.length > 0 ? '再运行' : '运行'}
              </button>
              <button
                type="button"
                disabled={isPlaying && !isPausedRun}
                onClick={handleStep}
                title="逐块单步调试，观察当前积木与 3D 传感器响应"
                className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#0E3386]/35 bg-[#EAEFFA] px-2.5 text-[13px] font-bold text-[#0E3386] hover:bg-[#dce7fa] disabled:opacity-40 cursor-pointer"
              >
                <StepForward className="h-3.5 w-3.5" />
                单步
              </button>
              <button
                type="button"
                disabled={!isPlaying || isPausedRun}
                onClick={() => {
                  stepStopTimeRef.current = null;
                  setIsPausedRun(true);
                }}
                className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-[13px] font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
              >
                <Pause className="h-3.5 w-3.5" />
                暂停
              </button>
              <button
                type="button"
                onClick={() => {
                  const wasRunning = isPlaying;
                  stepStopTimeRef.current = null;
                  setStepStatusText(null);
                  setIsPlaying(false);
                  setIsPausedRun(false);
                  setPlayTime(0);
                  setSimResult(null);
                  setActiveOverlayLabel(null);
                  wsRef.current?.send({ type: 'running_state', running: false });
                  if (wasRunning) showToast(formatErrorMessage('E207', 'student'), 'info');
                }}
                className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E2E8F0] bg-white px-2.5 text-[13px] font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <RubberSegment
                aria-label="仿真倍速"
                value={String(speedMult)}
                onChange={(v) => setSpeedMult(Number(v) as 1 | 2 | 4)}
                items={[
                  { value: '1', label: '1×' },
                  { value: '2', label: '2×' },
                  { value: '4', label: '4×' },
                ]}
                size="sm"
                radius={999}
                inset={3}
                equalSlots
                trackColor="#F1F5F9"
                thumbColor="#0F172A"
                textColor="#334155"
                activeTextColor="#FFFFFF"
              />
              {recentRuns.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const d = buildStudentReportData();
                      if (d) void downloadStudentReportPng(d);
                    }}
                    className="yq-btn-secondary inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-[#159957]/40 bg-[#EDF9F2] px-2.5 text-xs font-extrabold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
                    title="一键下载高清成果海报（PNG）"
                  >
                    <Download className="h-3.5 w-3.5" />
                    报告
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowResultModal(true)}
                    className="yq-btn-secondary h-9 whitespace-nowrap rounded-xl border border-[#0E3386]/30 bg-[#EAEFFA] px-2.5 text-xs font-extrabold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                  >
                    对比({recentRuns.length})
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 教师开放参数滑块区（ST-05：同类积木统一生效，超范围不可设置） */}
          <div className="shrink-0 yq-panel px-4 py-3">
            {showWeights && ctx.level === 4 ? (
              <div>
                <div className="mb-2 flex items-center justify-between text-sm font-bold text-[#0E3386]">
                  <span className="flex items-center gap-1.5">
                    <Scale className="h-4 w-4" />
                    第四档 · 自定义评分权重（总和严格 100%）
                  </span>
                  <span>
                    合计 {Math.round(Object.values(weights).reduce((a, b) => a + b, 0) * 100)}%
                  </span>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  {Object.entries(weights).map(([name, val]) => {
                    const r = ctx.weight_ranges?.[name] ?? { min: 0.1, max: 0.8 };
                    const pct = Math.round(val * 100);
                    return (
                      <div key={name}>
                        <div className="flex justify-between text-base font-bold text-[#0F172A]">
                          <span>{name}</span>
                          <span className="text-[#0E3386]">{pct}%</span>
                        </div>
                        <input
                          type="range"
                          min={Math.round(r.min * 100)}
                          max={Math.round(r.max * 100)}
                          step={5}
                          disabled={lockedBySubmit}
                          value={pct}
                          onChange={(e) => handleWeightChange(name, Number(e.target.value))}
                          className="yq-slider mt-1.5 w-full disabled:opacity-45"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : ctx.task.params.length > 0 ? (
              <div>
                {ctx.task.params.some((p) => Math.abs((params[p.name] ?? p.default) - p.default) > 1e-4) && !lockedBySubmit && (
                  <div className="mb-1.5 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        const defaults: Record<string, number> = {};
                        for (const p of ctx.task.params) defaults[p.name] = p.default;
                        setParams((prev) => ({ ...prev, ...defaults }));
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#475569] transition hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复默认参数
                    </button>
                  </div>
                )}
                <div className={`grid gap-5 ${ctx.task.params.length >= 2 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                {ctx.task.params.map((p) => {
                  const val = params[p.name] ?? p.default;
                  const unitCn = p.unit === 'm/s' ? '米/秒' : p.unit === 'm' ? '米' : p.unit === 'cm' ? '厘米' : p.unit;
                  const label =
                    p.label ??
                    (p.name === 'speed' ? '速度' : p.name === 'safety_distance' ? '安全距离' : p.name === 'grasp_height_cm' ? '抓取高度' : p.name);
                  return (
                    <div key={p.name}>
                      <div className="flex items-center justify-between text-[18px] font-bold text-[#0F172A]">
                        <span className="flex items-center gap-1.5">
                          <Sliders className="h-4 w-4 text-[#0E3386]" />
                          {label}
                        </span>
                        <span className="rounded-lg bg-[#EAEFFA] px-2.5 py-0.5 text-[#0E3386]">
                          {val} {unitCn}
                        </span>
                      </div>
                      <input
                        type="range"
                        disabled={lockedBySubmit}
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        value={val}
                        onChange={(e) =>
                          setParams((prev) => ({ ...prev, [p.name]: Number(e.target.value) }))
                        }
                        className="yq-slider mt-2 w-full"
                      />
                      <div className="mt-0.5 flex justify-between text-xs text-[#616E7C]">
                        <span>{p.min} {unitCn}</span>
                        <span>{p.max} {unitCn}</span>
                      </div>
                    </div>
                  );
                })}
                </div>
              </div>
            ) : (
              <div className="text-center text-base text-[#475569]">本节未开放额外参数滑块，直接拼积木运行即可。</div>
            )}
          </div>
        </div>
      </div>


      {showResultModal && simResult && (
        <StudentResultModal
          ctx={ctx}
          isPreview={isPreview}
          showScore={showScore}
          lockedBySubmit={lockedBySubmit}
          simResult={simResult}
          recentRuns={recentRuns}
          bestRun={bestRun}
          capturedPhotos={capturedPhotos}
          compareRuns={compareRuns}
          buildStudentReportData={buildStudentReportData}
          replaySpecificRun={replaySpecificRun}
          setShowResultModal={setShowResultModal}
          setShowSubmitConfirm={setShowSubmitConfirm}
          setShowLessonDrawer={setShowLessonDrawer}
          setGuideTab={setGuideTab}
          setLightboxPhoto={setLightboxPhoto}
          setReplayRunId={setReplayRunId}
          setReplayTime={setReplayTime}
          setReplayPlaying={setReplayPlaying}
          setScreen={setScreen}
        />
      )}

      {showLessonDrawer && (
        <StudentLessonDrawer
          ctx={ctx}
          guideTab={guideTab}
          setGuideTab={setGuideTab}
          setShowLessonDrawer={setShowLessonDrawer}
          setScreen={setScreen}
        />
      )}

      {showClearConfirm && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl">
            <img
              src={ipConfusedImg}
              alt=""
              className="mx-auto mb-2 h-36 w-36 object-contain select-none"
            />
            <h3 className="text-[24px] font-black text-[#0F172A]">要清空积木吗？</h3>
            <p className="mt-2 text-[18px] text-[#475569]">清空后会只留下「开始任务」</p>
            <div className="yq-btn-group mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                先不清空
              </button>
              <button
                type="button"
                onClick={() => {
                  editorRef.current?.clearAndReset();
                  setShowClearConfirm(false);
                }}
                className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                确定清空
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 提交作品确认弹窗（ST-12） */}
      {showSubmitConfirm && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl">
            <img
              src={ipEncourageImg}
              alt=""
              className="mx-auto mb-2 h-36 w-36 object-contain select-none"
            />
            <h3 className="text-[24px] font-black text-[#0F172A]">准备好交作品了吗？</h3>
            <p className="mt-2 text-[18px] text-[#475569]">提交后本节课不能再改，需要修改可以请老师退回。</p>
            <div className="yq-btn-group mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                再改一改
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSubmitConfirm(false);
                  const cur = editorRef.current?.getProgram() ?? program;
                  void persistWork(cur, params, true);
                }}
                className="yq-btn-primary student-btn flex-1 rounded-2xl font-extrabold cursor-pointer"
              >
                确定提交
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxPhoto && (
        <PhotoLightbox photo={lightboxPhoto} onClose={() => setLightboxPhoto(null)} />
      )}

      {(classPaused || seatLocked || blackScreen || inputLocked || powerNotice) && (
        <PauseOverlay
          seatLocked={seatLocked && !classPaused}
          blackScreen={blackScreen}
          blackScreenMessage={blackScreenMsg}
          inputLocked={inputLocked}
          powerNotice={powerNotice}
        />
      )}

      {showExitConfirm && (
        <ExitConfirmModal
          onCancel={() => setShowExitConfirm(false)}
          onConfirm={() => {
            setShowExitConfirm(false);
            returnToStart();
          }}
        />
      )}

      {toast && (
        <ToastBanner
          text={toast.text}
          tone={toast.tone}
          position="bottom-center"
          large
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
