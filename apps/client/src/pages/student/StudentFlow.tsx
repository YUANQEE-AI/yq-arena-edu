import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION,
  BLOCK_CATALOG,
  DEFAULT_STUDENT_SEATS,
  ERROR_CATALOG,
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
import type { StudentReportData } from '../../utils/student-report';
import { AppTopBar, SpeakButton, StatusPill } from '../../components/AppChrome';
import { AudioSettingsPopover } from '../../components/AudioSettingsPopover';
import { ToastBanner } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { SafetyMascotBanner } from '../../components/SafetyMascotBanner';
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
  isDesktopClient,
  onServerVersionUpdate,
  openClassroomWebSocket,
  setBrowserDeviceToken,
  setRuntimeMode,
  setSimulatedOffline,
} from '../../api/client';
import {
  type CachedWorkDraft,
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
import { yieldToMain } from '../../utils/yield-to-main';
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
import { StudentSubmittedScreen, type QuizSync } from './StudentSubmittedScreen';
import { StudentReplayScreen } from './StudentReplayScreen';
import { StudentResultModal } from './StudentResultModal';
import { StudentLessonDrawer } from './StudentLessonDrawer';
import { StudentWorkspaceHeader } from './StudentWorkspaceHeader';
import { StudentSimControlsBar, StudentPythonMirror } from './StudentSimControlsBar';
import { StudentParamSliders } from './StudentParamSliders';
import {
  getSavedLocale,
  localizeDynamicText,
  localizeUnitTitle,
  pickLocaleText,
  useI18n,
} from '../../i18n';

export type { StudentPreviewInput };

const ipGuideImg = STUDENT_MASCOTS.guide;
const ipInspectImg = STUDENT_MASCOTS.inspect;
const ipConfusedImg = STUDENT_MASCOTS.confused;
const ipEncourageImg = STUDENT_MASCOTS.encourage;
const ipWaitImg = STUDENT_MASCOTS.wait;

const DESKTOP_LAST_CLAIM_KEY = 'yq_desktop_last_claim';
const sessionClaimKey = (session: string, seat: number) => `yq_sync_claim_${session}_${seat}`;
const workSignature = (program: Program, params: Record<string, number>, weights?: Record<string, number>) =>
  JSON.stringify([program, params, weights]);

type SavedStatusState =
  | { kind: 'auto' }
  | { kind: 'not_saved' }
  | { kind: 'pending_draft' }
  | { kind: 'submitted' }
  | { kind: 'synced' }
  | { kind: 'stale' }
  | { kind: 'submitted_server' }
  | { kind: 'saved_at'; time: string }
  | { kind: 'submitted_locked' }
  | { kind: 'ended' }
  | { kind: 'seat_reclaimed' }
  | { kind: 'service_locked' }
  | { kind: 'cached_local' }
  | { kind: 'flushed_submitted' }
  | { kind: 'server_submitted' }
  | { kind: 'teacher_reset' }
  | { kind: 'ended_auto_submit' }
  | { kind: 'returned' };

const txLive = (zh: string, pt: string, en: string, tw?: string): string =>
  pickLocaleText(getSavedLocale(), zh, pt, en, tw);

const tErrLive = (code: ErrorCode, vars?: Record<string, string | number>): string =>
  formatErrorMessage(code, 'student', vars, getSavedLocale());

const localizeApiErrorLive = (err: ApiError): string => {
  const loc = getSavedLocale();
  if (err.code && err.code in ERROR_CATALOG) {
    return formatErrorMessage(err.code as ErrorCode, 'student', undefined, loc);
  }
  return localizeDynamicText(err.message, loc);
};

export const StudentFlow: React.FC<{
  onGoHome: () => void;
  /** 教师端单元/备课预览模式（TE-07：与学生端完全一致的运行体验） */
  preview?: StudentPreviewInput;
  /** 通知顶层路由当前是否处于课堂防脱离锁定态 */
  onClassroomLockChange?: (locked: boolean) => void;
}> = ({ onGoHome, preview, onClassroomLockChange }) => {
  const isPreview = Boolean(preview);
  const { locale, tx, tUnit, tScene, tBlock, tAnchor, tLevel, tRobot, tDyn } = useI18n();

  const [screen, setScreen] = useState<StudentScreen>(isPreview ? 'task_card' : 'start');
  const [demoMode, setDemoMode] = useState<boolean>(() => isDemoMode());
  const [simSeatMac, setSimSeatMac] = useState('00:1A:2B:07:01:07'); // 仅演示模式使用
  const [simMacManual, setSimMacManual] = useState(false);
  const [seatCapacity, setSeatCapacity] = useState(DEFAULT_STUDENT_SEATS);
  const [occupiedSeats, setOccupiedSeats] = useState<number[]>([]);
  const [identify, setIdentify] = useState<SeatIdentifyResp | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [claimingSeat, setClaimingSeat] = useState(false);
  const [swipeResetKey, setSwipeResetKey] = useState(0);
  const [hotUpdateVersion, setHotUpdateVersion] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [demoKitUnits, setDemoKitUnits] = useState<DemoQuickUnit[]>([]);
  const [switchingDemoUnit, setSwitchingDemoUnit] = useState(false);

  // W01 班级码进入（纯触控大数字键盘，零键盘输入 ST-02）
  const [demoQuickLogin, setDemoQuickLogin] = useState<{
    enabled: boolean;
    student_class_code: string | null;
    student_seat_no: number;
  } | null>(null);
  const [classCodeInput, setClassCodeInput] = useState('');
  const [codeStep, setCodeStep] = useState(1);
  const [pickedSeat, setPickedSeat] = useState<number>(() => {
    const cliSeat = getDesktopBridge()?.configuredSeatNo;
    return typeof cliSeat === 'number' && cliSeat >= 1 && cliSeat <= MAX_STUDENT_SEATS ? cliSeat : 7;
  });
  const autoJoinedSessionRef = useRef<string | null>(null);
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
      class_name: txLive('教师预览', 'Pré-visualização', 'Teacher Preview'),
      plan_title: txLive('单元预览模式', 'Pré-visualização da Unidade', 'Unit Preview Mode'),
      seat_no: 0,
      display_names: [txLive('教师预览', 'Pré-visualização', 'Teacher Preview')],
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
  const [revisionNote, setRevisionNote] = useState('');
  const latestWorkWriteRef = useRef<{ key: string; savedAt: string; submit: boolean } | null>(null);
  const workClockRef = useRef(0);
  const dirtyAtRef = useRef<string | null>(null);
  const lastSnapshotRef = useRef('');
  const flushingRef = useRef<Promise<void> | null>(null);
  const joinRequestRef = useRef(0);
  const bumpWorkClock = useCallback((ts?: string | null) => {
    const parsed = Date.parse(ts ?? '');
    if (Number.isFinite(parsed) && parsed > workClockRef.current) {
      workClockRef.current = parsed;
    }
  }, []);
  const [savedStatus, setSavedStatus] = useState<SavedStatusState>({ kind: 'auto' });
  const lastSavedText = useMemo(() => {
    switch (savedStatus.kind) {
      case 'not_saved':
        return tx('尚未保存，请检查连接后重试', 'Não guardado. Tenta de novo.', 'Not saved. Check your connection and retry.');
      case 'pending_draft':
        return tx('有本机暂存待补传', 'Rascunho local pendente', 'Local draft pending sync', '有本機暫存待補傳');
      case 'submitted':
        return tx('已提交', 'Submetido', 'Submitted');
      case 'synced':
        return tx('已同步到服务器', 'Sincronizado', 'Synced to server', '已同步到伺服器');
      case 'stale':
        return tx('服务器已有更新的作品版本', 'Existe versão mais recente no servidor', 'Newer version on server', '伺服器已有更新的作品版本');
      case 'submitted_server':
        return tx('已提交到老师电脑', 'Enviado ao professor', 'Submitted to teacher');
      case 'saved_at':
        return tx(`已保存 ${savedStatus.time}`, `Guardado ${savedStatus.time}`, `Saved ${savedStatus.time}`, `已儲存 ${savedStatus.time}`);
      case 'submitted_locked':
        return tx('作品已提交（如需修改请老师退回）', 'Submetido (pede devolução para editar)', 'Submitted (ask teacher to return)');
      case 'ended':
        return tx('当前课堂已结束', 'Aula terminada', 'Class has ended');
      case 'seat_reclaimed':
        return tx('座位已被接管，请重新入座', 'Lugar assumido · volta a entrar', 'Seat reclaimed · please rejoin', '座位已被接管，請重新入座');
      case 'service_locked':
        return tx('学校服务已暂停或受限', 'Serviço escolar temporariamente bloqueado', 'School service paused or restricted', '學校服務已暫停或受限');
      case 'cached_local':
        return tx('已暂存本机，连上后自动补传', 'Guardado local · sincroniza ao ligar', 'Saved locally; will sync online');
      case 'flushed_submitted':
        return tx('已补传并提交到老师电脑', 'Sincronizado e submetido', 'Synced & submitted');
      case 'server_submitted':
        return tx('服务器上的作品已提交', 'Trabalho já submetido no servidor', 'Already submitted on server', '伺服器上的作品已提交');
      case 'teacher_reset':
        return tx('老师已重置编辑区', 'Editor reposto pelo professor', 'Workspace reset by teacher', '老師已重設編輯區');
      case 'ended_auto_submit':
        return tx('下课自动提交', 'Submetido no fim da aula', 'Auto-submitted at class end');
      case 'returned':
        return tx('老师已退回，可继续修改', 'Devolvido · podes continuar a editar', 'Returned · ready to edit');
      case 'auto':
      default:
        return tx('自动保存已开启', 'Gravação automática ativa', 'Autosave on', '自動儲存已開啟');
    }
  }, [savedStatus, tx]);
  const [helpActive, setHelpActive] = useState(false);
  const [classPaused, setClassPaused] = useState(false);
  const [focusLocked, setFocusLocked] = useState(false);
  const [seatLocked, setSeatLocked] = useState(false);
  const [blackScreen, setBlackScreen] = useState(false);
  const [blackScreenMsg, setBlackScreenMsg] = useState('');
  const [inputLocked, setInputLocked] = useState(false);
  const classroomLocked = classPaused || seatLocked || blackScreen || inputLocked;
  const lockFlagsRef = useRef({
    classPaused: false,
    seatLocked: false,
    blackScreen: false,
    inputLocked: false,
  });
  const bootSyncSettledRef = useRef(!Boolean(getDesktopBridge()?.watchdogRelaunched));
  const wasClassroomLockedRef = useRef(false);
  const confirmedUnlockRef = useRef(false);
  const [bootSyncVersion, setBootSyncVersion] = useState(0);
  const focusLockedRef = useRef(focusLocked);
  focusLockedRef.current = focusLocked;
  const lastClassCodeRef = useRef<string>('');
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
  const [stepState, setStepState] = useState<{ index: number; total: number; blockType: string | null } | null>(null);
  const stepStatusText = useMemo(() => {
    if (!stepState) return null;
    const label = stepState.blockType
      ? tBlock(stepState.blockType)
      : tx('执行步骤', 'Ação', 'Step', '執行步驟');
    return tx(
      `单步 ${stepState.index}/${stepState.total} · ${label}`,
      `Passo ${stepState.index}/${stepState.total} · ${label}`,
      `Step ${stepState.index}/${stepState.total} · ${label}`,
      `單步 ${stepState.index}/${stepState.total} · ${label}`,
    );
  }, [stepState, tBlock, tx]);
  const setStepStatusText = useCallback((v: string | null) => {
    if (!v) setStepState(null);
  }, []);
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
  const [quizSync, setQuizSync] = useState<QuizSync>('ready');
  const [activeQuizIdx, setActiveQuizIdx] = useState(0);

  useEffect(() => {
    setCardStep('brief');
    setSelectedLoopNode('see');
    setSelectedConceptIdx(0);
    setPredictChoice(null);
    setQuizAnswers(ctx?.quiz_state?.answers ?? {});
    setQuizSync(ctx?.quiz_state?.passed ? 'passed' : 'ready');
    setActiveQuizIdx(0);
    setShowLessonDrawer(false);
    setGuideTab('mission');
    setPinnedBrainStage(null);
    setShowExitConfirm(false);
  }, [ctx?.session_id, ctx?.seat_no, ctx?.claim_token, ctx?.task.unit_id]);

  useEffect(() => {
    setShowExitConfirm(false);
  }, [screen]);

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
    setShowExitConfirm(false);
    lockFlagsRef.current = {
      classPaused: false,
      seatLocked: false,
      blackScreen: false,
      inputLocked: false,
    };
    setFocusLocked(false);
    setSeatLocked(false);
    setBlackScreen(false);
    setBlackScreenMsg('');
    setInputLocked(false);
    setClassPaused(false);
    setPowerNotice(null);
    setHelpActive(false);
    bootSyncSettledRef.current = true;
    confirmedUnlockRef.current = true;
    wasClassroomLockedRef.current = false;
    if (!isPreview) {
      const desktop = getDesktopBridge();
      void desktop?.setClassroomLock?.(false, true).catch(() => {});
      void desktop?.setBlackScreen?.(false).catch(() => {});
      void desktop?.setInputLock?.(false).catch(() => {});
    }
    wsRef.current?.close();
    wsRef.current = null;
    if (activeClaimRef.current?.session_id) {
      autoJoinedSessionRef.current = activeClaimRef.current.session_id;
    }
    try {
      localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY);
    } catch {
      // ignore storage errors
    }
    ++joinRequestRef.current;
    latestWorkWriteRef.current = null;
    dirtyAtRef.current = null;
    setPendingCount(0);
    releaseActiveSeat(false);
    setCtx(null);
    setScreen('start');
  }, [isPreview, releaseActiveSeat]);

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

  useEffect(() => {
    if (!isPreview) return onServerVersionUpdate(setHotUpdateVersion);
  }, [isPreview]);

  const discoveryRequest = useRef(0);
  const refreshClassInfo = useCallback(() => {
    const request = ++discoveryRequest.current;
    void apiRequest<{
      seat_capacity?: number;
      runtime_mode?: 'production' | 'demo';
      occupied_seats?: number[];
      demo_quick_login?: {
        enabled?: boolean;
        student_class_code?: string | null;
        student_seat_no?: number;
      };
    }>('/api/v1/discovery')
      .then((d) => {
        if (request !== discoveryRequest.current) return;
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        setDemoMode(isD);
        if (typeof d.seat_capacity === 'number' && d.seat_capacity >= 1) {
          setSeatCapacity(Math.min(MAX_STUDENT_SEATS, Math.max(1, d.seat_capacity)));
        }
        if (Array.isArray(d.occupied_seats)) {
          setOccupiedSeats(d.occupied_seats);
        }
        if (isD && !isDesktopClient() && d.demo_quick_login?.enabled) {
          const code =
            typeof d.demo_quick_login.student_class_code === 'string' && d.demo_quick_login.student_class_code.trim()
              ? d.demo_quick_login.student_class_code.trim()
              : null;
          const seatNo =
            typeof d.demo_quick_login.student_seat_no === 'number' && d.demo_quick_login.student_seat_no >= 1
              ? d.demo_quick_login.student_seat_no
              : 7;
          setDemoQuickLogin({ enabled: true, student_class_code: code, student_seat_no: seatNo });
          lastClassCodeRef.current = code ?? '';
          setClassCodeInput(code ?? '');
          setPickedSeat((prev) => (prev >= 1 ? prev : seatNo));
        } else {
          setDemoQuickLogin(null);
        }
      })
      .catch(() => {});
  }, []);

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
      setRevisionNote('');
      latestWorkWriteRef.current = null;
      dirtyAtRef.current = null;
      lastSnapshotRef.current = '';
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
      const locTitle = localizeUnitTitle(r.task.unit_id, r.task.title, getSavedLocale());
      showToast(
        txLive(`已切换演示单元：${locTitle}`, `Unidade de demonstração: ${locTitle}`, `Switched demo unit: ${locTitle}`),
        'ok',
      );
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? localizeApiErrorLive(err)
          : err instanceof Error
            ? localizeDynamicText(err.message, getSavedLocale())
            : txLive('演示切课失败', 'Falha ao mudar de unidade', 'Failed to switch demo unit'),
        'warn',
      );
    } finally {
      setSwitchingDemoUnit(false);
    }
  };

  // 纯浏览器无 MAC 三层渐进认座（固定内网 IP -> 浏览器持久化 device_token -> 兼容可选 MAC -> 4位班级码+45格选座兜底）
  const lastIdentifyMacRef = useRef<string | undefined>(undefined);
  const identifyRequest = useRef(0);
  const refreshIdentify = useCallback(async (mac: string, manualOverride = false) => {
    if (isPreview) return;
    const request = ++identifyRequest.current;
    setStartError(null);
    try {
      const desktop = getDesktopBridge();
      const realMac = desktop ? await desktop.getMacAddress() : null;
      const useMac = demoMode
        ? (manualOverride ? mac : realMac || mac) || '00:1A:2B:07:01:07'
        : realMac || undefined;
      lastIdentifyMacRef.current = useMac;
      const deviceToken = getBrowserDeviceToken();
      const resp = await apiRequest<SeatIdentifyResp & { ok: boolean }>('/api/v1/seats/identify', {
        method: 'POST',
        body: {
          device_token: deviceToken,
          ...(useMac ? { mac_address: useMac } : {}),
          client_version: APP_VERSION,
        },
      });
      if (request !== identifyRequest.current) return;
      setIdentify(resp);
      if (typeof resp.seat_capacity === 'number' && resp.seat_capacity >= 1) {
        setSeatCapacity(Math.min(MAX_STUDENT_SEATS, Math.max(1, resp.seat_capacity)));
      }
      if (Array.isArray(resp.occupied_seats)) {
        setOccupiedSeats(resp.occupied_seats);
      }
      if (resp.seat_no) setPickedSeat(resp.seat_no);
      if (!resp.active_session && !bootSyncSettledRef.current) {
        bootSyncSettledRef.current = true;
        confirmedUnlockRef.current = true;
        setBootSyncVersion((v) => v + 1);
      }
    } catch {
      if (request !== identifyRequest.current) return;
      setIdentify(null);
      setStartError(tErrLive('E101'));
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
      const seatPad = String(r.seat_no).padStart(2, '0');
      showToast(
        txLive(
          `已记住这台电脑是 ${seatPad} 号座位`,
          `Este PC foi guardado como Lugar ${seatPad}`,
          `Remembered this PC as Seat ${seatPad}`,
          `已記住這台電腦是 ${seatPad} 號座位`,
        ),
        'ok',
      );
      await refreshIdentify(simSeatMac, false);
    } catch (err) {
      setStartError(
        err instanceof ApiError
          ? localizeApiErrorLive(err)
          : err instanceof Error
            ? localizeDynamicText(err.message, getSavedLocale())
            : txLive('机房认座失败', 'Falha ao registar o lugar', 'Failed to claim seat'),
      );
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
    refreshClassInfo();
    let opened = false;
    const conn = openClassroomWebSocket({
      role: 'student',
      onStatusChange: (connected) => {
        setWsConnected(connected);
        if (connected && opened) {
          refreshClassInfo();
          void refreshIdentify(simSeatMac, simMacManual);
        }
        if (connected) opened = true;
      },
      onMessage: (msg) => {
        const ev = String(msg.event ?? '');
        if (ev === 'session_started' || ev === 'seating_updated' || ev === 'session_ended') {
          if (ev === 'session_started' || ev === 'session_ended') {
            try {
              localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY);
            } catch {
              // ignore storage errors
            }
          }
          void refreshIdentify(simSeatMac, simMacManual);
          if (ev !== 'seating_updated') refreshClassInfo();
        }
      },
    });
    return () => {
      ++discoveryRequest.current;
      conn.close();
    };
  }, [isPreview, screen, simSeatMac, simMacManual, refreshIdentify, refreshClassInfo]);

  const applyJoinPayload = useCallback(async (data: JoinResponse, jumpToTaskCard = true) => {
    const request = joinRequestRef.current;
    const localDraft = await getLocalDraft(data.session_id, data.seat_no, data.task.unit_id).catch(() => undefined);
    if (request !== joinRequestRef.current) return;
    const wasUnsettled = !bootSyncSettledRef.current;
    bootSyncSettledRef.current = true;
    dirtyAtRef.current = null;
    lastSnapshotRef.current = data.work ? workSignature(data.work.program, data.work.params, data.work.weights) : '';
    setCtx(data);
    setRevisionNote(data.work?.revision_note ?? '');
    lockFlagsRef.current = {
      classPaused: Boolean(data.paused),
      seatLocked: Boolean(data.seat_locked),
      blackScreen: Boolean(data.black_screen),
      inputLocked: Boolean(data.input_locked),
    };
    setClassPaused(data.paused);
    setFocusLocked(Boolean(data.focus_locked));
    setSeatLocked(Boolean(data.seat_locked));
    setBlackScreen(Boolean(data.black_screen));
    setBlackScreenMsg('');
    setInputLocked(Boolean(data.input_locked));
    setPowerNotice(null);
    setHelpActive(data.help_active);
    if (!data.focus_locked && !data.seat_locked && (wasUnsettled || wasClassroomLockedRef.current)) {
      confirmedUnlockRef.current = true;
      setBootSyncVersion((v) => v + 1);
    }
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
    setQuizSync(data.quiz_state?.passed ? 'passed' : 'ready');

    // 缓存任务卡以支持断网后打开（ST-03，零姓名）
    void cacheTaskCardOffline(data.task.unit_id, data.task.meta).catch(() => {});
    const defaultParams: Record<string, number> = {};
    for (const p of data.task.params) defaultParams[p.name] = p.default;

    let restoredWeights: Record<string, number> | undefined;
    latestWorkWriteRef.current = null;
    workClockRef.current = 0;
    bumpWorkClock(data.work?.saved_at);
    bumpWorkClock(localDraft?.saved_at);
    if (data.seat_no > 0) {
      try {
        localStorage.setItem('yq_last_joined_seat_no', String(data.seat_no));
      } catch {
        // ignore storage errors
      }
    }
    if (localDraft && !localDraft.synced && data.work?.status !== 'submitted' && (!data.work || localDraft.saved_at > data.work.saved_at)) {
      lastSnapshotRef.current = workSignature(localDraft.program, localDraft.params, localDraft.weights);
      latestWorkWriteRef.current = { key: localDraft.key, savedAt: localDraft.saved_at, submit: Boolean(localDraft.submit) };
      setProgram(localDraft.program);
      setParams({ ...defaultParams, ...localDraft.params });
      restoredWeights = localDraft.weights;
      setWorkStatus('pending_sync');
      setSavedStatus({ kind: 'pending_draft' });
    } else if (data.work) {
      setProgram(data.work.program);
      setParams({ ...defaultParams, ...data.work.params });
      restoredWeights = data.work.weights;
      setWorkStatus(data.work.status);
      setSavedStatus(data.work.status === 'submitted' ? { kind: 'submitted' } : { kind: 'synced' });
    } else {
      setProgram(data.initial_program);
      setParams(defaultParams);
      setWorkStatus('editing');
      setSavedStatus({ kind: 'auto' });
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

  const joinSeat = async (opts: { seatNo: number; classCode?: string; forceReclaim?: boolean; claimTokenOverride?: string }) => {
    const request = ++joinRequestRef.current;
    setStartError(null);
    setCodeError(null);
    setCodeConflictSeat(null);
    try {
      const desktop = getDesktopBridge();
      let savedToken = opts.claimTokenOverride ?? sessionStorage.getItem(`yq_claim_${opts.seatNo}`) ?? undefined;
      if (!savedToken && desktop) {
        try {
          const rawDesktopClaim = localStorage.getItem(DESKTOP_LAST_CLAIM_KEY);
          if (rawDesktopClaim) {
            const parsed = JSON.parse(rawDesktopClaim) as {
              session_id?: string;
              seat_no?: number;
              claim_token?: string;
            };
            const activeSid = identify?.active_session?.session_id ?? identify?.active_session_id;
            if (
              parsed.claim_token &&
              parsed.seat_no === opts.seatNo &&
              Boolean(activeSid) &&
              parsed.session_id === activeSid
            ) {
              savedToken = parsed.claim_token;
            }
          }
        } catch {
          // ignore malformed localStorage
        }
      }
      const deviceToken = getBrowserDeviceToken();
      const macAddress = lastIdentifyMacRef.current;
      const effectiveClassCode =
        opts.classCode ??
        (demoQuickLogin?.enabled && demoQuickLogin.student_class_code ? demoQuickLogin.student_class_code : undefined);
      if (effectiveClassCode?.trim()) {
        lastClassCodeRef.current = effectiveClassCode.trim();
      }
      const effectiveForceReclaim =
        opts.forceReclaim ?? (demoQuickLogin?.enabled ? true : !opts.classCode);
      const resp = await apiRequest<JoinResponse>('/api/v1/student/join', {
        method: 'POST',
        body: {
          seat_no: opts.seatNo,
          class_code: effectiveClassCode,
          claim_token: savedToken,
          device_token: deviceToken || undefined,
          ...(macAddress ? { mac_address: macAddress } : {}),
          client_version: APP_VERSION,
          client_id: getClientId(),
          force_reclaim: effectiveForceReclaim,
        },
      });
      if (request !== joinRequestRef.current) return;
      sessionStorage.setItem(`yq_claim_${opts.seatNo}`, resp.claim_token);
      sessionStorage.setItem(sessionClaimKey(resp.session_id, resp.seat_no), resp.claim_token);
      if (desktop) {
        try {
          localStorage.setItem(
            DESKTOP_LAST_CLAIM_KEY,
            JSON.stringify({
              session_id: resp.session_id,
              seat_no: resp.seat_no,
              claim_token: resp.claim_token,
            }),
          );
        } catch {
          // ignore storage quota errors
        }
      }
      await applyJoinPayload(resp, true);
    } catch (err) {
      if (request !== joinRequestRef.current) return;
      setSwipeResetKey((k) => k + 1);
      if (err instanceof ApiError) {
        if (err.status === 404 && !bootSyncSettledRef.current) {
          bootSyncSettledRef.current = true;
          confirmedUnlockRef.current = true;
          setBootSyncVersion((v) => v + 1);
        }
        if (err.code === 'E106' && err.data?.retry_after_s) {
          setLockCountdown(Number(err.data.retry_after_s));
        }
        const msg = localizeApiErrorLive(err);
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
        const msg = tErrLive('E101');
        if (screen === 'code_entry') setCodeError(msg);
        else setStartError(msg);
      }
    }
  };

  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const workStatusRef = useRef(workStatus);
  workStatusRef.current = workStatus;

  const refreshPendingCount = useCallback(async () => {
    const [drafts, runs] = await Promise.all([getUnsyncedDrafts().catch(() => []), getPendingRuns().catch(() => [])]);
    const current = ctxRef.current;
    const here = (row: { session_id: string; seat_no: number }) =>
      current?.session_id === row.session_id && current.seat_no === row.seat_no;
    setPendingCount(drafts.filter(here).length + runs.filter(here).length);
  }, []);
  useEffect(() => {
    if (!isPreview && ctx) void refreshPendingCount();
  }, [ctx, isPreview, refreshPendingCount]);

  // 保存作品（ST-12：先存本机 IndexedDB 零姓名，再上传服务器；断网提示 E301 并标记待补传）
  const persistWork = useCallback(
    async (nextProg: Program, nextParams: Record<string, number>, submit = false, finalEditAt?: string) => {
      if (isPreview || !ctx || (sessionEndedRef.current && !finalEditAt)) return;
      const key = `${ctx.session_id}:${ctx.seat_no}:${ctx.task.unit_id}`;
      const previous = latestWorkWriteRef.current;
      workClockRef.current = Math.max(Date.now(), workClockRef.current + 1);
      const savedAt = finalEditAt ?? new Date(workClockRef.current).toISOString();
      lastSnapshotRef.current = workSignature(nextProg, nextParams, ctx.level === 4 ? weights : undefined);
      dirtyAtRef.current = null;
      const submitting = submit || (previous?.key === key && previous.submit);
      const attempt = { key, savedAt, submit: submitting };
      latestWorkWriteRef.current = attempt;
      // 始终先写入零姓名本地缓存
      const cached = await saveLocalDraft({
        session_id: ctx.session_id,
        seat_no: ctx.seat_no,
        unit_id: ctx.task.unit_id,
        program: nextProg,
        params: nextParams,
        weights: ctx.level === 4 ? weights : undefined,
        submit: submitting,
        saved_at: savedAt,
        synced: false,
      }).then(() => true, () => false);
      if (latestWorkWriteRef.current !== attempt && !finalEditAt && !submitting) return;

      try {
        const res = await apiRequest<{ ok: true; status: 'editing' | 'returned' | 'submitted'; saved_at?: string; skipped_stale?: boolean }>('/api/v1/student/works', {
          method: 'POST',
          priority: submitting ? undefined : 'low',
          timeoutMs: 10000,
          body: {
            session_id: ctx.session_id,
            seat_no: ctx.seat_no,
            unit_id: ctx.task.unit_id,
            program: nextProg,
            params: nextParams,
            weights: ctx.level === 4 ? weights : undefined,
            submit: submitting,
            saved_at: savedAt,
            claim_token: ctx.claim_token,
          },
        });
        bumpWorkClock(res.saved_at);
        await markDraftSynced(key, savedAt).catch(() => {});
        if (pendingCount) void refreshPendingCount();
        if (latestWorkWriteRef.current !== attempt) return;
        attempt.submit = false;
        setWorkStatus(res.status);
        if (res.skipped_stale) {
          setSavedStatus({ kind: 'stale' });
          if (submitting) {
            showToast(
              txLive(
                '本次提交未覆盖服务器上的作品，请核对后重试',
                'A submissão não substituiu a versão mais recente no servidor. Verifica e tenta novamente.',
                'Submission did not overwrite a newer version on the server. Please check and retry.',
                '本次提交未覆蓋伺服器上的作品，請核對後重試',
              ),
              'warn',
            );
          }
          return;
        }
        setSavedStatus(
          res.status === 'submitted'
            ? { kind: 'submitted_server' }
            : { kind: 'saved_at', time: new Date().toTimeString().slice(0, 5) },
        );
        if (submitting && res.status === 'submitted' && !sessionEndedRef.current) {
          setShowResultModal(false);
          setScreen('submitted');
          const subMsg = txLive('作品已提交', 'Trabalho submetido', 'Work submitted');
          showToast(subMsg, 'ok');
          speakAuto(subMsg, { delayMs: 220 });
        }
      } catch (err) {
        if (latestWorkWriteRef.current !== attempt) return;
        if (!cached) {
          lastSnapshotRef.current = '';
          setSavedStatus({ kind: 'not_saved' });
          showToast(txLive('未能保存到本机或老师电脑，请保留页面并重试', 'Não foi possível guardar. Mantém a página aberta e tenta de novo.', 'Could not save. Keep this page open and retry.'), 'warn');
          return;
        }
        // 区分业务终态（409 已提交 / 404 课堂已结束 / 403 E102 座位凭据失效）与临时停服锁定（E410/E405/E406/E408 保留本地草稿待恢复）
        if (err instanceof ApiError && err.status === 403) {
          if (err.code === 'E102') {
            try {
              localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY);
            } catch {
              // ignore storage errors
            }
            await markDraftSynced(key, savedAt).catch(() => {});
            if (latestWorkWriteRef.current !== attempt) return;
            attempt.submit = false;
            setSavedStatus({ kind: 'seat_reclaimed' });
            showToast(
              txLive(
                '当前座位已被接管或凭据已失效，请重新入座后再继续保存',
                'Este lugar foi assumido ou a sessão expirou. Volta a entrar no lugar para guardar.',
                'This seat was reclaimed or your session expired. Please rejoin your seat to continue saving.',
                '目前座位已被接管或憑證已失效，請重新入座後再繼續儲存',
              ),
              'warn',
            );
          } else {
            // Preserve local IndexedDB draft on temporary restriction (E410/E405/E406/E408)
            setWorkStatus('pending_sync');
            setSavedStatus({ kind: 'service_locked' });
            await refreshPendingCount();
            showToast(localizeApiErrorLive(err), 'warn');
          }
          return;
        }
        if (err instanceof ApiError && (err.status === 409 || err.status === 404 || err.status === 400)) {
          await markDraftSynced(key, savedAt).catch(() => {});
          if (latestWorkWriteRef.current !== attempt) return;
          attempt.submit = false;
          if (err.status === 409 && (!sessionEndedRef.current || err.data?.status === 'submitted')) {
            setWorkStatus('submitted');
            setSavedStatus({ kind: 'submitted_locked' });
          } else {
            setWorkStatus('editing');
            setSavedStatus({ kind: err.status === 400 ? 'not_saved' : 'ended' });
          }
          showToast(localizeApiErrorLive(err), 'info');
          return;
        }
        setWorkStatus('pending_sync');
        setSavedStatus({ kind: 'cached_local' });
        await refreshPendingCount();
        showToast(tErrLive('E301'), 'warn');
      }
    },
    [ctx, isPreview, weights, showToast, pendingCount, refreshPendingCount],
  );

  // 保留本地答题反馈，收到校端确认后才点亮档案徽章。每次提交完整答案，失败后可直接重试。
  const saveQuiz = async (answers: Record<number, number>) => {
    if (!ctx || quizSync === 'saving' || (!isPreview && quizSync === 'passed')) return;
    setQuizAnswers(answers);
    if (isPreview || sessionEnded) return;
    const isCurrent = () => {
      const current = ctxRef.current;
      return current?.session_id === ctx.session_id && current.seat_no === ctx.seat_no &&
        current.claim_token === ctx.claim_token && current.task.unit_id === ctx.task.unit_id;
    };
    setQuizSync('saving');
    try {
      const result = await apiRequest<{ quiz_state: JoinResponse['quiz_state'] }>('/api/v1/student/quiz', {
        method: 'POST',
        timeoutMs: 8000,
        body: {
          session_id: ctx.session_id, seat_no: ctx.seat_no, unit_id: ctx.task.unit_id,
          answers, claim_token: ctx.claim_token,
        },
      });
      if (!isCurrent()) return;
      const saved = result.quiz_state;
      if (!saved) {
        setQuizSync('failed');
        return;
      }
      setQuizAnswers(saved.answers);
      setQuizSync(saved.passed ? 'passed' : 'ready');
      if (saved.passed && saved.badge_name && quizSync !== 'passed') {
        const name = tDyn(saved.badge_name);
        showToast(tx(
          `已点亮本课徽章「${name}」并同步至学习档案`,
          `Insígnia «${name}» desbloqueada e guardada no portefólio!`,
          `Badge "${name}" unlocked and saved to your portfolio!`,
        ), 'ok');
      }
    } catch {
      if (isCurrent()) setQuizSync('failed');
    }
  };

  // A successful hand-in must lock the editor immediately, even if a separate run upload then fails.
  const flushPending = useCallback(async () => {
    if (isPreview || getSimulatedOffline()) return;
    const [drafts, runs] = await Promise.all([getUnsyncedDrafts(), getPendingRuns()]);
    type QueuedItem = Pick<CachedWorkDraft, 'session_id' | 'seat_no' | 'unit_id'>;
    const claimFor = (item: QueuedItem) => {
      const current = ctxRef.current;
      return current?.session_id === item.session_id && current.seat_no === item.seat_no
        ? current.claim_token : sessionStorage.getItem(sessionClaimKey(item.session_id, item.seat_no));
    };
    const isCurrent = (item: QueuedItem, token: string) => {
      const current = ctxRef.current;
      return current?.session_id === item.session_id && current.seat_no === item.seat_no &&
        current.task.unit_id === item.unit_id && current.claim_token === token;
    };
    const terminal = (err: unknown): err is ApiError => err instanceof ApiError &&
      ([400, 404, 409].includes(err.status) || (err.status === 403 && err.code === 'E102'));
    const handleRejected = (err: ApiError) => {
      if (err.code === 'E102') {
        try { localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY); } catch { /* Storage may be disabled. */ }
        setSavedStatus({ kind: 'seat_reclaimed' });
      } else {
        setSavedStatus({ kind: err.status === 400 ? 'not_saved' : 'ended' });
      }
      showToast(localizeApiErrorLive(err), 'warn');
    };

    let flushed = 0;
    for (const d of drafts) {
      const token = claimFor(d);
      if (!token) continue;
      let result: { status: string; saved_at?: string; skipped_stale?: boolean };
      try {
        result = await apiRequest('/api/v1/student/works', {
          method: 'POST', timeoutMs: 10000, priority: d.submit ? undefined : 'low',
          body: {
            session_id: d.session_id, seat_no: d.seat_no, unit_id: d.unit_id, claim_token: token,
            program: d.program, params: d.params, weights: d.weights, submit: d.submit, saved_at: d.saved_at,
          },
        });
      } catch (err) {
        if (!terminal(err)) throw err;
        if (err.status === 409 && err.data?.status === 'submitted') {
          result = { status: 'submitted', skipped_stale: true };
        } else {
          if (await markDraftSynced(d.key, d.saved_at) && isCurrent(d, token)) {
            if (latestWorkWriteRef.current?.savedAt === d.saved_at) latestWorkWriteRef.current.submit = false;
            setWorkStatus((s) => s === 'pending_sync' ? 'editing' : s);
            handleRejected(err);
          }
          continue;
        }
      }
      const current = await markDraftSynced(d.key, d.saved_at);
      if (!current || !isCurrent(d, token)) continue;
      const latest = latestWorkWriteRef.current;
      if (latest?.key === d.key && latest.savedAt !== d.saved_at) continue;
      if (latest?.key === d.key) latest.submit = false;
      bumpWorkClock(result.saved_at);
      if (result.status === 'submitted') {
        setWorkStatus('submitted');
        setSavedStatus(result.skipped_stale ? { kind: 'server_submitted' } : { kind: 'flushed_submitted' });
        setShowResultModal(false);
        if (d.submit || sessionEndedRef.current) setScreen('submitted');
      } else {
        setWorkStatus((s) => s === 'pending_sync' ? 'editing' : s);
        if (result.skipped_stale) {
          setSavedStatus({ kind: 'stale' });
          if (d.submit) showToast(txLive('离线提交未覆盖服务器上的较新作品，请核对后重试',
            'A submissão offline não substituiu a versão mais recente no servidor.',
            'Offline submission did not overwrite a newer version on the server. Please check and retry.'), 'warn');
        } else {
          setSavedStatus({ kind: 'synced' });
        }
      }
      if (!result.skipped_stale) flushed++;
    }

    for (const r of runs) {
      const token = claimFor(r);
      if (!token) continue;
      try {
        const result = await apiRequest<{ recent_runs: RunRecord[] }>('/api/v1/student/runs', {
          method: 'POST', timeoutMs: 10000, body: { ...r, claim_token: token },
        });
        if (isCurrent(r, token)) {
          setRecentRuns(result.recent_runs);
          flushed++;
        }
      } catch (err) {
        if (!terminal(err)) throw err;
        if (isCurrent(r, token)) handleRejected(err);
      }
      await removePendingRun(r.run_id);
    }
    if (flushed) showToast(txLive(`已自动补传 ${flushed} 条记录`,
      `${flushed} registo(s) sincronizado(s).`, `Synced ${flushed} saved item(s).`), 'ok');
  }, [isPreview, bumpWorkClock, showToast]);

  const flushOfflineQueue = useCallback(() => {
    if (!flushingRef.current) {
      flushingRef.current = flushPending().catch((err) => {
        if (err instanceof ApiError && err.status === 403) {
          setSavedStatus({ kind: 'service_locked' });
          showToast(localizeApiErrorLive(err), 'warn');
        }
        // Transient failures leave the unsynced records in IndexedDB for the next retry.
      }).finally(async () => {
        await refreshPendingCount();
        flushingRef.current = null;
      });
    }
    return flushingRef.current;
  }, [flushPending, refreshPendingCount]);

  // Retry even if the WebSocket stayed open during a short HTTP outage.
  useEffect(() => {
    if (!ctx || isPreview || simOffline || (!pendingCount && workStatus !== 'pending_sync')) return;
    const retry = () => { void flushOfflineQueue(); };
    const id = window.setInterval(retry, 10000);
    window.addEventListener('online', retry);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('online', retry);
    };
  }, [ctx, isPreview, simOffline, pendingCount, workStatus, flushOfflineQueue]);

  // 每 30 秒兜底自动保存 + 编辑后 3 秒防抖自动保存（避免下课收作品或意外刷新丢失最后编辑）
  const latestProgRef = useRef(program);
  latestProgRef.current = program;
  const latestParamsRef = useRef(params);
  latestParamsRef.current = params;
  useEffect(() => {
    if (isPreview || !ctx || screen !== 'workspace' || workStatus === 'submitted' || sessionEnded) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void persistWork(latestProgRef.current, latestParamsRef.current, false);
      }
    }, 30000);
    return () => clearInterval(id);
  }, [isPreview, ctx, screen, workStatus, sessionEnded, persistWork]);

  useEffect(() => {
    if (isPreview || !ctx || screen !== 'workspace' || workStatus === 'submitted' || sessionEnded) return;
    const current = workSignature(program, params, ctx.level === 4 ? weights : undefined);
    if (current === lastSnapshotRef.current) {
      dirtyAtRef.current = null;
      return;
    }
    dirtyAtRef.current = new Date(Math.max(Date.now(), workClockRef.current + 1)).toISOString();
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

  // The last edit may still be inside the autosave debounce when the teacher ends class.
  // Retain its edit timestamp for the server's one-time offline catch-up, even after reconnect.
  const finishLesson = useCallback((receivedStatus?: unknown) => {
    const current = ctxRef.current;
    if (!current) return;
    if (sessionEndedRef.current) {
      void flushQueueRef.current();
      return;
    }
    const wasSubmitted = workStatusRef.current === 'submitted';
    const dirtyAt = dirtyAtRef.current;
    const currentProgram = editorRef.current?.getProgram() ?? latestProgRef.current;
    sessionEndedRef.current = true;
    lockFlagsRef.current = { classPaused: false, seatLocked: false, blackScreen: false, inputLocked: false };
    bootSyncSettledRef.current = true;
    confirmedUnlockRef.current = true;
    try { localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY); } catch { /* Storage may be disabled. */ }
    setIsPlaying(false);
    setIsPausedRun(false);
    setClassPaused(false);
    setFocusLocked(false);
    setSeatLocked(false);
    setBlackScreen(false);
    setBlackScreenMsg('');
    setInputLocked(false);
    setPowerNotice(null);
    setHelpActive(false);
    setSessionEnded(true);
    setShowResultModal(false);
    setShowSubmitConfirm(false);
    setShowClearConfirm(false);
    setScreen('submitted');
    setBootSyncVersion((v) => v + 1);
    if (!wasSubmitted && dirtyAt) {
      setWorkStatus('pending_sync');
      setSavedStatus({ kind: 'pending_draft' });
      void persistWorkRef.current(currentProgram, latestParamsRef.current, false, dirtyAt)
        .then(() => flushQueueRef.current());
    } else {
      if (wasSubmitted || (workStatusRef.current !== 'pending_sync' &&
          (receivedStatus === 'submitted' || (receivedStatus === undefined && lastSnapshotRef.current)))) {
        setWorkStatus('submitted');
        setSavedStatus({ kind: wasSubmitted ? 'submitted_server' : 'ended_auto_submit' });
      } else if (workStatusRef.current !== 'pending_sync') {
        setSavedStatus({ kind: 'ended' });
      }
      void flushQueueRef.current();
    }
  }, []);

  const applyReturn = useCallback((savedAt: unknown, note: unknown) => {
    if (sessionEndedRef.current) return;
    latestWorkWriteRef.current = null;
    bumpWorkClock(typeof savedAt === 'string' ? savedAt : null);
    setRevisionNote(typeof note === 'string' ? note : '');
    setWorkStatus('returned');
    setHelpActive(false);
    setSavedStatus({ kind: 'returned' });
    setShowResultModal(false);
    setShowSubmitConfirm(false);
    setScreen('workspace');
    showToast(txLive('老师退回了作品，可继续优化后再提交', 'O professor devolveu o trabalho. Podes melhorá-lo e voltar a submeter.', 'Teacher returned your work. Improve and resubmit.'), 'info');
  }, [bumpWorkClock, showToast]);

  // 开机自启 / Kiosk 单应用 / 看门狗防强杀拉起：检测到活跃课堂与已知座位时自动入课并恢复教师锁定态
  useEffect(() => {
    if (isPreview || screen !== 'start' || !identify?.active_session) return;
    const desktop = getDesktopBridge();
    const shouldAutoJoin = Boolean(
      desktop?.launchedAtLogin || desktop?.watchdogRelaunched || desktop?.configuredSeatNo,
    );
    if (!shouldAutoJoin) return;
    const sid = identify.active_session.session_id;
    if (autoJoinedSessionRef.current === sid) return;
    let lastSeat: number | null = null;
    let savedDesktopClaimToken: string | undefined;
    if (desktop?.watchdogRelaunched || desktop) {
      try {
        const rawClaim = localStorage.getItem(DESKTOP_LAST_CLAIM_KEY);
        if (rawClaim) {
          const parsed = JSON.parse(rawClaim) as {
            session_id?: string;
            seat_no?: number;
            claim_token?: string;
          };
          if (parsed.session_id === sid && typeof parsed.seat_no === 'number' && parsed.seat_no >= 1) {
            lastSeat = parsed.seat_no;
            if (parsed.claim_token) savedDesktopClaimToken = parsed.claim_token;
          }
        }
      } catch {
        // ignore storage errors
      }
      if (!lastSeat && desktop?.watchdogRelaunched) {
        try {
          const raw = Number(localStorage.getItem('yq_last_joined_seat_no') ?? '');
          if (Number.isInteger(raw) && raw >= 1) lastSeat = raw;
        } catch {
          // ignore storage errors
        }
      }
    }
    const targetSeat = identify.seat_no ?? desktop?.configuredSeatNo ?? lastSeat;
    if (!targetSeat || targetSeat < 1 || targetSeat > seatCapacity) return;
    autoJoinedSessionRef.current = sid;
    void joinSeatRef.current({
      seatNo: targetSeat,
      forceReclaim: true,
      claimTokenOverride: lastSeat === targetSeat ? savedDesktopClaimToken : undefined,
    });
  }, [isPreview, screen, identify, seatCapacity]);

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
      claimToken: ctx.claim_token,
      clientVersion: APP_VERSION,
      onStatusChange: setWsConnected,
      onMessage: (msg) => {
        const curCtx = ctxRef.current;
        if (!curCtx || curCtx.session_id !== ctx.session_id || curCtx.claim_token !== ctx.claim_token) return;
        const ev = String(msg.event ?? '');
        if (ev !== 'session_started' && msg.session_id && msg.session_id !== curCtx.session_id) return;
        if (ev === 'session_state_sync') {
          const payload =
            msg.payload && typeof msg.payload === 'object'
              ? (msg.payload as Record<string, unknown>)
              : msg;
          if (payload.session_id && String(payload.session_id) !== curCtx.session_id) {
            return;
          }
          const wasUnsettled = !bootSyncSettledRef.current;
          bootSyncSettledRef.current = true;
          if (payload.status === 'ended') {
            finishLesson(payload.work_status);
            return;
          }
          if (sessionEndedRef.current) return;
          if (payload.active_unit_id === curCtx.task.unit_id) {
            bumpWorkClock(typeof payload.work_saved_at === 'string' ? payload.work_saved_at : null);
            if (payload.work_status === 'returned' && workStatusRef.current === 'submitted') {
              applyReturn(payload.work_saved_at, payload.revision_note);
            } else if ((payload.work_status === 'editing' && workStatusRef.current === 'submitted') ||
                       (payload.work_status === 'submitted' && workStatusRef.current !== 'submitted' &&
                        workStatusRef.current !== 'pending_sync')) {
              // A teacher reset or a hand-in from another tab was missed while disconnected.
              void joinSeatRef.current({ seatNo: curCtx.seat_no, claimTokenOverride: curCtx.claim_token, forceReclaim: false });
            }
          }
          void flushQueueRef.current();
          const nextPaused = typeof payload.paused === 'boolean' ? payload.paused : lockFlagsRef.current.classPaused;
          const nextFocusLocked =
            typeof payload.focus_locked === 'boolean' ? payload.focus_locked : focusLockedRef.current;
          const nextSeatLocked =
            typeof payload.seat_locked === 'boolean' ? payload.seat_locked : lockFlagsRef.current.seatLocked;
          const nextBlackScreen =
            typeof payload.black_screen === 'boolean' ? payload.black_screen : lockFlagsRef.current.blackScreen;
          const nextInputLocked =
            typeof payload.input_locked === 'boolean' ? payload.input_locked : lockFlagsRef.current.inputLocked;
          lockFlagsRef.current = {
            classPaused: nextPaused,
            seatLocked: nextSeatLocked,
            blackScreen: nextBlackScreen,
            inputLocked: nextInputLocked,
          };
          setClassPaused(nextPaused);
          setFocusLocked(nextFocusLocked);
          setSeatLocked(nextSeatLocked);
          setBlackScreen(nextBlackScreen);
          setBlackScreenMsg(nextBlackScreen ? String(payload.black_screen_message ?? '') : '');
          setInputLocked(nextInputLocked);
          if (typeof payload.help_active === 'boolean') {
            setHelpActive(payload.help_active);
          }
          setIsPausedRun(nextPaused || nextSeatLocked || nextBlackScreen || nextInputLocked);
          if (
            !nextFocusLocked &&
            !nextSeatLocked &&
            (wasUnsettled || wasClassroomLockedRef.current || antiEscapeActiveRef.current)
          ) {
            confirmedUnlockRef.current = true;
            setBootSyncVersion((v) => v + 1);
          }
          const syncUnitIndex =
            typeof payload.active_unit_index === 'number'
              ? payload.active_unit_index
              : typeof payload.unit_index === 'number'
                ? payload.unit_index
                : undefined;
          if (typeof syncUnitIndex === 'number' && syncUnitIndex !== curCtx.unit_index) {
            const saveBeforeSwitch =
              workStatusRef.current === 'submitted'
                ? Promise.resolve()
                : persistWorkRef.current(latestProgRef.current, latestParamsRef.current, false);
            void saveBeforeSwitch.finally(() => {
              if (ctxRef.current?.session_id !== curCtx.session_id || sessionEndedRef.current) return;
              void joinSeatRef.current({ seatNo: curCtx.seat_no, forceReclaim: false, claimTokenOverride: curCtx.claim_token });
            });
          }
        } else if (ev === 'pause_all') {
          const p = Boolean(msg.paused);
          lockFlagsRef.current.classPaused = p;
          setClassPaused(p);
          const anyLocked =
            lockFlagsRef.current.classPaused ||
            lockFlagsRef.current.seatLocked ||
            lockFlagsRef.current.blackScreen ||
            lockFlagsRef.current.inputLocked;
          setIsPausedRun(anyLocked);
        } else if (ev === 'focus_lock') {
          const locked = Boolean(msg.locked);
          bootSyncSettledRef.current = true;
          if (!locked && !lockFlagsRef.current.seatLocked && (antiEscapeActiveRef.current || wasClassroomLockedRef.current)) {
            confirmedUnlockRef.current = true;
            setBootSyncVersion((v) => v + 1);
          }
          setFocusLocked(locked);
          showToast(
            locked
              ? txLive('老师已开启课堂专注模式（防切出）', 'O professor ativou o modo de foco da aula', 'Teacher enabled classroom focus mode')
              : txLive('老师已解除课堂防脱离锁定', 'O professor desativou o bloqueio de foco', 'Teacher unlocked classroom focus mode'),
            locked ? 'info' : 'ok',
          );
        } else if (ev === 'seat_lock' && Number(msg.seat_no) === curCtx.seat_no) {
          const locked = Boolean(msg.locked);
          bootSyncSettledRef.current = true;
          lockFlagsRef.current.seatLocked = locked;
          if (!locked && !focusLockedRef.current && (antiEscapeActiveRef.current || wasClassroomLockedRef.current)) {
            confirmedUnlockRef.current = true;
            setBootSyncVersion((v) => v + 1);
          }
          setSeatLocked(locked);
          const anyLocked =
            lockFlagsRef.current.classPaused ||
            lockFlagsRef.current.seatLocked ||
            lockFlagsRef.current.blackScreen ||
            lockFlagsRef.current.inputLocked;
          setIsPausedRun(anyLocked);
          showToast(
            locked
              ? txLive('老师已锁定你的座位，请抬头看老师', 'O professor bloqueou o teu lugar. Olha para o professor.', 'Teacher locked your seat. Look up at the teacher.')
              : txLive('老师已解锁你的座位，可以继续操作', 'O teu lugar foi desbloqueado. Podes continuar.', 'Your seat is unlocked. You may continue.'),
            locked ? 'warn' : 'ok',
          );
        } else if (ev === 'black_screen' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          const enabled = Boolean(msg.enabled);
          lockFlagsRef.current.blackScreen = enabled;
          setBlackScreen(enabled);
          setBlackScreenMsg(enabled ? String(msg.message ?? '') : '');
          const anyLocked =
            lockFlagsRef.current.classPaused ||
            lockFlagsRef.current.seatLocked ||
            lockFlagsRef.current.blackScreen ||
            lockFlagsRef.current.inputLocked;
          setIsPausedRun(anyLocked);
          showToast(
            enabled
              ? txLive('老师已开启课堂肃静黑屏', 'O professor ativou o ecrã de atenção', 'Teacher turned on attention black screen', '老師已開啟課堂肅靜黑屏')
              : txLive('老师已解除课堂黑屏', 'O professor desativou o ecrã preto', 'Teacher cleared the black screen', '老師已解除課堂黑屏'),
            enabled ? 'warn' : 'ok',
          );
        } else if (ev === 'input_lock' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          const locked = Boolean(msg.locked);
          lockFlagsRef.current.inputLocked = locked;
          setInputLocked(locked);
          const anyLocked =
            lockFlagsRef.current.classPaused ||
            lockFlagsRef.current.seatLocked ||
            lockFlagsRef.current.blackScreen ||
            lockFlagsRef.current.inputLocked;
          setIsPausedRun(anyLocked);
          showToast(
            locked
              ? txLive('老师已锁定键鼠操作，请专心听讲', 'Teclado e rato bloqueados pelo professor. Presta atenção.', 'Keyboard & mouse locked by teacher. Please pay attention.', '老師已鎖定鍵鼠操作，請專心聽講')
              : txLive('老师已解锁键鼠操作', 'Teclado e rato desbloqueados pelo professor', 'Keyboard & mouse unlocked by teacher', '老師已解鎖鍵鼠操作'),
            locked ? 'warn' : 'ok',
          );
        } else if (ev === 'power_action' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          const mode = String(msg.mode ?? '') as 'reboot' | 'shutdown' | 'cancel';
          const delayS = Number(msg.delay_s ?? 10);
          void getDesktopBridge()?.executePowerAction?.(mode, delayS).catch(() => {});
          if (mode === 'cancel') {
            setPowerNotice(null);
            showToast(
              txLive(
                '老师已取消终端定时重启/关机指令',
                'O professor cancelou o reinício/encerramento agendado',
                'Teacher canceled scheduled restart/shutdown',
                '老師已取消終端定時重啟/關機指令',
              ),
              'ok',
            );
          } else if (mode === 'reboot' || mode === 'shutdown') {
            setPowerNotice({ mode, delayS });
            showToast(
              mode === 'reboot'
                ? txLive(
                    `收到教师端系统指令：终端将在 ${delayS} 秒后重启`,
                    `Comando docente: o PC reinicia em ${delayS} s`,
                    `Teacher command: PC will restart in ${delayS}s`,
                    `收到教師端系統指令：終端將在 ${delayS} 秒後重新啟動`,
                  )
                : txLive(
                    `收到教师端系统指令：终端将在 ${delayS} 秒后关机`,
                    `Comando docente: o PC desliga em ${delayS} s`,
                    `Teacher command: PC will shut down in ${delayS}s`,
                  ),
              'warn',
            );
          }
        } else if (ev === 'force_recall' && (!msg.seat_no || Number(msg.seat_no) === curCtx.seat_no)) {
          void getDesktopBridge()?.recallWindow?.();
          setShowResultModal(false);
          setShowClearConfirm(false);
          setShowSubmitConfirm(false);
          setScreen((prev) => (prev === 'task_card' || prev === 'replay' ? 'workspace' : prev));
          showToast(
            txLive('老师已将你唤回当前课堂任务！', 'O professor chamou-te de volta à tarefa atual!', 'Teacher recalled you to the current task!'),
            'warn',
          );
          speakAuto(
            txLive('老师正在呼唤你回到当前任务', 'O professor está a chamar-te de volta à tarefa', 'Your teacher is calling you back to the task'),
          );
        } else if (ev === 'reset_all') {
          setIsPlaying(false);
          setIsPausedRun(false);
          setPlayTime(0);
          setSimResult(null);
          setShowResultModal(false);
          showToast(tErrLive('E207'), 'info');
        } else if (ev === 'clear_all') {
          bumpWorkClock(typeof msg.ts === 'string' ? msg.ts : null);
          latestWorkWriteRef.current = null;
          dirtyAtRef.current = null;
          setIsPlaying(false);
          setIsPausedRun(false);
          setPlayTime(0);
          setSimResult(null);
          setShowResultModal(false);
          setProgram(curCtx.initial_program);
          setWorkStatus('editing');
          setSavedStatus({ kind: 'teacher_reset' });
          setRevisionNote('');
          setScreen((prev) => (prev === 'submitted' || prev === 'replay' ? 'workspace' : prev));
          editorRef.current?.loadProgram(curCtx.initial_program);
          showToast(
            txLive(
              '老师清空了编辑区（已自动备份快照）',
              'O professor limpou o editor (cópia de segurança guardada)',
              'Teacher cleared the workspace (backup saved)',
            ),
            'info',
          );
        } else if (ev === 'dispatch_unit') {
          const saveBeforeSwitch =
            workStatusRef.current === 'submitted'
              ? Promise.resolve()
              : persistWorkRef.current(latestProgRef.current, latestParamsRef.current, false);
          void saveBeforeSwitch.finally(() => {
            if (ctxRef.current?.session_id !== curCtx.session_id || sessionEndedRef.current) return;
            void joinSeatRef.current({ seatNo: curCtx.seat_no, forceReclaim: false, claimTokenOverride: curCtx.claim_token });
            showToast(txLive('老师下发了新任务！', 'O professor enviou uma nova tarefa!', 'New task dispatched by teacher!'), 'ok');
          });
        } else if (ev === 'session_started') {
          if (sessionEndedRef.current || (msg.session_id && String(msg.session_id) !== curCtx.session_id)) {
            lockFlagsRef.current = { classPaused: false, seatLocked: false, blackScreen: false, inputLocked: false };
            bootSyncSettledRef.current = true;
            confirmedUnlockRef.current = true;
            try {
              localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY);
            } catch {
              // ignore storage errors
            }
            ++joinRequestRef.current;
            setSessionEnded(false);
            setClassPaused(false);
            setFocusLocked(false);
            setSeatLocked(false);
            setBlackScreen(false);
            setBlackScreenMsg('');
            setInputLocked(false);
            setPowerNotice(null);
            setHelpActive(false);
            latestWorkWriteRef.current = null;
            dirtyAtRef.current = null;
            lastClassCodeRef.current = '';
            setDemoQuickLogin(null);
            setIdentify(null);
            setClassCodeInput('');
            setCtx(null);
            setScreen('start');
            setBootSyncVersion((v) => v + 1);
            showToast(
              txLive('老师已开启新课堂，请进入新任务', 'O professor iniciou uma nova aula. Entra na nova tarefa.', 'Teacher started a new class. Join the new task.'),
              'ok',
            );
          }
        } else if (ev === 'session_ended') {
          finishLesson();
        } else if (ev === 'work_returned' && Number(msg.seat_no) === curCtx.seat_no && msg.unit_id === curCtx.task.unit_id) {
          applyReturn(msg.ts, msg.revision_note);
        } else if (ev === 'help_resolved' && Number(msg.seat_no) === curCtx.seat_no) {
          setHelpActive(false);
          showToast(
            txLive('老师已处理你的求助', 'O professor atendeu o teu pedido de ajuda', 'Teacher resolved your help request'),
            'ok',
          );
        } else if (ev === 'seating_updated') {
          if (ctxRef.current?.session_id === curCtx.session_id && !sessionEndedRef.current) {
            void joinSeatRef.current({ seatNo: curCtx.seat_no, forceReclaim: false, claimTokenOverride: curCtx.claim_token });
          }
        }
      },
    });
    wsRef.current = conn;
    return () => {
      conn.close();
      if (wsRef.current === conn) wsRef.current = null;
    };
  }, [isPreview, ctx?.session_id, ctx?.seat_no, ctx?.claim_token, simOffline, showToast, finishLesson, applyReturn, bumpWorkClock]);

  // 课堂防脱离与 Windows 系统级管控联动（Kiosk + WH_KEYBOARD_LL + 黑屏 + 锁键鼠 + 防强杀守护）
  const antiEscapeActive = !isPreview && Boolean(ctx) && (focusLocked || seatLocked || blackScreen || inputLocked);
  const antiEscapeActiveRef = useRef(antiEscapeActive);
  antiEscapeActiveRef.current = antiEscapeActive;
  const classroomLockDesired = !isPreview && Boolean(ctx) && (focusLocked || seatLocked);

  const handleEmergencyUnlock = useCallback(() => {
    bootSyncSettledRef.current = true;
    confirmedUnlockRef.current = true;
    wasClassroomLockedRef.current = false;
    lockFlagsRef.current = { ...lockFlagsRef.current, seatLocked: false, blackScreen: false, inputLocked: false };
    setFocusLocked(false);
    setSeatLocked(false);
    setBlackScreen(false);
    setBlackScreenMsg('');
    setInputLocked(false);
    const anyLocked =
      lockFlagsRef.current.classPaused ||
      lockFlagsRef.current.seatLocked ||
      lockFlagsRef.current.blackScreen ||
      lockFlagsRef.current.inputLocked;
    if (!anyLocked) setIsPausedRun(false);
    if (!isPreview) {
      const desktop = getDesktopBridge();
      void desktop?.setClassroomLock?.(false, true).catch(() => {});
      void desktop?.setBlackScreen?.(false).catch(() => {});
      void desktop?.setInputLock?.(false).catch(() => {});
    }
    setBootSyncVersion((v) => v + 1);
    showToast(
      txLive(
        '已通过教师现场应急组合键解除全部系统级锁定',
        'Bloqueio do sistema desativado pela combinação de emergência',
        'All system locks released via emergency shortcut',
      ),
      'info',
    );
  }, [isPreview, showToast]);
  const handleEmergencyUnlockRef = useRef(handleEmergencyUnlock);
  handleEmergencyUnlockRef.current = handleEmergencyUnlock;

  useEffect(() => {
    onClassroomLockChange?.(antiEscapeActive);
    if (!isPreview) {
      const desktop = getDesktopBridge();
      if (desktop?.setClassroomLock) {
        if (classroomLockDesired) {
          wasClassroomLockedRef.current = true;
          confirmedUnlockRef.current = false;
          void desktop.setClassroomLock(true).catch(() => {});
        } else if (bootSyncSettledRef.current) {
          const confirmed = confirmedUnlockRef.current || wasClassroomLockedRef.current;
          confirmedUnlockRef.current = false;
          wasClassroomLockedRef.current = false;
          void desktop.setClassroomLock(false, confirmed ? true : undefined).catch(() => {});
        }
      }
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
  }, [isPreview, antiEscapeActive, classroomLockDesired, bootSyncVersion, onClassroomLockChange]);

  useEffect(() => {
    if (isPreview) return;
    const desktop = getDesktopBridge();
    if (desktop?.setBlackScreen) {
      const desired = Boolean(ctx) && blackScreen;
      if (!desired && !bootSyncSettledRef.current) return;
      void desktop.setBlackScreen(desired, blackScreenMsg).catch(() => {});
    }
  }, [isPreview, ctx, blackScreen, blackScreenMsg, bootSyncVersion]);

  useEffect(() => {
    if (isPreview) return;
    const desktop = getDesktopBridge();
    if (desktop?.setInputLock) {
      const desired = Boolean(ctx) && inputLocked;
      if (!desired && !bootSyncSettledRef.current) return;
      void desktop.setInputLock(desired).catch(() => {});
    }
  }, [isPreview, ctx, inputLocked, bootSyncVersion]);

  // 退出学生端组件时务必释放 Kiosk 锁屏、黑屏、锁键鼠与底层钩子（尊重看门狗启动保护直至服务端同步收敛）
  useEffect(() => {
    const desktop = getDesktopBridge();
    const unsubLock = desktop?.onClassroomLockChanged?.((locked) => {
      if (!locked) {
        lockFlagsRef.current.seatLocked = false;
        setFocusLocked(false);
        setSeatLocked(false);
        const anyLocked =
          lockFlagsRef.current.classPaused ||
          lockFlagsRef.current.seatLocked ||
          lockFlagsRef.current.blackScreen ||
          lockFlagsRef.current.inputLocked;
        if (!anyLocked) setIsPausedRun(false);
      }
    });
    const unsubGuard = desktop?.onSystemGuardEvent?.((ev) => {
      if (ev && ev.event === 'emergency_unlock') {
        handleEmergencyUnlockRef.current();
      }
    });
    return () => {
      unsubLock?.();
      unsubGuard?.();
      onClassroomLockChange?.(false);
      if (!isPreview && bootSyncSettledRef.current) {
        void desktop?.setClassroomLock?.(false, wasClassroomLockedRef.current ? true : undefined).catch(() => {});
        void desktop?.setBlackScreen?.(false).catch(() => {});
        void desktop?.setInputLock?.(false).catch(() => {});
      }
    };
  }, [isPreview, onClassroomLockChange]);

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
    const unsubDesktopFocus = getDesktopBridge()?.onWindowFocusChange?.((focused) => reportFocus(focused));
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      unsubDesktopFocus?.();
    };
  }, [isPreview, ctx, wsConnected]);

  // 切换模拟断网测试（方便验收 E301 与 ST-12 离线补传）
  const toggleSimulatedOffline = () => {
    const next = !simOffline;
    setSimulatedOffline(next);
    setSimOfflineState(next);
    if (next) {
      setWsConnected(false);
      showToast(tErrLive('E301'), 'warn');
    } else {
      void flushOfflineQueue();
    }
  };

  // 举手求助（ST-11 / IF-08，支持座位冲突限流举手与未入座求助并在失败时回滚乐观状态）
  const toggleHelp = async (opts?: { conflictAlert?: boolean }) => {
    const prev = helpActive;
    const explicitConflict = Boolean(opts?.conflictAlert);
    const next = explicitConflict ? true : !helpActive;
    const isConflictAlert = explicitConflict || (!ctx && next === true);
    setHelpActive(next);
    if (isPreview) {
      showToast(
        next
          ? txLive('（预览）已亮起求助灯', '(Pré-visualização) Pedido de ajuda ativado', '(Preview) Help beacon turned on')
          : txLive('（预览）已取消求助', '(Pré-visualização) Pedido de ajuda cancelado', '(Preview) Help beacon cleared'),
        'info',
      );
      return;
    }
    const sid = ctx?.session_id ?? identify?.active_session?.session_id ?? identify?.active_session_id ?? undefined;
    const sno = ctx?.seat_no ?? identify?.seat_no ?? (screen === 'code_entry' ? pickedSeat : undefined);
    if (!sid || !sno) {
      setHelpActive(prev);
      showToast(
        txLive('请先确认课堂和座位，再举手求助', 'Confirma a aula e o lugar antes de pedir ajuda.', 'Confirm your class and seat before requesting help.'),
        'warn',
      );
      return;
    }
    try {
      const claimToken = ctx?.claim_token ?? (sno ? sessionStorage.getItem(`yq_claim_${sno}`) ?? undefined : undefined);
      if (!ctx && !claimToken && !next) {
        showToast(txLive('已取消举手', 'Pedido de ajuda cancelado', 'Hand lowered'), 'info');
        return;
      }
      const preJoinClassCode = !ctx
        ? classCodeInput.trim() || demoQuickLogin?.student_class_code?.trim() || lastClassCodeRef.current || undefined
        : undefined;
      const browserDevToken = getBrowserDeviceToken() ?? undefined;
      await apiRequest('/api/v1/student/help', {
        method: 'POST',
        body: {
          session_id: sid,
          seat_no: sno,
          active: next,
          unit_id: ctx?.task.unit_id,
          claim_token: claimToken,
          ...(browserDevToken ? { device_token: browserDevToken } : {}),
          ...(isConflictAlert ? { conflict_alert: true } : {}),
          ...(preJoinClassCode ? { class_code: preJoinClassCode } : {}),
        },
      });
      showToast(
        next
          ? txLive('已告诉老师，请稍等', 'Professor avisado! Aguarda um momento.', 'Teacher notified — please wait.')
          : txLive('已取消举手', 'Pedido de ajuda cancelado', 'Hand lowered'),
        next ? 'ok' : 'info',
      );
    } catch {
      setHelpActive(prev);
      showToast(
        txLive(
          '暂时没连上老师电脑，请直接举手',
          'Sem ligação ao PC do professor. Levanta a mão diretamente.',
          "Can't reach teacher's PC — raise your hand directly.",
        ),
        'warn',
      );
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

  const runningComputeRef = useRef(false);

  // 运行确定性仿真（ST-07 / RT-02 / RT-03 / RT-10）
  const handleRun = async () => {
    if (!ctx) return;
    if (classPaused || seatLocked || blackScreen || inputLocked || powerNotice) return;
    if (isPlaying && isPausedRun) {
      stepStopTimeRef.current = null;
      setStepStatusText(null);
      setIsPausedRun(false);
      return;
    }
    if (runningComputeRef.current) return;
    runningComputeRef.current = true;
    const readOnly = workStatus === 'submitted' || sessionEnded;
    const startedAt = new Date().toISOString();

    let result: SimExecutionResult;
    let currentProg: Program;
    try {
      currentProg = editorRef.current?.getProgram() ?? program;
      setProgram(currentProg);
      // 运行前自动保存作品（ST-07 / ST-12）
      if (!readOnly) {
        void persistWork(currentProg, params, false);
      }

      // Break up click handler before synchronous 50Hz simulation to keep INP responsive
      await yieldToMain();
      if (ctxRef.current !== ctx || (!readOnly && sessionEndedRef.current)) return;

      const backend = new LightweightKinematicBackend();
      backend.loadScene(ctx.scene, ctx.task.scene.anchors);
      result = backend.executeProgram(ctx.task, currentProg, params, {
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
      if (!readOnly && !isPreview) wsRef.current?.send({ type: 'running_state', running: true });

      // 从机器人前置相机捕获真实 3D 拍照缩略图（RT-08），每张截图前让出主线程避免 WebGL 回读卡顿
      const snaps: Array<{ label: string; t: number; url: string | null }> = [];
      for (const p of result.photoCaptures) {
        await yieldToMain();
        if (!ctxRef.current || ctxRef.current.task.unit_id !== ctx.task.unit_id) break;
        snaps.push({
          label: p.label,
          t: p.t,
          url: viewportRef.current?.capturePhotoAtPose(p.cameraPose.pos, p.cameraPose.lookAt) ?? null,
        });
      }
      setCapturedPhotos(snaps);
    } finally {
      runningComputeRef.current = false;
    }

    if (readOnly || ctxRef.current !== ctx) return;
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
      started_at: startedAt,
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
        body: { ...newRec, claim_token: ctx.claim_token },
      });
      if (ctxRef.current?.session_id === newRec.session_id && ctxRef.current?.task.unit_id === newRec.unit_id) {
        setRecentRuns(resp.recent_runs);
      }
    } catch (err) {
      if (ctxRef.current?.session_id === newRec.session_id && ctxRef.current?.task.unit_id === newRec.unit_id) {
        setRecentRuns((prev) => [...prev, newRec]);
      }
      if (err instanceof ApiError && err.status === 403 && err.code === 'E102') {
        try {
          localStorage.removeItem(DESKTOP_LAST_CLAIM_KEY);
        } catch {
          // ignore storage errors
        }
        setSavedStatus({ kind: 'seat_reclaimed' });
        showToast(
          txLive(
            '当前座位已被接管或凭据已失效，请重新入座后再继续保存',
            'Este lugar foi assumido ou a sessão expirou. Volta a entrar no lugar para guardar.',
            'This seat was reclaimed or your session expired. Please rejoin your seat to continue saving.',
            '目前座位已被接管或憑證已失效，請重新入座後再繼續儲存',
          ),
          'warn',
        );
        return;
      }
      if (err instanceof ApiError && (err.status === 404 || err.status === 409 || err.status === 400)) {
        if (err.status === 404) {
          setSavedStatus({ kind: 'ended' });
        } else if (err.status === 409) {
          setSavedStatus({ kind: 'submitted_locked' });
        }
        showToast(localizeApiErrorLive(err), 'warn');
        return;
      }
      if (err instanceof ApiError && err.status === 403) {
        setSavedStatus({ kind: 'service_locked' });
        showToast(localizeApiErrorLive(err), 'warn');
      }
      await enqueuePendingRun({
        ...newRec,
        speed_multiplier: speedMult,
      }).catch(() => {});
      await refreshPendingCount();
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
    showToast(
      txLive(`正在重放（用时 ${rec.duration_s} 秒）`, `A reproduzir (${rec.duration_s}s)`, `Replaying (${rec.duration_s}s)`),
      'info',
    );
  };

  // 仿真时间步回放驱动（1x / 2x / 4x 仅影响播放速率，判定 100% 不变 RT-10）
  // 副作用移出 setPlayTime 纯更新函数，避免 StrictMode 重复播放音效/语音与 WS 上报；
  // 3D 视口直接读取 60fps playTimeRef，React 状态降频至 ~12Hz 同步高亮积木与事件气泡，减少约 80% 整树重渲染
  useEffect(() => {
    if (!isPlaying || isPausedRun || classroomLocked || !simResult) return;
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
        const msg = formatErrorMessage(simResult.errorCode, 'student', undefined, getSavedLocale());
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
  }, [isPlaying, isPausedRun, classroomLocked, simResult, speedMult]);

  // 同步当前高亮积木与实时识别气泡（ST-06 / RT-08，二分检索 + 零分配倒序扫描）
  const activeBlockId = useMemo(() => {
    if (!simResult || !isPlaying || simResult.frames.length === 0) return null;
    const frames = simResult.frames;
    let lo = 0;
    let hi = frames.length - 1;
    let upper = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (frames[mid].t <= playTime) {
        upper = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    for (let i = upper; i >= 0; i--) {
      if (frames[i].blockId) return frames[i].blockId ?? null;
    }
    return null;
  }, [simResult, isPlaying, playTime]);

  useEffect(() => {
    if (!simResult || !isPlaying) {
      setActiveOverlayLabel(null);
      return;
    }
    let recentEv: (typeof simResult.events)[number] | undefined;
    const events = simResult.events;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (
        e.t <= playTime &&
        playTime - e.t < 2.2 &&
        (e.type === 'photo' ||
          e.type === 'recognize' ||
          e.type === 'read_meter' ||
          e.type === 'load_cargo' ||
          e.type === 'unload_cargo' ||
          e.type === 'obstacle_wait' ||
          e.type === 'pick' ||
          e.type === 'place')
      ) {
        recentEv = e;
        break;
      }
    }
    if (!recentEv) {
      setActiveOverlayLabel(null);
    } else if (recentEv.type === 'photo') {
      const lbl = recentEv.label ? tAnchor(recentEv.label) : '';
      setActiveOverlayLabel(
        tx(`📷 已在${lbl}拍照`, `📷 Foto tirada${lbl ? ` em ${lbl}` : ''}`, `📷 Photo taken${lbl ? ` at ${lbl}` : ''}`),
      );
    } else if (recentEv.type === 'load_cargo') {
      const lbl = tAnchor(recentEv.label ?? '装货点');
      setActiveOverlayLabel(tx(`📦 已在${lbl}装货`, `📦 Carga carregada em ${lbl}`, `📦 Loaded cargo at ${lbl}`));
    } else if (recentEv.type === 'unload_cargo') {
      const lbl = tAnchor(recentEv.label ?? '卸货点');
      setActiveOverlayLabel(tx(`✅ 已在${lbl}卸货`, `✅ Carga descarregada em ${lbl}`, `✅ Unloaded cargo at ${lbl}`));
    } else if (recentEv.type === 'pick') {
      const lbl = recentEv.label ? tAnchor(recentEv.label) : tx('物体', 'objeto', 'object');
      setActiveOverlayLabel(tx(`🤖 已抓起${lbl}`, `🤖 Agarrado: ${lbl}`, `🤖 Picked up ${lbl}`));
    } else if (recentEv.type === 'place') {
      const lbl = recentEv.label ? tAnchor(recentEv.label) : tx('目标区', 'zona alvo', 'target zone');
      setActiveOverlayLabel(tx(`✅ 已放到${lbl}`, `✅ Pousado em ${lbl}`, `✅ Placed at ${lbl}`));
    } else {
      setActiveOverlayLabel(tDyn(recentEv.detail ?? recentEv.label ?? null) || null);
    }
  }, [simResult, isPlaying, playTime, locale, tx, tAnchor, tDyn]);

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
      customWeights: selectedReplayRun.weights,
      seed: selectedReplayRun.seed,
    });
  }, [screen, ctx, selectedReplayRun]);

  const maxReplayDuration = useMemo(() => {
    const tA = ctx?.trained_replay?.duration_s ?? 0;
    const tB = studentReplaySim?.durationS ?? 0;
    return Math.max(1, tA, tB);
  }, [ctx?.trained_replay, studentReplaySim]);

  useEffect(() => {
    if (screen !== 'replay' || !replayPlaying || classroomLocked) return;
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
  }, [screen, replayPlaying, maxReplayDuration, classroomLocked]);

  const pythonLines = useMemo(() => programToPythonLines(program, params), [program, params]);
  const highlightedBlockId = activeBlockId ?? selectedBlockId;

  useEffect(() => {
    if (!showPython || !highlightedBlockId || !pyScrollRef.current) return;
    const el = pyScrollRef.current.querySelector(`[data-block-id="${highlightedBlockId}"]`) as HTMLElement | null;
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [showPython, highlightedBlockId]);

  const computeStepSegments = (res: SimExecutionResult) => {
    const segs: Array<{ blockId: string; startT: number; endT: number; blockType: string | null }> = [];
    for (const f of res.frames) {
      if (!f.blockId) continue;
      const last = segs[segs.length - 1];
      if (last && last.blockId === f.blockId) {
        last.endT = f.t;
      } else {
        const bType = findBlockTypeById(program.blocks, f.blockId);
        segs.push({ blockId: f.blockId, startT: f.t, endT: f.t, blockType: bType });
      }
    }
    return segs;
  };

  const handleStep = () => {
    if (!ctx || classroomLocked || powerNotice) return;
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
      setStepState({ index: nextIdx + 1, total: segs.length, blockType: seg.blockType });
      setSelectedBlockId(seg.blockId);
      setIsPlaying(true);
      setIsPausedRun(false);
    } else {
      stepStopTimeRef.current = null;
      setStepState(null);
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
      className: isPreview ? tx('教师预览', 'Pré-visualização', 'Teacher Preview') : ctx.class_name,
      seatNo: ctx.seat_no,
      studentNames: isPreview ? [tx('教师预览', 'Pré-visualização', 'Teacher Preview')] : ctx.display_names,
      unitId: ctx.task.unit_id,
      unitTitle: tUnit(ctx.task.unit_id, ctx.task.title),
      sceneName: tScene(ctx.task.scene.scene_id, ctx.scene.name),
      robotName: tRobot(ctx.task.robot.model_id).name,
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
    const recentEv = simResult.events.findLast((e) => e.t <= playTime && playTime - e.t < 1.5);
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

  const isInputBlocked = Boolean(classPaused || seatLocked || blackScreen || inputLocked || powerNotice);
  const handleRunRef = useRef(handleRun);
  handleRunRef.current = handleRun;
  const inputBlockedRef = useRef(isInputBlocked);
  inputBlockedRef.current = isInputBlocked;

  // 快捷键盘操作：导学卡支持左右键翻页，实训页支持 Ctrl/Cmd+Enter 运行、空格暂停/继续，应急解锁 Ctrl+Shift+Alt+U
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        !isPreview &&
        ev.ctrlKey &&
        ev.shiftKey &&
        ev.altKey &&
        (ev.key === 'u' || ev.key === 'U' || ev.code === 'KeyU')
      ) {
        if (antiEscapeActiveRef.current || !bootSyncSettledRef.current) {
          ev.preventDefault();
          handleEmergencyUnlockRef.current();
        }
        return;
      }

      if (inputBlockedRef.current) return;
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
        const hasOpenModal =
          showResultModal ||
          showClearConfirm ||
          showSubmitConfirm ||
          showLessonDrawer ||
          showExitConfirm ||
          Boolean(lightboxPhoto) ||
          Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'));
        if (hasOpenModal) return;

        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
          ev.preventDefault();
          if (!isPlaying || isPausedRun) void handleRunRef.current();
          return;
        }
        if (ev.key === ' ') {
          const activeEl = (document.activeElement as HTMLElement | null) ?? target;
          const activeTag = activeEl?.tagName?.toUpperCase() ?? '';
          if (
            activeTag === 'BUTTON' ||
            activeTag === 'A' ||
            activeTag === 'INPUT' ||
            activeTag === 'TEXTAREA' ||
            activeTag === 'SELECT' ||
            Boolean(activeEl?.closest('button, a, [role="button"]'))
          ) {
            return;
          }
          ev.preventDefault();
          if (isPlaying && !isPausedRun) setIsPausedRun(true);
          else void handleRunRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isPreview,
    screen,
    ctx?.task.meta.lesson,
    isPlaying,
    isPausedRun,
    showResultModal,
    showClearConfirm,
    showSubmitConfirm,
    showLessonDrawer,
    showExitConfirm,
    lightboxPhoto,
  ]);


  const renderWithToast = (content: React.ReactNode) => (
    <>
      {content}
      {toast && (
        <ToastBanner
          text={toast.text}
          tone={toast.tone}
          position="bottom-center"
          large
          onClose={() => setToast(null)}
        />
      )}
    </>
  );

  if (screen === 'start') {
    return renderWithToast(
      <StudentStartScreen
        onGoHome={onGoHome}
        wsConnected={wsConnected}
        startError={startError}
        demoMode={demoMode}
        demoQuickLogin={demoQuickLogin}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        simSeatMac={simSeatMac}
        setSimSeatMac={setSimSeatMac}
        simMacManual={simMacManual}
        setSimMacManual={setSimMacManual}
        identify={identify}
        seatCapacity={seatCapacity}
        claimingSeat={claimingSeat}
        swipeResetKey={swipeResetKey}
        refreshIdentify={refreshIdentify}
        handleBrowserSeatClaim={handleBrowserSeatClaim}
        joinSeat={joinSeat}
        setClassCodeInput={setClassCodeInput}
        setCodeError={setCodeError}
        setCodeConflictSeat={setCodeConflictSeat}
        setCodeStep={setCodeStep}
        setScreen={setScreen}
      />,
    );
  }

  if (screen === 'code_entry') {
    return renderWithToast(
      <StudentCodeEntryScreen
        onGoHome={onGoHome}
        wsConnected={wsConnected}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        demoQuickLogin={demoQuickLogin}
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
      />,
    );
  }

  if (screen === 'task_card' && ctx) {
    return renderWithToast(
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
      />,
    );
  }

  if (screen === 'submitted' && ctx) {
    return renderWithToast(
      <StudentSubmittedScreen
        ctx={ctx}
        isPreview={isPreview}
        wsConnected={wsConnected}
        simOffline={simOffline}
        sessionEnded={sessionEnded}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        workStatus={workStatus}
        pendingCount={pendingCount}
        retryUploads={flushOfflineQueue}
        lastSavedText={lastSavedText}
        recentRuns={recentRuns}
        bestRun={bestRun}
        activeQuizIdx={activeQuizIdx}
        setActiveQuizIdx={setActiveQuizIdx}
        quizAnswers={quizAnswers}
        quizSync={quizSync}
        saveQuiz={saveQuiz}
        setReplayRunId={setReplayRunId}
        setReplayTime={setReplayTime}
        setReplayPlaying={setReplayPlaying}
        setScreen={setScreen}
        showExitConfirm={showExitConfirm}
        setShowExitConfirm={setShowExitConfirm}
        returnToStart={returnToStart}
        toast={toast}
        setToast={setToast}
        classPaused={classPaused}
        seatLocked={seatLocked}
        blackScreen={blackScreen}
        blackScreenMsg={blackScreenMsg}
        inputLocked={inputLocked}
        powerNotice={powerNotice}
        antiEscapeActive={antiEscapeActive}
      />,
    );
  }

  if (screen === 'replay' && ctx) {
    return renderWithToast(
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
      />,
    );
  }

  if (!ctx) return renderWithToast(null);

  // ============================================================================
  // 页面 3：W03 学生端主界面（Blockly + 3D 视窗 + 参数滑块 + P1 Python 对照）
  // ============================================================================
  const lockedBySubmit = sessionEnded || workStatus === 'submitted';
  const showScore = ctx.level >= ctx.task.scoring.visible_from_level;

  return renderWithToast(
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel={
          isPreview
            ? tx('教师预览（学生视角）', 'Pré-visualização (Vista Aluno)', 'Teacher Preview (Student View)')
            : tx(
                `学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座（${ctx.display_names.join(' ')}）`,
                `Aluno · Lugar ${String(ctx.seat_no).padStart(2, '0')} (${ctx.display_names.join(' ')})`,
                `Student · Seat ${String(ctx.seat_no).padStart(2, '0')} (${ctx.display_names.join(' ')})`,
              )
        }
        subtitle={`${tLevel(ctx.level).title} · ${lastSavedText}`}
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
                <span className="hidden text-[11px] font-extrabold text-[#9A3412] sm:inline">
                  {tx('切换单元:', 'Unidade:', 'Unit:')}
                </span>
                <select
                  aria-label={tx('切换实训单元', 'Mudar unidade de treino', 'Switch training unit')}
                  disabled={switchingDemoUnit}
                  value={ctx.task.unit_id}
                  onChange={(e) => void handleSwitchDemoUnit(e.target.value)}
                  className="max-w-[180px] rounded-lg border border-[#F4C4AC] bg-white px-2 py-0.5 text-xs font-bold text-[#0F172A] outline-none cursor-pointer"
                >
                  {demoKitUnits.map((u) => (
                    <option key={u.unit_id} value={u.unit_id}>
                      [{tScene(u.scene_id, u.scene_name)}] {tUnit(u.unit_id, u.title)} ({u.model_id})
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
                      showToast(tx('已载入参考程序', 'Programa de referência carregado', 'Reference program loaded', '已載入參考程式'), 'ok');
                    }}
                    className="rounded-lg bg-[#EA5B18] px-2 py-0.5 text-[11px] font-bold text-white hover:bg-[#D44D0F] cursor-pointer whitespace-nowrap"
                  >
                    {tx('满分程序', 'Solução', 'Ref Code', '滿分程式')}
                  </button>
                )}
              </div>
            )}
            {pendingCount > 0 && !isPreview && (
              <button type="button" className="whitespace-nowrap rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900"
                onClick={() => void flushOfflineQueue()}>
                {tx('重试补传', 'Sincronizar', 'Retry upload', '重試補傳')} ({pendingCount})
              </button>
            )}
            {lockedBySubmit && !isPreview && (
              <button
                type="button"
                onClick={() => setScreen('submitted')}
                className="rounded-xl bg-[#236B46] px-3 py-1 text-xs font-bold text-white hover:bg-[#1D5C3B] cursor-pointer whitespace-nowrap"
              >
                {tx('返回提交成果页', 'Ver Resumo', 'View Submitted')}
              </button>
            )}
            {antiEscapeActive && (
              <StatusPill tone="blue">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{tx('专注课堂中', 'Modo Foco', 'Focus Mode')}</span>
              </StatusPill>
            )}
            <AudioSettingsPopover />
          </div>
        }
      />

      <StudentWorkspaceHeader
        ctx={ctx}
        isPreview={isPreview}
        previewReferenceProgram={preview?.referenceProgram}
        hotUpdateVersion={hotUpdateVersion}
        workStatus={workStatus}
        lockedBySubmit={lockedBySubmit}
        recentRuns={recentRuns}
        bestRun={bestRun}
        showPython={showPython}
        setShowPython={setShowPython}
        showWeights={showWeights}
        setShowWeights={setShowWeights}
        showLessonDrawer={showLessonDrawer}
        setShowLessonDrawer={setShowLessonDrawer}
        helpActive={helpActive}
        toggleHelp={toggleHelp}
        editorRef={editorRef}
        setReplayRunId={setReplayRunId}
        setReplayTime={setReplayTime}
        setReplayPlaying={setReplayPlaying}
        setScreen={setScreen}
        setShowSubmitConfirm={setShowSubmitConfirm}
      />

      {revisionNote && !lockedBySubmit && (
        <div className="flex max-h-24 shrink-0 items-start gap-3 overflow-auto border-b border-amber-200 bg-[#FFF7EB] px-5 py-2 text-sm text-[#823812]" role="status">
          <strong className="shrink-0">{tx('老师的修改建议', 'Sugestão do professor', 'Teacher feedback', '老師的修改建議')}</strong>
          <span className="whitespace-pre-wrap break-all">{revisionNote}</span>
        </div>
      )}

      {/* 主体可拖拽双栏区：大屏左右分栏，窄桌面窗口（<1024px）自动上下排布避免积木画布过窄 */}
      <div
        ref={splitContainerRef}
        className="flex flex-1 min-h-0 flex-col gap-2.5 overflow-y-auto p-3 lg:flex-row lg:gap-0 lg:overflow-hidden"
      >
        {/* 左侧：积木编辑区 + 撤销/重做/清空 */}
        <div
          className="yq-contain-pane flex min-h-[380px] min-w-0 flex-1 flex-col gap-2.5 lg:min-h-0 lg:flex-none lg:basis-[var(--split-pct)]"
          style={{ '--split-pct': `${splitPct}%` } as React.CSSProperties}
        >
          <div className="flex-1 min-h-0">
            <React.Suspense
              fallback={<WorkspaceModuleFallback label={tx('正在载入积木编辑器...', 'A carregar editor de blocos...', 'Loading block editor...')} />}
            >
              <BlocklyEditor
                ref={editorRef}
                unitId={ctx.task.unit_id}
                allowedBlocks={ctx.task.blocks.whitelist}
                anchors={ctx.task.scene.anchors}
                program={program}
                globalParams={params}
                activeBlockId={activeBlockId}
                readOnly={lockedBySubmit || classroomLocked}
                canUndo={canUndo}
                canRedo={canRedo}
                blockCount={totalBlockCount}
                onRequestClear={() => setShowClearConfirm(true)}
                onChange={(next) => setProgram(next)}
                onParamChange={(pName, rawVal) => {
                  const spec = ctx.task.params.find((p) => p.name === pName);
                  const clamped = spec ? Math.max(spec.min, Math.min(spec.max, rawVal)) : rawVal;
                  setParams((prev) => (prev[pName] === clamped ? prev : { ...prev, [pName]: clamped }));
                }}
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
          title={tx(
            '左右拖拽调整编辑区与 3D 视窗宽度（双击恢复默认）',
            'Arrasta para redimensionar os painéis (duplo clique repõe)',
            'Drag to resize panels (double-click to reset)',
            '左右拖拽調整編輯區與 3D 視窗寬度（雙擊恢復預設）',
          )}
          className="group hidden lg:flex w-3 shrink-0 cursor-col-resize items-center justify-center"
        >
          <div className="h-12 w-1 rounded-full bg-[#CBD5E1] transition group-hover:h-20 group-hover:bg-[#0E3386]" />
        </div>

        {/* 右侧：交互式机器人大脑三格状态灯 + 3D 仿真视窗（或 Python 对照）+ 运行控制 + 参数滑块 */}
        <div className="yq-contain-pane flex min-h-[380px] flex-1 min-w-0 flex-col gap-2 lg:min-h-0">
          {ctx.task.meta.lesson && (() => {
            const lesson = ctx.task.meta.lesson;
            const stageDisplay = isPlaying ? activeBrainStage : (pinnedBrainStage ?? activeBrainStage);
            const stageDetail =
              stageDisplay === 'see'
                ? tDyn(lesson.loop_breakdown.see)
                : stageDisplay === 'think'
                  ? tDyn(lesson.loop_breakdown.think)
                  : stageDisplay === 'act'
                    ? tDyn(lesson.loop_breakdown.act)
                    : null;
            return (
              <div className="shrink-0 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white/95 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="hidden text-[11px] font-extrabold text-[#64748B] sm:inline">
                      {tx('机器人大脑', 'Cérebro do Robô', 'Robot Brain')}
                    </span>
                    {(
                      [
                        {
                          id: 'see' as const,
                          label: tx('看 · 感知', 'Ver · Perceção', 'See · Sense'),
                          icon: Eye,
                          activeCls: 'border-[#3B82F6] bg-[#EFF6FF] text-[#1D4ED8] shadow-xs',
                        },
                        {
                          id: 'think' as const,
                          label: tx('想 · 决策', 'Pensar · Decisão', 'Think · Decide'),
                          icon: Cpu,
                          activeCls: 'border-[#8B5CF6] bg-[#F5F3FF] text-[#6D28D9] shadow-xs',
                        },
                        {
                          id: 'act' as const,
                          label: tx('动 · 执行', 'Agir · Ação', 'Act · Execute'),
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
                            title={tx('点击查看本课该阶段原理说明', 'Clica para ver o princípio desta fase', 'Click to view this stage principle')}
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
                      ? tx('实时：感知环境与安全检测', 'Em curso: perceção e segurança', 'Live: sensing & safety check')
                      : activeBrainStage === 'think'
                        ? tx('实时：条件与循环决策中', 'Em curso: lógica e decisão', 'Live: logic & decision making')
                        : activeBrainStage === 'act'
                          ? tx('实时：执行移动或作业动作', 'Em curso: movimento e execução', 'Live: motion & action')
                          : tx('点击查看本课原理', 'Clica para ver os princípios', 'Click to view principles')}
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
                        {tx('展开原理', 'Ver mais', 'Details')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPinnedBrainStage(null)}
                        aria-label={tx('收起提示', 'Ocultar dica', 'Collapse tip')}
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
              <React.Suspense
                fallback={<WorkspaceModuleFallback label={tx('正在载入 3D 仿真视口...', 'A carregar simulador 3D...', 'Loading 3D simulator...')} />}
              >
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

            {showPython && (
              <StudentPythonMirror
                pythonLines={pythonLines}
                copiedPy={copiedPy}
                setCopiedPy={setCopiedPy}
                stepStatusText={stepStatusText}
                activeBlockId={activeBlockId}
                selectedBlockId={selectedBlockId}
                highlightedBlockId={highlightedBlockId}
                pyScrollRef={pyScrollRef}
                setSelectedBlockId={setSelectedBlockId}
                editorRef={editorRef}
              />
            )}
          </div>

          <StudentSimControlsBar
            isPlaying={isPlaying}
            isPausedRun={isPausedRun}
            recentRuns={recentRuns}
            speedMult={speedMult}
            setSpeedMult={setSpeedMult}
            handleRun={handleRun}
            handleStep={handleStep}
            stepStopTimeRef={stepStopTimeRef}
            setStepStatusText={setStepStatusText}
            setIsPlaying={setIsPlaying}
            setIsPausedRun={setIsPausedRun}
            setPlayTime={setPlayTime}
            setSimResult={setSimResult}
            setActiveOverlayLabel={setActiveOverlayLabel}
            wsRef={wsRef}
            showToast={showToast}
            buildStudentReportData={buildStudentReportData}
            setShowResultModal={setShowResultModal}
          />

          <StudentParamSliders
            ctx={ctx}
            showWeights={showWeights}
            lockedBySubmit={lockedBySubmit}
            weights={weights}
            handleWeightChange={handleWeightChange}
            params={params}
            setParams={setParams}
          />
        </div>
      </div>


      {showResultModal && (simResult || recentRuns.length > 0) && (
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
        <div
          className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs"
          onClick={() => setShowClearConfirm(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowClearConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="yq-clear-confirm-title"
            className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={ipConfusedImg}
              alt=""
              aria-hidden="true"
              width={368}
              height={420}
              loading="lazy"
              fetchPriority="low"
              decoding="async"
              className="mx-auto mb-2 h-36 w-36 object-contain select-none"
            />
            <h3 id="yq-clear-confirm-title" className="text-[24px] font-black text-[#0F172A]">
              {tx('要清空积木吗？', 'Limpar todos os blocos?', 'Clear all blocks?')}
            </h3>
            <p className="mt-2 text-[18px] text-[#475569]">
              {tx(
                '清空后会只留下「开始任务」',
                'Apenas o bloco «Iniciar tarefa» será mantido.',
                'Only the "Start task" block will remain.',
              )}
            </p>
            <div className="yq-btn-group mt-6 flex gap-3">
              <button
                type="button"
                autoFocus
                onClick={() => setShowClearConfirm(false)}
                className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                {tx('先不清空', 'Cancelar', 'Keep Blocks')}
              </button>
              <button
                type="button"
                onClick={() => {
                  editorRef.current?.clearAndReset();
                  setShowClearConfirm(false);
                }}
                className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                {tx('确定清空', 'Limpar', 'Clear')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 提交作品确认弹窗（ST-12） */}
      {showSubmitConfirm && (
        <div
          className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs"
          onClick={() => setShowSubmitConfirm(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowSubmitConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="yq-submit-confirm-title"
            className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={ipEncourageImg}
              alt=""
              aria-hidden="true"
              width={368}
              height={420}
              loading="lazy"
              fetchPriority="low"
              decoding="async"
              className="mx-auto mb-2 h-36 w-36 object-contain select-none"
            />
            <h3 id="yq-submit-confirm-title" className="text-[24px] font-black text-[#0F172A]">
              {tx('准备好交作品了吗？', 'Pronto para submeter?', 'Ready to submit?')}
            </h3>
            <p className="mt-2 text-[18px] text-[#475569]">
              {tx(
                '提交后本节课不能再改，需要修改可以请老师退回。',
                'Após submeter, não poderás editar nesta aula. Pede ao professor para devolver se precisares.',
                "You can't edit after submitting. Ask your teacher to return it if needed.",
              )}
            </p>
            <div className="yq-btn-group mt-6 flex gap-3">
              <button
                type="button"
                autoFocus
                onClick={() => setShowSubmitConfirm(false)}
                className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                {tx('再改一改', 'Continuar a editar', 'Keep Editing')}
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
                {tx('确定提交', 'Submeter', 'Submit Now')}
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
    </div>,
  );
};
