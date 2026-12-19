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
  Undo2,
  Redo2,
  Trash2,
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

function renderPythonSyntax(line: string): React.ReactNode {
  if (!line) return ' ';
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#')) return <span className="text-slate-400">{line}</span>;
  const parts = line.split(/("[^"]*"|\b(?:for|in|if|else|pass|and|or|not|is|None|True|False)\b|\b(?:robot|arm)\.[A-Za-z_][A-Za-z0-9_]*|\b\d+(?:\.\d+)?\b)/g);
  return parts.map((tok, i) => {
    if (!tok) return null;
    if (tok.startsWith('"') && tok.endsWith('"')) {
      return <span key={i} className="text-amber-300">{tok}</span>;
    }
    if (/^(?:for|in|if|else|pass|and|or|not|is|None|True|False)$/.test(tok)) {
      return <span key={i} className="font-bold text-purple-300">{tok}</span>;
    }
    if (/^(?:robot|arm)\./.test(tok)) {
      return <span key={i} className="text-sky-300">{tok}</span>;
    }
    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      return <span key={i} className="text-orange-300 tabular-nums">{tok}</span>;
    }
    return <span key={i} className="text-emerald-100">{tok}</span>;
  });
}
import { AppTopBar, SpeakButton, StatusPill } from '../../components/AppChrome';
import { AudioSettingsPopover } from '../../components/AudioSettingsPopover';
import { ToastBanner } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { SafetyMascotBanner } from '../../components/SafetyMascotBanner';
import { SceneIllustration } from '../../components/SceneIllustration';
import { SeatSwipeCheckin } from '../../components/SeatSwipeCheckin';
import { Step, Stepper } from '../../components/Stepper';
import ipCheerImg from '../../assets/ip-cheer.png';
import ipConfusedImg from '../../assets/ip-confused.png';
import ipEncourageImg from '../../assets/ip-encourage.png';
import ipGuideImg from '../../assets/ip-guide.png';
import ipInspectImg from '../../assets/ip-inspect.png';
import ipOopsImg from '../../assets/ip-oops.png';
import ipPassImg from '../../assets/ip-pass.png';
import ipWaitImg from '../../assets/ip-wait.png';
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

const WorkspaceModuleFallback: React.FC<{ label?: string }> = ({ label = '正在载入实训组件...' }) => (
  <div className="flex h-full w-full items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#64748B]">
    {label}
  </div>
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

function extractPlannedAnchors(blocks: Program['blocks']): string[] {
  const out: string[] = ['start'];
  const walk = (list: Program['blocks'], depth = 0) => {
    if (depth > 4 || out.length > 32) return;
    for (const b of list) {
      if (b.type === 'goto' && typeof b.params?.anchor === 'string') {
        if (out[out.length - 1] !== b.params.anchor) out.push(b.params.anchor);
      } else if (b.type === 'back_to_start') {
        if (out[out.length - 1] !== 'start') out.push('start');
      } else if (b.type === 'repeat' && b.children) {
        const times = Math.min(3, Math.max(1, Number(b.params?.times ?? 1)));
        for (let i = 0; i < times; i++) walk(b.children, depth + 1);
      } else if (b.children) {
        walk(b.children, depth + 1);
      }
    }
  };
  walk(blocks);
  return out;
}

type StudentScreen = 'start' | 'code_entry' | 'task_card' | 'workspace' | 'replay' | 'submitted';

interface DemoQuickUnit {
  unit_id: string;
  title: string;
  pack_id: string;
  scene_id: string;
  scene_name: string;
  model_id: string;
  level: DifficultyLevel;
  summary: string;
}

interface JoinResponse {
  ok: true;
  claim_token: string;
  session_id: string;
  class_id: string;
  class_name: string;
  plan_title: string;
  seat_no: number;
  display_names: string[];
  display_mode: string;
  is_batch: boolean;
  paused: boolean;
  focus_locked?: boolean;
  seat_locked?: boolean;
  black_screen?: boolean;
  input_locked?: boolean;
  unit_index: number;
  unit_total: number;
  level: DifficultyLevel;
  enable_python_view: boolean;
  weight_ranges: Record<string, { min: number; max: number; default: number }> | null;
  license_type?: LicenseType;
  watermark_text?: string | null;
  task: TaskDescription;
  scene: SceneDefinition;
  initial_program: Program;
  reference_program?: Program;
  work: {
    program: Program;
    params: Record<string, number>;
    weights?: Record<string, number>;
    status: 'editing' | 'submitted' | 'returned' | 'pending_sync';
    saved_at: string;
  } | null;
  quiz_state?: {
    answers: Record<number, number>;
    correct_count: number;
    total_count: number;
    passed: boolean;
    badge_name: string | null;
    updated_at?: string;
  } | null;
  recent_runs: RunRecord[];
  help_active: boolean;
  trained_replay: TrainedReplayData | null;
  version_mismatch: boolean;
}

export interface StudentPreviewInput {
  task: TaskDescription;
  scene: SceneDefinition;
  initialProgram: Program;
  referenceProgram?: Program;
  level: DifficultyLevel;
  enablePythonView?: boolean;
  trainedReplay: TrainedReplayData | null;
}

interface SeatIdentifyResp {
  registered: boolean;
  seat_no: number | null;
  mac_address?: string;
  ip_address?: string | null;
  matched_by?: 'ip' | 'browser' | 'mac' | 'seat' | null;
  client_ip?: string;
  lab_seat_claim_mode?: boolean;
  seat_capacity?: number;
  occupied_seats?: number[];
  active_session_id?: string | null;
  version_mismatch?: boolean;
  active_session?: {
    session_id: string;
    class_name: string;
    plan_title: string;
    unit_id: string;
    unit_title: string;
    display_names: string[];
    display_mode: string;
    has_students: boolean;
  } | null;
}

function countAllBlocks(blocks: Program['blocks'], depth = 0): number {
  if (depth > 8) return 0;
  let total = 0;
  for (const b of blocks) {
    total += 1;
    if (b.children?.length) total += countAllBlocks(b.children, depth + 1);
    if (b.elseChildren?.length) total += countAllBlocks(b.elseChildren, depth + 1);
  }
  return total;
}

function hasGuardBlock(blocks: Program['blocks'], depth = 0): boolean {
  if (depth > 8) return false;
  for (const b of blocks) {
    if (b.type === 'guard_obstacle_stop') return true;
    if (b.children?.length && hasGuardBlock(b.children, depth + 1)) return true;
    if (b.elseChildren?.length && hasGuardBlock(b.elseChildren, depth + 1)) return true;
  }
  return false;
}

function findBlockTypeById(blocks: Program['blocks'], targetId: string | null, depth = 0): string | null {
  if (!targetId || depth > 8) return null;
  for (const b of blocks) {
    if (b.id === targetId) return b.type;
    if (b.children?.length) {
      const hit = findBlockTypeById(b.children, targetId, depth + 1);
      if (hit) return hit;
    }
    if (b.elseChildren?.length) {
      const hit = findBlockTypeById(b.elseChildren, targetId, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

type BrainStage = 'see' | 'think' | 'act';

function classifyBrainStage(blockType: string | null, eventType: string | null): BrainStage | null {
  if (eventType && ['photo', 'recognize', 'read_meter', 'obstacle_wait'].includes(eventType)) {
    return 'see';
  }
  if (!blockType) return null;
  if (['guard_obstacle_stop', 'recognize', 'read_meter', 'photo'].includes(blockType)) {
    return 'see';
  }
  if (['if_do', 'if_else', 'repeat'].includes(blockType)) {
    return 'think';
  }
  return 'act';
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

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
  const [showPython, setShowPython] = useState(false);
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
  const [playTime, setPlayTime] = useState(0);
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
  const [replayTime, setReplayTime] = useState(0);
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
    setShowPython(Boolean(data.enable_python_view && data.level >= 3));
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
  // 副作用移出 setPlayTime 纯更新函数，避免 StrictMode 重复播放音效/语音与 WS 上报
  const playTimeRef = useRef(0);
  playTimeRef.current = playTime;

  useEffect(() => {
    if (!isPlaying || isPausedRun || classPaused || !simResult) return;
    let last = performance.now();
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
      setPlayTime(curT);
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

  const replayTimeRef = useRef(0);
  replayTimeRef.current = replayTime;

  useEffect(() => {
    if (screen !== 'replay' || !replayPlaying || classPaused) return;
    let last = performance.now();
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
      setReplayTime(curT);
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

  // ============================================================================
  // 页面 1：W01 登录与开始（ST-01，大字号无键盘）
  // ============================================================================
  if (screen === 'start') {
    const activeSes = identify?.active_session;
    const seatNumStr = identify?.seat_no ? String(identify.seat_no).padStart(2, '0') : '--';
    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel="学生端"
          connected={wsConnected && !startError}
          onGoHome={onGoHome}
          rightSlot={
            demoMode ? (
              <label className="flex items-center gap-1.5 text-xs text-[#475569]">
                <span>模拟机位:</span>
                <Select
                  value={simSeatMac}
                  onValueChange={(next) => {
                    setSimMacManual(true);
                    setSimSeatMac(next);
                  }}
                >
                  <SelectTrigger className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="00:1A:2B:07:01:07">07 号座（张同学 李同学）</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:01">01 号座（王同学）</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:02">02 号座（赵同学 钱同学）</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:05">05 号座（吴同学）</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:13">19 号座（空座位）</SelectItem>
                    <SelectItem value="FF:FF:FF:00:00:99">未登记电脑（需班级码/认座）</SelectItem>
                  </SelectContent>
                </Select>
              </label>
            ) : (
              <AudioSettingsPopover />
            )
          }
        />

        <div className="relative flex flex-1 flex-col items-center justify-center p-6">
          {/* 无学生或未开课时在右上角保留举手求助按钮 */}
          {!(activeSes && activeSes.has_students) && (
            <button
              type="button"
              onClick={() => void toggleHelp()}
              className={`student-btn absolute top-6 right-6 inline-flex items-center gap-2 rounded-2xl border-2 px-6 font-bold shadow-2xs transition cursor-pointer ${
                helpActive
                  ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                  : 'border-[#1E293B] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
              }`}
            >
              <Hand className="h-5 w-5" />
              {helpActive ? '已举手' : '举手求助'}
            </button>
          )}

          {activeSes && activeSes.has_students ? (
            <div className="flex w-full max-w-[780px] flex-col items-center text-center">
              <SeatSwipeCheckin
                seatNo={seatNumStr}
                planTitle={activeSes.plan_title}
                unitTitle={activeSes.unit_title}
                studentNames={activeSes.display_names}
                onVerified={() => {
                  if (identify?.seat_no) {
                    void joinSeat({ seatNo: identify.seat_no });
                  }
                }}
              />
              <button
                type="button"
                onClick={() => void toggleHelp()}
                className={`mt-3 inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-[14px] font-semibold transition cursor-pointer ${
                  helpActive
                    ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                    : 'border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-white hover:text-[#0F172A]'
                }`}
              >
                <Hand className="h-4 w-4 shrink-0" />
                {helpActive ? '已举手 · 等老师过来' : '不是我？举手求助'}
              </button>
              {startError && (
                <div className="mt-4 rounded-xl bg-[#FFF3EC] px-4 py-2.5 text-[16px] font-bold text-[#9A3412]">
                  {startError}
                </div>
              )}
            </div>
          ) : (
            <div className="w-full max-w-[560px] rounded-[28px] border border-white bg-white px-10 py-14 text-center shadow-[0_26px_64px_-32px_rgba(15,23,42,0.26),0_2px_6px_-2px_rgba(15,23,42,0.05),0_0_0_1px_#E2E8F0]">
              {activeSes ? (
                <>
                  <img
                    src={ipWaitImg}
                    alt=""
                    className="mx-auto mb-2 h-40 w-40 object-contain select-none"
                  />
                  <div className="text-[20px] font-semibold text-[#475569]">
                    {activeSes.plan_title} · {activeSes.unit_title}
                  </div>
                  <div className="mt-5 text-[58px] font-black leading-none tracking-tight text-[#0F172A]">
                    {seatNumStr} 号座位
                  </div>
                  <div className="mt-8 rounded-2xl border-2 border-[#EA5B18]/50 bg-[#FFF3EC] p-5">
                    <div className="text-[22px] font-bold text-[#9A3412]">
                      {formatErrorMessage('E105', 'student')}
                    </div>
                    <div className="mt-1 text-base text-[#7C2D12]">本座位暂未安排学生，请举手告诉老师</div>
                  </div>
                </>
              ) : identify && !identify.registered ? (
                identify.lab_seat_claim_mode ? (
                  <>
                    <img
                      src={ipGuideImg}
                      alt=""
                      className="mx-auto mb-2 h-24 w-24 object-contain select-none"
                    />
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EAEFFA] px-3 py-1 text-xs font-bold text-[#0E3386]">
                      机房认座模式
                    </div>
                    <div className="mt-3 text-[26px] font-extrabold text-[#0F172A]">请点一下你面前的座位号</div>
                    <p className="mt-1.5 text-sm text-[#475569]">点选后本机浏览器会记住座位号，下次直接进入</p>
                    <div className="mt-5 grid max-h-[260px] grid-cols-5 gap-2 overflow-y-auto pr-1 sm:grid-cols-9">
                      {Array.from({ length: seatCapacity }, (_, i) => i + 1).map((s) => (
                        <button
                          key={s}
                          type="button"
                          disabled={claimingSeat}
                          onClick={() => void handleBrowserSeatClaim(s)}
                          className="h-11 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-base font-extrabold text-[#0F172A] transition hover:border-[#EA5B18] hover:bg-[#FFF3EC] hover:text-[#EA5B18] disabled:opacity-45 cursor-pointer"
                        >
                          {String(s).padStart(2, '0')}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <img
                      src={ipGuideImg}
                      alt=""
                      className="mx-auto mb-2 h-40 w-40 object-contain select-none"
                    />
                    <div className="text-[28px] font-extrabold text-[#0F172A]">这台电脑还没绑定座位</div>
                    <p className="mt-3 text-[19px] text-[#475569]">请点下面按钮，用老师给的 4 位班级码选座进入</p>
                    <button
                      type="button"
                      onClick={() => {
                        setClassCodeInput('');
                        setCodeStep(1);
                        setCodeError(null);
                        setCodeConflictSeat(null);
                        void refreshIdentify(simSeatMac, simMacManual);
                        setScreen('code_entry');
                      }}
                      className="mt-8 inline-flex min-h-[60px] items-center justify-center rounded-2xl bg-[#EA5B18] px-10 text-[22px] font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                    >
                      用班级码进入
                    </button>
                  </>
                )
              ) : (
                <>
                  <img
                    src={ipWaitImg}
                    alt=""
                    className="mx-auto mb-2 h-40 w-40 object-contain select-none"
                  />
                  <div className="text-[44px] font-black text-[#0F172A]">{seatNumStr} 号座位</div>
                  <p className="mt-4 text-[20px] font-semibold text-[#475569]">
                    {startError || '等老师开课后，这里会自动出现开始按钮'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void refreshIdentify(simSeatMac, simMacManual)}
                    className="student-btn mt-7 rounded-2xl border-2 border-[#E2E8F0] bg-[#F3F6FA] px-7 font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    再看一次
                  </button>
                </>
              )}

              {startError && activeSes && (
                <div className="mt-5 rounded-xl bg-[#FFF3EC] px-4 py-3 text-[18px] font-bold text-[#9A3412]">
                  {startError}
                </div>
              )}
            </div>
          )}

          {/* 右下角用班级码进入（线框图 W01） */}
          <button
            type="button"
            onClick={() => {
              setClassCodeInput('');
              setCodeStep(1);
              setCodeError(null);
              setCodeConflictSeat(null);
              void refreshIdentify(simSeatMac, simMacManual);
              setScreen('code_entry');
            }}
            className="student-btn absolute right-6 bottom-6 rounded-2xl border-2 border-[#E2E8F0] bg-white px-6 font-bold text-[#334155] hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
          >
            用班级码进入
          </button>
        </div>
      </div>
    );
  }

  // ============================================================================
  // 页面 1B：班级码进入（三步滑块向导：输入班级码 -> 选择座位 -> 确认进入）
  // ============================================================================
  if (screen === 'code_entry') {
    const codeReady = classCodeInput.length === 4;
    const seatLabel = String(pickedSeat).padStart(2, '0');
    const canNextFrom1 = codeReady && lockCountdown === 0;
    const canSubmit = codeReady && lockCountdown === 0;
    const pressDigit = (d: string) => {
      if (classCodeInput.length >= 4 || lockCountdown > 0) return;
      playTapSound();
      setCodeError(null);
      setClassCodeInput((prev) => prev + d);
    };
    const isFinalStep = codeStep === 3;

    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel="学生端 · 班级码进入"
          onGoHome={() => setScreen('start')}
          rightSlot={<AudioSettingsPopover />}
        />
        <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col items-center justify-center p-4 sm:p-6">
          <Stepper
            step={codeStep}
            onStepChange={(next) => {
              setCodeError(null);
              setCodeStep(next);
            }}
            indicator="numbers"
            orientation="horizontal"
            transition="slide"
            width={740}
            radius={26}
            frame
            linear
            disableStepIndicators={false}
            showFooter
            theme="light"
            accentColor={isFinalStep ? '#EA5B18' : '#0F172A'}
            backButtonText="上一步"
            nextButtonText={codeStep === 1 ? '下一步：选座位' : '下一步：确认'}
            completeButtonText={`进入 ${seatLabel} 号座位`}
            nextButtonProps={{
              disabled: codeStep === 1 ? !canNextFrom1 : isFinalStep ? !canSubmit : false,
              onClick: isFinalStep
                ? (ev) => {
                    ev.preventDefault();
                    void joinSeat({
                      seatNo: pickedSeat,
                      classCode: classCodeInput,
                      forceReclaim: false,
                    });
                  }
                : undefined,
            }}
          >
            <Step title="输入班级码">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[22px] font-black text-[#0F172A]">点老师给的 4 位数字</h2>
                    <p className="mt-1 text-sm text-[#64748B]">填满 4 位后点右下角继续</p>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
                      codeReady ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#64748B]'
                    }`}
                  >
                    {codeReady ? '已填好' : `${classCodeInput.length} / 4`}
                  </span>
                </div>

                <div className="mt-5 flex gap-3">
                  {[0, 1, 2, 3].map((i) => {
                    const ch = classCodeInput[i];
                    const isCursor = !codeReady && i === classCodeInput.length;
                    return (
                      <div
                        key={i}
                        className={`flex h-16 flex-1 items-center justify-center rounded-2xl border-2 font-mono text-[32px] font-black tabular-nums transition-all ${
                          ch
                            ? 'border-[#0F172A] bg-[#F8FAFC] text-[#0F172A]'
                            : isCursor
                              ? 'border-[#0F172A] bg-white text-[#0F172A] shadow-[0_0_0_4px_rgba(15,23,42,0.08)]'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]'
                        }`}
                      >
                        {ch ?? (isCursor ? <span className="h-6 w-0.5 animate-pulse rounded-full bg-[#0F172A]" /> : '·')}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 grid grid-cols-3 gap-2.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => pressDigit(d)}
                      disabled={lockCountdown > 0}
                      className="h-14 rounded-2xl border border-[#CBD5E1] bg-white text-[24px] font-extrabold text-[#0F172A] shadow-[0_2px_0_#E2E8F0] transition hover:border-[#0F172A] hover:bg-[#F8FAFC] active:translate-y-[2px] active:shadow-none disabled:opacity-40 cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setClassCodeInput('');
                      setCodeError(null);
                    }}
                    className="h-14 rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] text-[17px] font-bold text-[#475569] transition hover:bg-[#E2E8F0] active:translate-y-[1px] cursor-pointer"
                  >
                    重输
                  </button>
                  <button
                    type="button"
                    onClick={() => pressDigit('0')}
                    disabled={lockCountdown > 0}
                    className="h-14 rounded-2xl border border-[#CBD5E1] bg-white text-[24px] font-extrabold text-[#0F172A] shadow-[0_2px_0_#E2E8F0] transition hover:border-[#0F172A] hover:bg-[#F8FAFC] active:translate-y-[2px] active:shadow-none disabled:opacity-40 cursor-pointer"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClassCodeInput((s) => s.slice(0, -1));
                      setCodeError(null);
                    }}
                    className="flex h-14 items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#475569] transition hover:bg-[#E2E8F0] active:translate-y-[1px] cursor-pointer"
                    aria-label="退格"
                  >
                    <Delete className="h-6 w-6" />
                  </button>
                </div>
              </div>
            </Step>

            <Step title="选择座位">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[20px] font-black text-[#0F172A]">
                      选你的座位号（共 {seatCapacity} 座）
                    </h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">看一眼桌面编号再点选 · 标有「已占」的座位如系本人换机，可继续点选并在下一步接管</p>
                  </div>
                  <span className="rounded-full bg-[#F1F5F9] px-3 py-1 font-mono text-xs font-bold text-[#475569] tabular-nums">
                    班级码 {classCodeInput || '----'}
                  </span>
                </div>

                <div
                  className={`mt-4 grid gap-2 ${
                    seatCapacity > 45
                      ? 'max-h-[320px] grid-cols-5 overflow-y-auto pr-1 sm:grid-cols-9'
                      : 'grid-cols-5 sm:grid-cols-9'
                  }`}
                >
                  {Array.from({ length: seatCapacity }, (_, i) => i + 1).map((s) => {
                    const active = pickedSeat === s;
                    const occupied = occupiedSeats.includes(s) && s !== identify?.seat_no;
                    return (
                      <button
                        key={s}
                        type="button"
                        title={
                          occupied
                            ? `${String(s).padStart(2, '0')} 号座已有同学入座（换机可点选并在下一步确认接管）`
                            : `选择 ${String(s).padStart(2, '0')} 号座`
                        }
                        onClick={() => {
                          playTapSound();
                          setPickedSeat(s);
                          setCodeError(null);
                          setCodeConflictSeat(null);
                        }}
                        className={`relative flex h-12 flex-col items-center justify-center rounded-xl border font-mono text-[17px] font-extrabold tabular-nums transition active:translate-y-[1px] cursor-pointer ${
                          active
                            ? 'border-[#0F172A] bg-[#0F172A] text-white shadow-sm'
                            : occupied
                              ? 'border-[#F4C4AC] bg-[#FFF7F2] text-[#9A3412] hover:border-[#EA5B18]'
                              : 'border-[#CBD5E1] bg-white text-[#0F172A] shadow-[0_2px_0_#E2E8F0] hover:border-[#0F172A] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <span className="leading-none">{String(s).padStart(2, '0')}</span>
                        {occupied && (
                          <span
                            className={`mt-0.5 text-[9px] font-sans font-bold leading-none ${
                              active ? 'text-[#FDBA74]' : 'text-[#EA5B18]'
                            }`}
                          >
                            已占
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </Step>

            <Step title="确认进入">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
                <h2 className="text-[22px] font-black text-[#0F172A]">确认你的入座信息</h2>
                <p className="mt-1 text-sm text-[#64748B]">核对无误后点击下方按钮进入课堂</p>

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center">
                    <div className="text-xs font-bold tracking-wider text-[#64748B]">班级码</div>
                    <div className="mt-2 font-mono text-[32px] font-black tracking-[0.14em] text-[#0F172A] tabular-nums">
                      {classCodeInput || '----'}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center">
                    <div className="text-xs font-bold tracking-wider text-[#64748B]">座位号</div>
                    <div className="mt-2 font-mono text-[32px] font-black text-[#0F172A] tabular-nums">
                      {seatLabel}
                    </div>
                  </div>
                </div>

                {codeError && (
                  <div className="mt-4 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-3 text-[15px] font-bold text-[#9A3412]">
                    <div>
                      {codeError}
                      {lockCountdown > 0 && `（${lockCountdown} 秒）`}
                    </div>
                    {codeConflictSeat === pickedSeat && (
                      <div className="yq-btn-group mt-2.5 flex flex-wrap gap-2 text-sm">
                        <button
                          type="button"
                          onClick={() => void toggleHelp()}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#EA5B18] bg-white px-3 py-1.5 font-bold text-[#9A3412] hover:bg-[#FFF3EC] cursor-pointer"
                        >
                          <Hand className="h-4 w-4" />
                          {helpActive ? '已举手' : '举手求助'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void joinSeat({
                              seatNo: pickedSeat,
                              classCode: classCodeInput,
                              forceReclaim: true,
                            })
                          }
                          className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-3.5 py-1.5 font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                        >
                          是我换了电脑，接管 {seatLabel} 号座
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Step>
          </Stepper>

          <button
            type="button"
            onClick={() => setScreen('start')}
            className="mt-5 rounded-full px-4 py-1.5 text-sm font-semibold text-[#64748B] transition hover:bg-white hover:text-[#0F172A] cursor-pointer"
          >
            ← 返回刷卡页
          </button>
        </div>
      </div>
    );
  }

  if (!ctx) return null;

  // ============================================================================
  // 页面 2：W02 课前引导卡（2 步聚焦流：① 情境与目标 → ② 看·想·动原理与先预测）
  // ============================================================================
  if (screen === 'task_card') {
    const lesson = ctx.task.meta.lesson;
    const activeCardStep: 'brief' | 'principles' = lesson ? cardStep : 'brief';
    const steps = ctx.task.meta.steps ?? ['拼积木', '点运行', '看结果，再改一改'];
    const goalText = ctx.task.meta.summary ?? ctx.task.meta.objectives.join('，');
    const stepIcons = [Code2, Play, Trophy];

    const loopNodes = lesson
      ? ([
          {
            id: 'see' as const,
            short: '看',
            badge: '看 · 感知',
            text: lesson.loop_breakdown.see,
            icon: Eye,
            pillActive: 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] shadow-xs',
            panelCls: 'border-[#BFDBFE] bg-[#F5F9FF]',
            accent: 'text-[#1D4ED8]',
          },
          {
            id: 'think' as const,
            short: '想',
            badge: '想 · 决策',
            text: lesson.loop_breakdown.think,
            icon: Cpu,
            pillActive: 'border-[#7C3AED] bg-[#F5F3FF] text-[#6D28D9] shadow-xs',
            panelCls: 'border-[#DDD6FE] bg-[#FAF8FF]',
            accent: 'text-[#6D28D9]',
          },
          {
            id: 'act' as const,
            short: '动',
            badge: '动 · 执行',
            text: lesson.loop_breakdown.act,
            icon: Zap,
            pillActive: 'border-[#EA5B18] bg-[#FFF7ED] text-[#C2410C] shadow-xs',
            panelCls: 'border-[#FED7AA] bg-[#FFFBF5]',
            accent: 'text-[#C2410C]',
          },
          {
            id: 'feedback' as const,
            short: '改',
            badge: '再看 · 反馈',
            text: lesson.loop_breakdown.feedback,
            icon: RotateCcw,
            pillActive: 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D] shadow-xs',
            panelCls: 'border-[#BBF7D0] bg-[#F4FBF6]',
            accent: 'text-[#15803D]',
          },
        ] as const)
      : [];

    const activeLoop = loopNodes.find((n) => n.id === selectedLoopNode) ?? loopNodes[0];
    const safeConceptIdx = lesson ? Math.min(selectedConceptIdx, Math.max(0, lesson.concepts.length - 1)) : 0;
    const activeConcept = lesson?.concepts[safeConceptIdx];

    const readQueue: Array<{ key: string; text: string }> =
      activeCardStep === 'brief'
        ? [
            ...(lesson ? [{ key: 'story-hook', text: `${lesson.story.title}。${lesson.story.scene_hook}` }] : []),
            { key: 'goal', text: `今日目标：${goalText}` },
            { key: 'safety', text: `安全规则：${ctx.task.meta.safety}` },
          ]
        : lesson
          ? [
              {
                key: 'loop',
                text: `第一步看，${lesson.loop_breakdown.see}；第二步想，${lesson.loop_breakdown.think}；第三步动，${lesson.loop_breakdown.act}；第四步反馈，${lesson.loop_breakdown.feedback}`,
              },
              ...(activeConcept ? [{ key: 'concept', text: `${activeConcept.title}。${activeConcept.explain}` }] : []),
              { key: 'predict', text: `实验前预测：${lesson.predict_prompt.question}` },
            ]
          : [];

    const cancelRead = () => {
      readTokenRef.current += 1;
      stopSpeaking();
      setReadingKey(null);
    };

    const readOne = (key: string, text: string) => {
      if (readingKey === key) {
        cancelRead();
        return;
      }
      const token = ++readTokenRef.current;
      stopSpeaking();
      setReadingKey(key);
      speakOffline(text, {
        onEnd: () => {
          if (readTokenRef.current === token) setReadingKey(null);
        },
      });
    };

    const toggleFullRead = () => {
      if (readingKey) {
        cancelRead();
        return;
      }
      const token = ++readTokenRef.current;
      stopSpeaking();
      const playAt = (idx: number) => {
        if (readTokenRef.current !== token) return;
        if (idx >= readQueue.length) {
          setReadingKey(null);
          return;
        }
        const item = readQueue[idx];
        setReadingKey(item.key);
        speakOffline(item.text, {
          onEnd: () => {
            if (readTokenRef.current === token) playAt(idx + 1);
          },
        });
      };
      playAt(0);
    };

    const switchCardStep = (next: 'brief' | 'principles') => {
      cancelRead();
      setCardStep(next);
    };

    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={isPreview ? '教师预览 · 课前导学' : `学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座`}
          subtitle={isPreview ? ctx.task.title : ctx.display_names.join(' ')}
          connected={wsConnected && !simOffline}
          onGoHome={
            isPreview
              ? onGoHome
              : workStatus === 'submitted'
                ? () => {
                    cancelRead();
                    setScreen('submitted');
                  }
                : antiEscapeActive
                  ? undefined
                  : () => {
                      cancelRead();
                      if (recentRuns.length > 0) setScreen('workspace');
                      else setShowExitConfirm(true);
                    }
          }
          rightSlot={
            <div className="flex items-center gap-2">
              {antiEscapeActive && (
                <StatusPill tone="blue">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  专注课堂中
                </StatusPill>
              )}
              <AudioSettingsPopover />
            </div>
          }
        />

        <div className="mx-auto flex w-full max-w-[1020px] flex-1 items-center justify-center p-4 sm:p-6">
          <div className="w-full overflow-hidden rounded-[28px] border border-white bg-white shadow-[0_26px_64px_-32px_rgba(15,23,42,0.22),0_2px_6px_-2px_rgba(15,23,42,0.05),0_0_0_1px_#E2E8F0]">
            {/* 头部：课程标题 + 2 步切换 + 朗读/打印 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] px-6 py-4 sm:px-8">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E3386] text-white shadow-[0_8px_18px_-8px_rgba(14,51,134,0.58)]">
                  <Bot className="h-6 w-6" strokeWidth={2.2} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                      {lesson ? lesson.module_name : '今日任务'}
                    </span>
                    {lesson && (
                      <span className="shrink-0 rounded-md bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                        {lesson.tier_label}
                      </span>
                    )}
                    <h1 className="truncate text-[21px] font-black leading-tight tracking-tight text-[#0F172A] sm:text-[23px]">
                      {ctx.task.title}
                    </h1>
                  </div>
                  <p className="mt-0.5 truncate text-[12.5px] font-medium text-[#64748B]">
                    {ctx.scene.name} · 第 {ctx.level} 档 · 点击文字可朗读
                  </p>
                </div>
              </div>

              <div className="no-print flex shrink-0 items-center gap-2">
                {lesson && (
                  <div className="hidden sm:inline-flex">
                    <RubberSegment
                      aria-label="导学步骤切换"
                      value={activeCardStep}
                      onChange={(v) => switchCardStep(v as 'brief' | 'principles')}
                      items={[
                        { value: 'brief', label: '1 情境与目标' },
                        { value: 'principles', label: '2 原理与预测' },
                      ]}
                      size="sm"
                      radius={999}
                      inset={3}
                      equalSlots
                      trackColor="#F1F5F9"
                      thumbColor="#0E3386"
                      textColor="#475569"
                      activeTextColor="#FFFFFF"
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  title="打印学习卡"
                  aria-label="打印学习卡"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A] cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleFullRead}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition cursor-pointer ${
                    readingKey
                      ? 'border-[#0E3386] bg-[#0E3386] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#0E3386] hover:text-[#0E3386]'
                  }`}
                >
                  <Volume2 className={`h-3.5 w-3.5 ${readingKey ? 'animate-pulse' : ''}`} />
                  {readingKey ? '停止' : '朗读'}
                </button>
              </div>
            </div>

            {/* 窄屏步骤条 */}
            {lesson && (
              <div className="no-print flex items-center justify-between gap-2 border-b border-[#EEF2F6] bg-[#F8FAFC] px-6 py-2 sm:hidden">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => switchCardStep('brief')}
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      activeCardStep === 'brief' ? 'bg-[#0E3386] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                    }`}
                  >
                    1 情境与目标
                  </button>
                  <button
                    type="button"
                    onClick={() => switchCardStep('principles')}
                    className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                      activeCardStep === 'principles' ? 'bg-[#0E3386] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                    }`}
                  >
                    2 原理与预测
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    cancelRead();
                    setScreen('workspace');
                  }}
                  className="text-xs font-bold text-[#64748B]"
                >
                  直接实训 →
                </button>
              </div>
            )}

            {/* 步骤 1：情境导入 + 今日目标 + 安全红线（一屏看全，零冗余重复） */}
            {activeCardStep === 'brief' && (
              <>
                <div className="grid items-stretch gap-5 px-6 py-5 sm:px-8 md:grid-cols-12">
                  {/* 左 5 列：实景图 + 现实同款 */}
                  <div className="flex flex-col gap-3 md:col-span-5">
                    <div className="relative flex flex-1 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F1F5FA]">
                      <div className="aspect-[340/216] h-full w-full">
                        <SceneIllustration
                          sceneId={ctx.task.scene.scene_id}
                          modelId={ctx.task.robot.model_id}
                          anchors={ctx.task.scene.anchors}
                          goalAnchors={ctx.task.goal.anchors}
                        />
                      </div>
                      <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[10.5px] font-semibold text-[#475569] shadow-2xs ring-1 ring-[#E2E8F0]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#EA5B18]" />
                        推荐路径示意
                      </span>
                    </div>
                    {lesson && (
                      <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#64748B]">
                          <Compass className="h-3.5 w-3.5 text-[#0E3386]" />
                          现实生活中的同款应用
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {lesson.real_world.cases.map((c, i) => (
                            <span
                              key={i}
                              className="rounded-lg bg-white px-2 py-0.5 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#E2E8F0]"
                            >
                              {c}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 右 7 列：情境故事 + 任务目标 + 安全规则 */}
                  <div className="flex flex-col justify-between gap-3 md:col-span-7">
                    {lesson && (
                      <button
                        type="button"
                        onClick={() => readOne('story-hook', `${lesson.story.title}。${lesson.story.scene_hook}`)}
                        className={`group rounded-2xl border p-4 text-left transition duration-150 cursor-pointer ${
                          readingKey === 'story-hook'
                            ? 'border-[#0E3386]/50 bg-[#EEF3FD] shadow-xs ring-2 ring-[#0E3386]/20'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] hover:-translate-y-0.5 hover:border-[#C5D6F5] hover:bg-[#F2F6FC] hover:shadow-xs'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#0E3386]">
                            <BookOpen className="h-3.5 w-3.5" />
                            情境故事
                          </span>
                          <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'story-hook' ? 'animate-pulse text-[#0E3386]' : 'text-[#CBD5E1] group-hover:text-[#0E3386]'}`} />
                        </div>
                        <h2 className="mt-1 text-[18px] font-black leading-snug text-[#0F172A]">
                          {lesson.story.title}
                        </h2>
                        <p className="mt-1.5 text-[14px] leading-relaxed font-medium text-[#334155]">
                          {lesson.story.scene_hook}
                        </p>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => readOne('goal', `今日目标：${goalText}`)}
                      className={`group rounded-2xl border p-4 text-left transition duration-150 cursor-pointer ${
                        readingKey === 'goal'
                          ? 'border-[#0E3386] bg-[#EEF3FD] shadow-xs ring-2 ring-[#0E3386]/20'
                          : 'border-[#DCE6F7] bg-[#F5F8FF] hover:-translate-y-0.5 hover:border-[#0E3386]/55 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#0E3386]">
                          <Target className="h-3.5 w-3.5" />
                          今日实训目标
                        </span>
                        <Volume2 className={`h-3.5 w-3.5 ${readingKey === 'goal' ? 'animate-pulse text-[#0E3386]' : 'text-[#CBD5E1] group-hover:text-[#0E3386]'}`} />
                      </div>
                      <p className="mt-1 text-[18px] font-black leading-snug text-[#0F172A]">{goalText}</p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {steps.map((st, idx) => {
                          const StepIcon = stepIcons[idx % stepIcons.length];
                          return (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#DCE6F7]"
                            >
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0E3386] text-[10px] font-black text-white">
                                {idx + 1}
                              </span>
                              <StepIcon className="h-3 w-3 text-[#64748B]" />
                              {st}
                            </span>
                          );
                        })}
                      </div>
                    </button>

                    <SafetyMascotBanner
                      safetyText={ctx.task.meta.safety}
                      isReading={readingKey === 'safety'}
                      onSpeak={() => readOne('safety', `安全规则：${ctx.task.meta.safety}`)}
                      className="mt-5"
                    />
                  </div>
                </div>

                {/* 页脚 */}
                <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5 sm:px-8">
                  <button
                    type="button"
                    onClick={() => {
                      cancelRead();
                      setScreen('workspace');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-extrabold text-[#334155] transition hover:border-[#0E3386] hover:bg-[#F5F8FF] hover:text-[#0E3386] cursor-pointer"
                  >
                    直接进入实训
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  {lesson ? (
                    <button
                      type="button"
                      onClick={() => switchCardStep('principles')}
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#0E3386] px-6 py-2.5 text-[15px] font-extrabold text-white shadow-sm transition hover:bg-[#0B286B] active:scale-[0.98] cursor-pointer"
                    >
                      下一步：探索「看·想·动」原理
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        cancelRead();
                        setScreen('workspace');
                      }}
                      className="yq-start-btn"
                    >
                      <span className="yq-start-btn__text">开始实训</span>
                    </button>
                  )}
                </div>
              </>
            )}

            {/* 步骤 2：交互式「看·想·动」原理探索 + 聚焦知识卡 + 动手前先猜一猜 */}
            {activeCardStep === 'principles' && lesson && activeLoop && (
              <>
                <div className="space-y-4 px-6 py-5 sm:px-8">
                  {/* 上半区：左交互式 4 节点闭环 + 右聚焦原理知识卡（每次聚焦 1 张，不堆文字墙） */}
                  <div className="grid gap-4 lg:grid-cols-12">
                    {/* 交互式闭环探索器 */}
                    <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 lg:col-span-6">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-[#0E3386]">
                            机器人工作闭环：看 → 想 → 动 → 反馈
                          </span>
                          <span className="text-[11px] font-semibold text-[#64748B]">点击节点切换</span>
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-1">
                          {loopNodes.map((node, idx) => {
                            const NIcon = node.icon;
                            const isSel = selectedLoopNode === node.id;
                            return (
                              <React.Fragment key={node.id}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    playTapSound();
                                    setSelectedLoopNode(node.id);
                                  }}
                                  className={`flex flex-1 flex-col items-center gap-1 rounded-xl border-2 px-2 py-2.5 text-center transition cursor-pointer ${
                                    isSel
                                      ? node.pillActive
                                      : 'border-[#E2E8F0] bg-white text-[#64748B] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                                  }`}
                                >
                                  <NIcon className="h-4 w-4" />
                                  <span className="text-xs font-black">{node.badge.split(' · ')[0]}</span>
                                  <span className="text-[10.5px] font-semibold opacity-80">{node.badge.split(' · ')[1]}</span>
                                </button>
                                {idx < loopNodes.length - 1 && (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#CBD5E1]" />
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => readOne(`loop-${activeLoop.id}`, `${activeLoop.badge}：${activeLoop.text}`)}
                        className={`mt-3 flex items-start justify-between gap-2 rounded-xl border p-3.5 text-left transition cursor-pointer ${activeLoop.panelCls}`}
                      >
                        <div>
                          <div className={`text-xs font-black ${activeLoop.accent}`}>{activeLoop.badge}</div>
                          <p className="mt-1 text-[14px] leading-relaxed font-bold text-[#0F172A]">
                            {activeLoop.text}
                          </p>
                        </div>
                        <Volume2 className={`mt-0.5 h-4 w-4 shrink-0 ${readingKey === `loop-${activeLoop.id}` ? 'animate-pulse text-[#0E3386]' : 'text-[#94A3B8]'}`} />
                      </button>
                    </div>

                    {/* 聚焦原理知识卡（胶囊切换，一次读懂 1 个概念） */}
                    {activeConcept && (
                      <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 lg:col-span-6">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#9A3412]">
                              <Lightbulb className="h-3.5 w-3.5 text-[#EA5B18]" />
                              本课核心原理（{safeConceptIdx + 1}/{lesson.concepts.length}）
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {lesson.concepts.map((c, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => {
                                    playTapSound();
                                    setSelectedConceptIdx(idx);
                                  }}
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition cursor-pointer ${
                                    safeConceptIdx === idx
                                      ? 'bg-[#0E3386] text-white'
                                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                                  }`}
                                >
                                  要点 {idx + 1}
                                </button>
                              ))}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => readOne('concept', `${activeConcept.title}。${activeConcept.explain}`)}
                            className="mt-3 w-full text-left cursor-pointer"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-[17px] font-black text-[#0F172A]">{activeConcept.title}</h3>
                              <Volume2 className={`h-4 w-4 shrink-0 ${readingKey === 'concept' ? 'animate-pulse text-[#0E3386]' : 'text-[#CBD5E1]'}`} />
                            </div>
                            <p className="mt-1.5 text-[13.5px] leading-relaxed font-medium text-[#334155]">
                              {activeConcept.explain}
                            </p>
                          </button>
                        </div>

                        <div className="mt-3 space-y-1.5 border-t border-[#EEF2F6] pt-2.5">
                          {activeConcept.analogy && (
                            <div className="rounded-lg bg-[#FFF9F5] px-3 py-1.5 text-xs font-semibold text-[#9A3412]">
                              生活类比：{activeConcept.analogy}
                            </div>
                          )}
                          {activeConcept.subject_link && (
                            <div className="text-[11px] font-bold text-[#0E3386]">
                              课标衔接：{activeConcept.subject_link}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 下半区：动手前先猜一猜（先预测、再动手、再验证） */}
                  <div className="rounded-2xl border border-[#DCE6F7] bg-[#F7FAFF] px-5 py-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#0E3386] px-2 py-0.5 text-[11px] font-extrabold text-white">
                          实验前预测
                        </span>
                        <p className="mt-1.5 text-[15px] font-black text-[#0F172A]">
                          {lesson.predict_prompt.question}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => readOne('predict', lesson.predict_prompt.question)}
                        className="shrink-0 rounded-full p-1.5 text-[#64748B] hover:bg-white hover:text-[#0E3386] cursor-pointer"
                        aria-label="朗读预测题"
                      >
                        <Volume2 className={`h-4 w-4 ${readingKey === 'predict' ? 'animate-pulse text-[#0E3386]' : ''}`} />
                      </button>
                    </div>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                      {lesson.predict_prompt.options.map((opt, idx) => {
                        const chosen = predictChoice === idx;
                        const isCorrect = idx === lesson.predict_prompt.answer_index;
                        let style = 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#0E3386]/60';
                        if (predictChoice !== null) {
                          if (chosen && isCorrect) style = 'border-[#236B46] bg-[#E9F5EE] text-[#1D5C3B]';
                          else if (chosen && !isCorrect) style = 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412]';
                          else if (isCorrect) style = 'border-[#236B46]/50 bg-[#F0FDF4] text-[#1D5C3B]';
                        }
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              playTapSound();
                              setPredictChoice(idx);
                            }}
                            className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2 text-left text-[13px] font-bold transition duration-150 cursor-pointer ${style}`}
                          >
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-black ${
                                predictChoice !== null && chosen && isCorrect
                                  ? 'bg-[#236B46] text-white'
                                  : predictChoice !== null && chosen && !isCorrect
                                    ? 'bg-[#EA5B18] text-white'
                                    : 'bg-[#F1F5F9] text-[#475569]'
                              }`}
                            >
                              {String.fromCharCode(65 + idx)}
                            </span>
                            <span className="min-w-0 leading-snug">{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                    {predictChoice !== null && (
                      <div
                        className={`mt-2.5 rounded-xl px-3.5 py-2 text-xs font-semibold leading-relaxed ${
                          predictChoice === lesson.predict_prompt.answer_index
                            ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                            : 'bg-[#FFF3EC] text-[#9A3412]'
                        }`}
                      >
                        {predictChoice === lesson.predict_prompt.answer_index ? '预测正确：' : '参考解析：'}
                        {lesson.predict_prompt.hint}
                      </div>
                    )}
                  </div>
                </div>

                {/* 页脚：返回情境 + 进入 3D 实训 */}
                <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5 sm:px-8">
                  <button
                    type="button"
                    onClick={() => switchCardStep('brief')}
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-bold text-[#334155] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    返回情境与目标
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cancelRead();
                      setScreen(workStatus === 'submitted' ? 'submitted' : 'workspace');
                    }}
                    className="yq-start-btn"
                  >
                    <span className="yq-start-btn__text">{workStatus === 'submitted' ? '返回复盘页' : '进入实训'}</span>
                    <span className="yq-start-btn__svg" aria-hidden="true">
                      <svg xmlns="http://www.w3.org/2000/svg" width="50" height="20" viewBox="0 0 38 15" fill="none">
                        <path
                          fill="white"
                          d="M10 7.519l-.939-.344h0l.939.344zm14.386-1.205l-.981-.192.981.192zm1.276 5.509l.537.843.148-.094.107-.139-.792-.611zm4.819-4.304l-.385-.923h0l.385.923zm7.227.707a1 1 0 0 0 0-1.414L31.343.448a1 1 0 0 0-1.414 0 1 1 0 0 0 0 1.414l5.657 5.657-5.657 5.657a1 1 0 0 0 1.414 1.414l6.364-6.364zM1 7.519l.554.833.029-.019.094-.061.361-.23 1.277-.77c1.054-.609 2.397-1.32 3.629-1.787.617-.234 1.17-.392 1.623-.455.477-.066.707-.008.788.034.025.013.031.021.039.034a.56.56 0 0 1 .058.235c.029.327-.047.906-.39 1.842l1.878.689c.383-1.044.571-1.949.505-2.705-.072-.815-.45-1.493-1.16-1.865-.627-.329-1.358-.332-1.993-.244-.659.092-1.367.305-2.056.566-1.381.523-2.833 1.297-3.921 1.925l-1.341.808-.385.245-.104.068-.028.018c-.011.007-.011.007.543.84zm8.061-.344c-.198.54-.328 1.038-.36 1.484-.032.441.024.94.325 1.364.319.45.786.64 1.21.697.403.054.824-.001 1.21-.09.775-.179 1.694-.566 2.633-1.014l3.023-1.554c2.115-1.122 4.107-2.168 5.476-2.524.329-.086.573-.117.742-.115s.195.038.161.014c-.15-.105.085-.139-.076.685l1.963.384c.192-.98.152-2.083-.74-2.707-.405-.283-.868-.37-1.28-.376s-.849.069-1.274.179c-1.65.43-3.888 1.621-5.909 2.693l-2.948 1.517c-.92.439-1.673.743-2.221.87-.276.064-.429.065-.492.057-.043-.006.066.003.155.127.07.099.024.131.038-.063.014-.187.078-.49.243-.94l-1.878-.689zm14.343-1.053c-.361 1.844-.474 3.185-.413 4.161.059.95.294 1.72.811 2.215.567.544 1.242.546 1.664.459a2.34 2.34 0 0 0 .502-.167l.15-.076.049-.028.018-.011c.013-.008.013-.008-.524-.852l-.536-.844.019-.012c-.038.018-.064.027-.084.032-.037.008.053-.013.125.056.021.02-.151-.135-.198-.895-.046-.734.034-1.887.38-3.652l-1.963-.384zm2.257 5.701l.791.611.024-.031.08-.101.311-.377 1.093-1.213c.922-.954 2.005-1.894 2.904-2.27l-.771-1.846c-1.31.547-2.637 1.758-3.572 2.725l-1.184 1.314-.341.414-.093.117-.025.032c-.01.013-.01.013.781.624zm5.204-3.381c.989-.413 1.791-.42 2.697-.307.871.108 2.083.385 3.437.385v-2c-1.197 0-2.041-.226-3.19-.369-1.114-.139-2.297-.146-3.715.447l.771 1.846z"
                        />
                      </svg>
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {(classPaused || seatLocked || blackScreen || inputLocked || powerNotice) && (
          <PauseOverlay
            seatLocked={seatLocked && !classPaused}
            blackScreen={blackScreen}
            blackScreenMessage={blackScreenMsg}
            inputLocked={inputLocked}
            powerNotice={powerNotice}
          />
        )}
      </div>
    );
  }

  // ============================================================================
  // 页面 5：作品已提交 · 一屏双栏复盘与徽章看板（左：成果+徽章+操作 | 右：快问快答+伦理思考）
  // ============================================================================
  if (screen === 'submitted') {
    const doneRuns = recentRuns.filter((r) => r.outcome === 'completed');
    const fastestDur = doneRuns.length > 0 ? Math.min(...doneRuns.map((r) => r.duration_s)) : null;
    const totalPhotos = recentRuns.reduce((acc, r) => Math.max(acc, r.photos_count ?? 0), 0);
    const lesson = ctx.task.meta.lesson;
    const quizList = lesson?.quiz ?? [];
    const safeQuizIdx = Math.min(activeQuizIdx, Math.max(0, quizList.length - 1));
    const currentQuiz = quizList[safeQuizIdx];
    const correctCount = quizList.filter((q, idx) => quizAnswers[idx] === q.answer_index).length;
    const allCorrect = quizList.length > 0 && correctCount === quizList.length;

    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={`学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座（${ctx.display_names.join(' ')}）`}
          subtitle={sessionEnded ? '已下课' : '作品已提交'}
          connected={wsConnected && !simOffline}
          onGoHome={antiEscapeActive ? undefined : () => setShowExitConfirm(true)}
          rightSlot={
            <div className="flex items-center gap-2">
              {antiEscapeActive && (
                <StatusPill tone="blue">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  专注课堂中
                </StatusPill>
              )}
              <AudioSettingsPopover />
            </div>
          }
        />

        <div className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center p-4 sm:p-6">
          <div className="w-full overflow-hidden rounded-[28px] border border-[#E2E8F0] bg-white shadow-[0_24px_60px_-28px_rgba(15,23,42,0.22)]">
            {/* 紧凑顶部横幅 */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-[#0E3386] via-[#1746A2] to-[#EA5B18] px-6 py-4 text-white sm:px-8">
              <div className="flex items-center gap-3.5">
                <img
                  src={allCorrect ? ipCheerImg : ipPassImg}
                  alt=""
                  className="-my-2.5 h-16 w-16 shrink-0 object-contain select-none drop-shadow-sm"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-[22px] font-black tracking-tight sm:text-[25px]">
                      {sessionEnded ? '本节课已结束，作品已自动保存' : '作品已提交'}
                    </h1>
                    <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-extrabold">
                      {sessionEnded ? '已下课' : '在线待命'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-white/85">
                    {ctx.plan_title} · {ctx.task.title}
                  </p>
                </div>
              </div>
              <span className="rounded-xl bg-black/15 px-3 py-1.5 font-mono text-xs font-bold text-white/95">
                {String(ctx.seat_no).padStart(2, '0')} 号座 · {ctx.display_names.join(' / ')}
              </span>
            </div>

            {/* 主体双栏网格 */}
            <div className="grid gap-5 p-6 lg:grid-cols-12">
              {/* 左栏（5列）：核心成绩 + 素养徽章 + 状态与快捷按钮 */}
              <div className="flex flex-col justify-between gap-4 lg:col-span-5">
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-center">
                      <div className="text-[11px] font-bold text-[#64748B]">仿真尝试</div>
                      <div className="mt-1 text-[22px] font-black text-[#0F172A] tabular-nums">
                        {recentRuns.length}<span className="ml-0.5 text-xs font-bold text-[#64748B]">次</span>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE]/75 p-3 text-center">
                      <div className="text-[11px] font-bold text-[#1D5C3B]">最好用时</div>
                      <div className="mt-1 text-[22px] font-black text-[#1D5C3B] tabular-nums">
                        {fastestDur !== null ? `${fastestDur}s` : '已交'}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-center">
                      <div className="text-[11px] font-bold text-[#64748B]">拍照记录</div>
                      <div className="mt-1 text-[22px] font-black text-[#0E3386] tabular-nums">
                        {totalPhotos}<span className="ml-0.5 text-xs font-bold text-[#64748B]">张</span>
                      </div>
                    </div>
                  </div>

                  {lesson && (
                    <div
                      className={`rounded-2xl border p-4 transition ${
                        allCorrect
                          ? 'border-[#B6DFC7] bg-gradient-to-br from-[#E9F5EE] to-[#F0FDF4]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                            allCorrect ? 'bg-[#236B46] text-white shadow-sm' : 'bg-[#E2E8F0] text-[#64748B]'
                          }`}
                        >
                          <Award className="h-6 w-6" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-black text-[#0F172A]">{lesson.badge.name}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                                allCorrect
                                  ? 'bg-[#236B46] text-white'
                                  : 'bg-white text-[#64748B] ring-1 ring-[#CBD5E1]'
                              }`}
                            >
                              {allCorrect ? '已点亮' : `进度 ${correctCount}/${quizList.length}`}
                            </span>
                          </div>
                          <p className="mt-1 text-xs font-semibold text-[#475569]">
                            {allCorrect ? lesson.badge.tagline : '完成右侧原理测验即可获取本课徽章'}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-start gap-2.5 rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA]/70 px-4 py-3 text-xs text-[#0E3386]">
                    <span className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#236B46]" />
                    <div className="leading-relaxed">
                      <div className="font-extrabold">
                        {sessionEnded ? '作品与运行记录已保存' : '等待老师讲评或下发下一个任务'}
                      </div>
                      <div className="mt-0.5 text-[#334155]">
                        {sessionEnded
                          ? '可留在当前页查看作品或回放，换人上机请点「退出当前座位」。'
                          : '老师下发新任务或退回修改时，画面会自动更新。'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 操作按钮组 */}
                <div className="space-y-2 border-t border-[#EEF2F6] pt-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setScreen('workspace')}
                      className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#0E3386] px-3 text-sm font-bold text-white shadow-xs transition hover:bg-[#0B286B] cursor-pointer"
                    >
                      <BookOpen className="h-4 w-4" />
                      查看作品
                    </button>
                    {ctx.trained_replay && recentRuns.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setReplayRunId(bestRun?.run_id ?? null);
                          setReplayTime(0);
                          setReplayPlaying(true);
                          setScreen('replay');
                        }}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[#0E3386]/30 bg-[#EAEFFA] px-3 text-sm font-bold text-[#0E3386] transition hover:bg-[#dce7fa] cursor-pointer"
                      >
                        <Film className="h-4 w-4" />
                        双屏回放
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setScreen('task_card')}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm font-bold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                      >
                        <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                        回看原理
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {!sessionEnded ? (
                      <button
                        type="button"
                        onClick={() => void toggleHelp()}
                        className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition cursor-pointer ${
                          helpActive
                            ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                            : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <Hand className="h-3.5 w-3.5" />
                        {helpActive ? '已举手（请求退回修改）' : '举手请老师退回'}
                      </button>
                    ) : (
                      <span />
                    )}
                    {!antiEscapeActive && (
                      <button
                        type="button"
                        onClick={() => setShowExitConfirm(true)}
                        className="h-9 rounded-xl border border-[#E2E8F0] px-3 text-xs font-bold text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A] cursor-pointer"
                      >
                        退出座位
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 右栏（7列）：聚焦原理快问快答 + 生活与安全思考 */}
              <div className="flex flex-col justify-between gap-4 lg:col-span-7">
                {lesson && currentQuiz ? (
                  <>
                    <div className="flex-1 rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-black text-[#0F172A]">
                          <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                          原理巩固测验
                        </span>
                        <div className="flex items-center gap-1.5">
                          {quizList.map((q, idx) => {
                            const right = quizAnswers[idx] === q.answer_index;
                            const active = safeQuizIdx === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setActiveQuizIdx(idx)}
                                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                                  active
                                    ? 'bg-[#0E3386] text-white'
                                    : right
                                      ? 'bg-[#E9F5EE] text-[#1D5C3B] ring-1 ring-[#B6DFC7]'
                                      : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'
                                }`}
                              >
                                {right && <span>✓</span>}
                                第 {idx + 1} 题
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mt-4 text-[16px] font-extrabold leading-snug text-[#0F172A]">
                        {safeQuizIdx + 1}. {currentQuiz.question}
                      </div>

                      <div className="mt-3 space-y-2">
                        {currentQuiz.options.map((opt, oIdx) => {
                          const picked = quizAnswers[safeQuizIdx];
                          const selected = picked === oIdx;
                          let cls = 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#0E3386]/60';
                          if (selected && oIdx === currentQuiz.answer_index) {
                            cls = 'border-[#236B46] bg-[#E9F5EE] text-[#1D5C3B]';
                          } else if (selected && oIdx !== currentQuiz.answer_index) {
                            cls = 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412]';
                          }
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() => {
                                const wasAllCorrect =
                                  quizList.length > 0 && quizList.every((q, idx) => quizAnswers[idx] === q.answer_index);
                                const nextAns = { ...quizAnswers, [safeQuizIdx]: oIdx };
                                const nowAllCorrect =
                                  quizList.length > 0 && quizList.every((q, idx) => nextAns[idx] === q.answer_index);
                                if (oIdx === currentQuiz.answer_index) playSuccessChord();
                                else playTapSound();
                                setQuizAnswers(nextAns);
                                if (nowAllCorrect && !wasAllCorrect && lesson?.badge.name) {
                                  showToast(`已点亮本课徽章「${lesson.badge.name}」并同步至学习档案`, 'ok');
                                }
                                if (!isPreview && ctx) {
                                  void apiRequest('/api/v1/student/quiz', {
                                    method: 'POST',
                                    body: {
                                      session_id: ctx.session_id,
                                      seat_no: ctx.seat_no,
                                      unit_id: ctx.task.unit_id,
                                      answers: nextAns,
                                    },
                                  }).catch(() => {});
                                }
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-xl border-2 px-4 py-2.5 text-left text-[13.5px] font-bold transition cursor-pointer ${cls}`}
                            >
                              <span>
                                <span className="mr-2 font-mono text-xs opacity-70">{String.fromCharCode(65 + oIdx)}.</span>
                                {opt}
                              </span>
                              {selected && (
                                <span className="shrink-0 text-xs font-black">
                                  {oIdx === currentQuiz.answer_index ? '✓ 正确' : '未答对'}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {quizAnswers[safeQuizIdx] !== undefined && (
                        <div
                          className={`mt-3 flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs font-semibold leading-relaxed ${
                            quizAnswers[safeQuizIdx] === currentQuiz.answer_index
                              ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                              : 'bg-[#FFF3EC] text-[#9A3412]'
                          }`}
                        >
                          <span>
                            {quizAnswers[safeQuizIdx] === currentQuiz.answer_index ? '答对了：' : '提示：'}
                            {currentQuiz.explanation}
                          </span>
                          {quizAnswers[safeQuizIdx] === currentQuiz.answer_index && safeQuizIdx < quizList.length - 1 && (
                            <button
                              type="button"
                              onClick={() => setActiveQuizIdx(safeQuizIdx + 1)}
                              className="shrink-0 rounded-lg bg-[#236B46] px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-[#1D5C3B] cursor-pointer"
                            >
                              下一题 →
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-[#F4C4AC] bg-[#FFF9F5] px-5 py-3.5 text-xs leading-relaxed">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[#9A3412]">生活与安全思考</span>
                        <span className="rounded bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#0E3386] ring-1 ring-[#F4C4AC]">
                          {lesson.module_name}
                        </span>
                      </div>
                      <p className="mt-1 font-bold text-[#0F172A]">{lesson.reflection}</p>
                      <p className="mt-1 text-[#64748B]">安全边界：{lesson.real_world.safety_ethics}</p>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-sm text-[#475569]">
                    <CheckCircle2 className="h-10 w-10 text-[#236B46]" />
                    <div className="mt-2 font-extrabold text-[#0F172A]">本课实训任务已提交</div>
                    <p className="mt-1 text-xs">可点击左侧按钮查看作品或观看双屏回放。</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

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
          <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
            <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl">
              <h3 className="text-[22px] font-black text-[#0F172A]">要离开当前座位吗？</h3>
              <p className="mt-2 text-sm text-[#475569]">
                {workStatus === 'submitted'
                  ? '作品已保存。退出后将回到选座页面。'
                  : '退出后将离开当前座位并回到选座页面。'}
              </p>
              <div className="mt-6 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowExitConfirm(false)}
                  className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
                >
                  留在课堂
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowExitConfirm(false);
                    returnToStart();
                  }}
                  className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
                >
                  确认退出座位
                </button>
              </div>
            </div>
          </div>
        )}
        {toast && <ToastBanner text={toast.text} tone={toast.tone} position="bottom-center" large onClose={() => setToast(null)} />}
      </div>
    );
  }

  // ============================================================================
  // 页面 4：W05 结果回放（ST-10：双 3D 视窗同步对比训练好的结果与我的结果）
  // ============================================================================
  if (screen === 'replay') {
    const trained = ctx.trained_replay;
    const myIdx = selectedReplayRun ? recentRuns.findIndex((r) => r.run_id === selectedReplayRun.run_id) + 1 : 0;

    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={isPreview ? '教师预览 · 看回放' : '学生端 · 看回放'}
          subtitle={ctx.task.title}
          connected={wsConnected}
          onGoHome={() => setScreen(workStatus === 'submitted' ? 'submitted' : 'workspace')}
        />

        <div className="flex flex-1 flex-col gap-4 overflow-hidden p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src={ipInspectImg}
                alt=""
                className="h-16 w-16 shrink-0 object-contain select-none"
              />
              <h1 className="text-[26px] font-black text-[#0F172A]">
                看回放　训练好的结果和我的结果
              </h1>
            </div>
            <div className="flex items-center gap-3">
              {recentRuns.length > 0 && (
                <Select
                  value={selectedReplayRun?.run_id ?? ''}
                  onValueChange={(next) => {
                    setReplayRunId(next);
                    setReplayTime(0);
                    setReplayPlaying(true);
                  }}
                >
                  <SelectTrigger className="student-btn rounded-xl border-2 border-[#E2E8F0] bg-white px-4 font-bold text-[#0F172A]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {recentRuns.map((r, i) => (
                      <SelectItem key={r.run_id} value={r.run_id}>
                        第 {i + 1} 次（{tOutcome(r.outcome)} {r.duration_s} 秒）
                        {bestRun?.run_id === r.run_id ? ' ★最好' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <button
                type="button"
                onClick={() => setScreen(workStatus === 'submitted' ? 'submitted' : 'workspace')}
                className="yq-btn-primary student-btn rounded-xl bg-[#252C34] px-6 font-bold text-white hover:bg-[#EA5B18] cursor-pointer"
              >
                {workStatus === 'submitted' ? '返回复盘页' : '返回编辑区'}
              </button>
            </div>
          </div>

          {/* 左右双 3D 同步视窗 */}
          <div className="grid flex-1 min-h-0 gap-4 md:grid-cols-2">
            <div className="flex flex-col rounded-2xl border-2 border-[#E2E8F0] bg-white p-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[19px] font-extrabold text-[#0E3386]">训练好的结果</span>
                <span className="text-sm text-[#475569]">完整仿真参考轨迹</span>
              </div>
              <div className="flex-1 min-h-0">
                <React.Suspense fallback={<WorkspaceModuleFallback label="正在载入 3D 视口..." />}>
                  <SimViewport3D
                    scene={ctx.scene}
                    taskAnchors={ctx.task.scene.anchors}
                    modelId={ctx.task.robot.model_id}
                    frames={trained?.frames ?? []}
                    currentTime={replayTime}
                    isPlaying={replayPlaying}
                    cameraMode="top"
                    showCameraControls={false}
                    showFpsBadge={false}
                    compact
                  />
                </React.Suspense>
              </div>
            </div>

            <div className="flex flex-col rounded-2xl border-2 border-[#0E3386]/40 bg-white p-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[19px] font-extrabold text-[#0F172A]">
                  我的结果{myIdx > 0 ? `（第 ${myIdx} 次）` : ''}
                </span>
                <span className="text-sm text-[#475569]">
                  {selectedReplayRun ? `${tOutcome(selectedReplayRun.outcome)} · ${selectedReplayRun.duration_s} 秒` : '还没有运行记录'}
                </span>
              </div>
              <div className="flex-1 min-h-0">
                <React.Suspense fallback={<WorkspaceModuleFallback label="正在载入 3D 视口..." />}>
                  <SimViewport3D
                    scene={ctx.scene}
                    taskAnchors={ctx.task.scene.anchors}
                    modelId={ctx.task.robot.model_id}
                    frames={studentReplaySim?.frames ?? []}
                    currentTime={replayTime}
                    isPlaying={replayPlaying}
                    collisionPos={studentReplaySim?.collisionPos ?? null}
                    cameraMode="top"
                    showCameraControls={false}
                    showFpsBadge={false}
                    compact
                  />
                </React.Suspense>
              </div>
            </div>
          </div>

          {/* 统一同步播放进度条 */}
          <div className="flex items-center gap-4 rounded-2xl border-2 border-[#E2E8F0] bg-white px-5 py-3">
            <button
              type="button"
              onClick={() => {
                if (replayTime >= maxReplayDuration - 0.05) setReplayTime(0);
                setReplayPlaying((p) => !p);
              }}
              className="student-btn inline-flex items-center gap-2 rounded-xl bg-[#EA5B18] px-6 font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
            >
              {replayPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
              {replayPlaying ? '暂停' : '播放'}
            </button>
            <input
              type="range"
              min={0}
              max={maxReplayDuration}
              step={0.1}
              value={replayTime}
              onChange={(e) => {
                setReplayPlaying(false);
                setReplayTime(Number(e.target.value));
              }}
              className="yq-slider flex-1"
            />
            <span className="shrink-0 whitespace-nowrap text-right font-mono text-[18px] font-bold text-[#0F172A]">
              {formatClock(replayTime)} / {formatClock(maxReplayDuration)}
            </span>
          </div>

          {/* 底部 3 个指标对比卡（线框图 W05） */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#475569]">用时</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#0F172A]">
                <span className="whitespace-nowrap text-[#0E3386]">训练好的 {trained?.duration_s ?? '--'} 秒</span>
                <span className="whitespace-nowrap">我的 {selectedReplayRun?.duration_s ?? '--'} 秒</span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#475569]">碰撞</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#0F172A]">
                <span className="whitespace-nowrap text-[#0E3386]">训练好的 {trained?.collisions ?? 0} 次</span>
                <span className="whitespace-nowrap">我的 {selectedReplayRun?.outcome === 'collision' ? 1 : 0} 次</span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#475569]">拍照</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#0F172A]">
                <span className="whitespace-nowrap text-[#0E3386]">训练好的 {trained?.photos ?? 0} 张</span>
                <span className="whitespace-nowrap">我的 {selectedReplayRun?.photos_count ?? 0} 张</span>
              </div>
            </div>
          </div>
        </div>
        {(classPaused || seatLocked || blackScreen || inputLocked || powerNotice) && (
          <PauseOverlay
            seatLocked={seatLocked && !classPaused}
            blackScreen={blackScreen}
            blackScreenMessage={blackScreenMsg}
            inputLocked={inputLocked}
            powerNotice={powerNotice}
          />
        )}
      </div>
    );
  }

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
                onChange={(next) => setProgram(next)}
                onSelectBlock={(bid) => setSelectedBlockId(bid)}
                onUndoRedoState={(u, r) => {
                  setCanUndo(u);
                  setCanRedo(r);
                }}
              />
            </React.Suspense>
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 yq-panel px-3 py-2">
            <div className="yq-btn-group flex items-center gap-2.5">
              <button
                type="button"
                disabled={!canUndo || lockedBySubmit}
                onClick={() => editorRef.current?.undo()}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-[#F8FAFC] px-3.5 font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                title="撤销 (Ctrl/Cmd+Z)"
              >
                <Undo2 className="h-5 w-5" />
                撤销
              </button>
              <button
                type="button"
                disabled={!canRedo || lockedBySubmit}
                onClick={() => editorRef.current?.redo()}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-[#F8FAFC] px-3.5 font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                title="重做 (Ctrl/Cmd+Shift+Z)"
              >
                <Redo2 className="h-5 w-5" />
                重做
              </button>
              <button
                type="button"
                disabled={lockedBySubmit}
                onClick={() => setShowClearConfirm(true)}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-[#F8FAFC] px-3.5 font-bold text-[#334155] hover:border-[#EA5B18] hover:text-[#9A3412] disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-5 w-5" />
                清空
              </button>
            </div>
            <span className="hidden sm:inline whitespace-nowrap text-sm font-semibold text-[#475569]">
              共 {totalBlockCount} 块积木
            </span>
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
                  onTelemetry={(info) => {
                    telemetryRef.current = info;
                  }}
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

      {/* W04 运行结果与对比弹窗（固定底栏不裁切 + 原理小发现与目标并排呈现） */}
      {showResultModal && (
        <div className="yq-fade-in fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="本次运行结果"
            className="yq-scale-in flex max-h-[88vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[24px] border border-[#E2E8F0] bg-white shadow-[0_28px_70px_-24px_rgba(15,23,42,0.3)]"
          >
            {(() => {
              const latest = simResult;
              const fallbackRun = recentRuns[recentRuns.length - 1];
              const prevRun = recentRuns.length >= 2 ? recentRuns[recentRuns.length - 2] : null;
              const outcome = latest?.outcome ?? fallbackRun?.outcome ?? 'incomplete';
              const errCode = (latest?.errorCode ?? fallbackRun?.error_code ?? 'E206') as ErrorCode;
              const dur = latest?.durationS ?? fallbackRun?.duration_s ?? 0;
              const score = latest?.autoScore ?? fallbackRun?.auto_score ?? 0;
              const headline = formatErrorMessage(errCode, 'student');
              const isNewBest =
                outcome === 'completed' &&
                bestRun?.outcome === 'completed' &&
                dur <= bestRun.duration_s + 0.01;
              const fasterDelta =
                outcome === 'completed' && prevRun && prevRun.outcome === 'completed'
                  ? Math.round((prevRun.duration_s - dur) * 10) / 10
                  : null;
              const mascotSrc =
                outcome === 'completed'
                  ? isNewBest
                    ? ipCheerImg
                    : ipPassImg
                  : outcome === 'collision' || outcome === 'timeout'
                    ? ipOopsImg
                    : ipConfusedImg;
              const heroSoft =
                outcome === 'completed'
                  ? 'bg-[#E9F5EE] text-[#1D5C3B] border-[#B6DFC7]'
                  : outcome === 'collision' || outcome === 'timeout'
                    ? 'bg-[#FFF3EC] text-[#9A3412] border-[#F4C4AC]'
                    : 'bg-[#EAEFFA] text-[#0E3386] border-[#C5D6F5]';

              const paramKeys = ctx.task.params.map((p) => ({
                name: p.name,
                label:
                  p.label ??
                  (p.name === 'speed' ? '速度' : p.name === 'safety_distance' ? '安全距离' : p.name === 'grasp_height_cm' ? '抓取高度' : p.name),
                unit: p.unit === 'm/s' ? '米/秒' : p.unit === 'm' ? '米' : p.unit === 'cm' ? '厘米' : p.unit,
              }));

              const insight = ctx.task.meta.lesson
                ? (ctx.task.meta.lesson.failure_insights[errCode] ??
                    (outcome === 'completed'
                      ? ctx.task.meta.lesson.failure_insights['E200'] ?? ctx.task.meta.lesson.failure_insights['E000']
                      : ctx.task.meta.lesson.failure_insights['E206'] ??
                        Object.values(ctx.task.meta.lesson.failure_insights)[0]))
                : null;

              return (
                <>
                  {/* 固定顶部结果横幅（YuanQee IP 形象 + 清晰编辑排版） */}
                  <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#EEF2F6] bg-white px-6 py-4 text-[#0F172A]">
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <img
                        src={mascotSrc}
                        alt=""
                        className="-my-2.5 h-[96px] w-[96px] shrink-0 object-contain select-none drop-shadow-xs"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[21px] font-black leading-tight text-[#0F172A]">{headline}</h2>
                          {isNewBest && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F0FDF4] px-2.5 py-0.5 text-[11px] font-bold text-[#15803D]">
                              <Trophy className="h-3 w-3" />
                              最好成绩
                            </span>
                          )}
                          {fasterDelta !== null && fasterDelta > 0.2 && (
                            <span className="shrink-0 rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-bold text-[#0E3386]">
                              快了 {fasterDelta}s
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs font-medium text-[#64748B]">
                          {outcome === 'collision'
                            ? '发生碰撞 · 调整安全距离或速度再试试'
                            : outcome === 'timeout'
                              ? '运行超时 · 检查路线或提升合理速度'
                              : outcome === 'completed'
                                ? '安全完成 · 无碰撞'
                                : '暂未完成全部目标 · 检查积木顺序'}
                          {bestRun?.outcome === 'completed' ? ` · 历史最快 ${bestRun.duration_s} 秒` : ''}
                          {showScore ? ` · 参考得分 ${score} 分` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4">
                      <div className="text-right">
                        <div className="text-[11px] font-bold text-[#94A3B8]">本次用时</div>
                        <div className="flex items-baseline justify-end gap-1">
                          <span className="text-[28px] font-black leading-none text-[#0F172A] tabular-nums">{dur}</span>
                          <span className="text-xs font-bold text-[#64748B]">秒</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 border-l border-[#EEF2F6] pl-4">
                        <SpeakButton text={`${headline}，用时${dur}秒`} label="读" size="sm" />
                        <button
                          type="button"
                          onClick={() => setShowResultModal(false)}
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
                          aria-label="关闭"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 可滚动内容区 */}
                  <div className="flex-1 space-y-3 overflow-y-auto p-5">
                    {/* 并排卡片：左原理小发现 + 右目标完成情况 */}
                    <div className={`grid gap-3 ${insight && latest ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
                      {insight && (
                        <div className="flex flex-col justify-between rounded-2xl border border-[#C5D6F5] bg-[#F3F7FE] p-4">
                          <div className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#0E3386] text-white">
                              <Lightbulb className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-extrabold text-[#0E3386]">
                                原理解析 · {insight.title.replace(/^原理小发现[：:]\s*/, '')}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed font-semibold text-[#334155]">
                                {insight.body}
                              </p>
                            </div>
                          </div>
                          <div className="mt-2.5 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setShowResultModal(false);
                                setGuideTab('principles');
                                setShowLessonDrawer(true);
                              }}
                              className="text-[11.5px] font-extrabold text-[#0E3386] hover:underline cursor-pointer"
                            >
                              回看本课原理 →
                            </button>
                          </div>
                        </div>
                      )}

                      {latest && (
                        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-[#0F172A]">
                              <Target className="h-4 w-4 text-[#0E3386]" />
                              目标完成情况
                            </span>
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${heroSoft}`}>
                              {latest.goalSummary.completedSteps}/{latest.goalSummary.totalSteps} 已完成
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
                            {ctx.task.goal.anchors.map((aid, idx) => {
                              const done = latest.visitedAnchors.includes(aid);
                              const lbl = ctx.task.scene.anchors.find((a) => a.id === aid)?.label ?? aid;
                              return (
                                <span
                                  key={`${aid}-${idx}`}
                                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${
                                    done ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#EFF3F8] text-[#616E7C]'
                                  }`}
                                >
                                  <span>{done ? '✓' : '○'}</span>
                                  {lbl}
                                </span>
                              );
                            })}
                            {ctx.task.goal.photo_at.length > 0 && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${
                                  latest.photosCount >= ctx.task.goal.photo_at.length
                                    ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                                    : 'bg-[#FFF3EC] text-[#9A3412]'
                                }`}
                              >
                                <Camera className="h-3 w-3" />
                                拍照 {Math.min(latest.photosCount, ctx.task.goal.photo_at.length)}/{ctx.task.goal.photo_at.length}
                              </span>
                            )}
                          </div>
                          {latest.outcome !== 'completed' && latest.goalSummary.missingHints.length > 0 && (
                            <div className="mt-2 rounded-xl bg-[#FFF3EC] px-3 py-1.5 text-xs font-semibold text-[#9A3412]">
                              小提示：{latest.goalSummary.missingHints.slice(0, 2).join('；')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 机器人前置相机真实拍照缩略图 */}
                    {capturedPhotos.length > 0 && (
                      <div className="rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-[#0F172A]">
                            <Camera className="h-4 w-4 text-[#EA5B18]" />
                            机器人拍到的照片
                          </span>
                          <span className="text-[11px] font-semibold text-[#475569]">{capturedPhotos.length} 张 · 点击放大</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {capturedPhotos.slice(0, 3).map((ph, idx) => (
                            <button
                              key={idx}
                              type="button"
                              disabled={!ph.url}
                              onClick={() => ph.url && setLightboxPhoto({ label: ph.label, t: ph.t, url: ph.url })}
                              className="group relative overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#EFF3F8] text-left transition hover:border-[#0E3386] cursor-pointer"
                            >
                              {ph.url ? (
                                <>
                                  <img src={ph.url} alt={ph.label} className="h-16 w-full object-cover transition group-hover:scale-105" />
                                  <span className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition group-hover:opacity-100">
                                    <ZoomIn className="h-3.5 w-3.5" />
                                  </span>
                                </>
                              ) : (
                                <div className="flex h-16 items-center justify-center text-xs text-[#475569]">相机画面</div>
                              )}
                              <div className="truncate bg-white px-2 py-1 text-center text-xs font-semibold text-[#0F172A]">
                                {ph.label} ({ph.t}s)
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 尝试记录对比表 */}
                    {compareRuns.length > 0 && (
                      <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white">
                        <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2">
                          <span className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-[#0F172A]">
                            <Sliders className="h-4 w-4 text-[#0E3386]" />
                            {compareRuns.length} 次尝试对比
                          </span>
                          <span className="text-[11px] font-semibold text-[#9A3412]">
                            一次只改一个参数再对比 · 橙色为本次改动
                          </span>
                        </div>
                        <div className="max-h-[160px] overflow-y-auto">
                          <table className="w-full text-left text-[13.5px]">
                            <thead className="sticky top-0 z-10 bg-[#EFF3F8] text-[#334155]">
                              <tr>
                                <th className="px-3.5 py-1.5 font-bold">次数</th>
                                <th className="px-3.5 py-1.5 font-bold">结果</th>
                                <th className="px-3.5 py-1.5 font-bold">用时</th>
                                {paramKeys.map((pk) => (
                                  <th key={pk.name} className="px-3.5 py-1.5 font-bold">{pk.label}</th>
                                ))}
                                <th className="px-3 py-1.5 text-right font-bold">重放</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFF3F8]">
                              {[...compareRuns].reverse().map((run, idx) => {
                                const prev = idx > 0 ? [...compareRuns].reverse()[idx - 1] : null;
                                const absIdx = compareRuns.length - idx;
                                const isBest = bestRun?.run_id === run.run_id && run.outcome === 'completed';
                                return (
                                  <tr key={run.run_id} className="hover:bg-[#F8FAFC]">
                                    <td className="whitespace-nowrap px-3.5 py-1.5 font-semibold text-[#0F172A]">第 {absIdx} 次</td>
                                    <td className="px-3.5 py-1.5">
                                      <StatusPill tone={run.outcome === 'completed' ? 'green' : run.outcome === 'collision' ? 'red' : 'orange'}>
                                        {tOutcome(run.outcome)}
                                      </StatusPill>
                                    </td>
                                    <td className={`whitespace-nowrap px-3.5 py-1.5 ${isBest ? 'font-black text-[#236B46]' : 'font-semibold'}`}>
                                      {run.duration_s} 秒 {isBest ? '★' : ''}
                                    </td>
                                    {paramKeys.map((pk) => {
                                      const v = run.params?.[pk.name];
                                      const changed = prev !== null && prev.params?.[pk.name] !== v;
                                      return (
                                        <td
                                          key={pk.name}
                                          className={`whitespace-nowrap px-3.5 py-1.5 ${changed ? 'font-extrabold text-[#9A3412]' : 'text-[#0F172A]'}`}
                                        >
                                          {v !== undefined ? `${v} ${pk.unit}` : '—'}
                                        </td>
                                      );
                                    })}
                                    <td className="px-3 py-1.5 text-right">
                                      <button
                                        type="button"
                                        onClick={() => replaySpecificRun(run)}
                                        className="rounded-lg bg-[#EAEFFA] px-2 py-0.5 text-xs font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                                      >
                                        重放
                                      </button>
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

                  {/* 固定底栏：操作按钮永远清晰可见，绝不裁切 */}
                  <div className="yq-btn-group flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
                    <span className="hidden text-xs font-semibold text-[#475569] sm:inline">
                      建议每次仅调整一个参数，对比用时与安全性变化
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5 ml-auto">
                      <button
                        type="button"
                        onClick={() => {
                          const d = buildStudentReportData(latest);
                          if (d) void downloadStudentReportPng(d);
                        }}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl border-2 border-[#159957] bg-[#EDF9F2] px-4 text-sm font-bold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
                      >
                        <Download className="h-4 w-4" />
                        下载成果海报
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const d = buildStudentReportData(latest);
                          if (d) openPrintableStudentReport(d);
                        }}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl border-2 border-[#E2E8F0] bg-white px-4 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                      >
                        <Printer className="h-4 w-4" />
                        打印报告
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowResultModal(false)}
                        className="yq-btn-secondary h-11 min-w-[100px] rounded-xl px-4 text-sm font-bold cursor-pointer"
                      >
                        再试一次
                      </button>
                      {ctx.trained_replay && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowResultModal(false);
                            setReplayRunId(bestRun?.run_id ?? null);
                            setReplayTime(0);
                            setReplayPlaying(true);
                            setScreen('replay');
                          }}
                          className="h-11 min-w-[116px] rounded-xl border-2 border-[#0E3386] bg-[#EAEFFA] px-5 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                        >
                          看回放
                        </button>
                      )}
                      {!isPreview && !lockedBySubmit && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowResultModal(false);
                            setShowSubmitConfirm(true);
                          }}
                          className="h-11 min-w-[132px] rounded-xl bg-[#EA5B18] px-6 text-sm font-extrabold text-white shadow-xs hover:bg-[#D44D0F] cursor-pointer"
                        >
                          提交作品
                        </button>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* 统一「课程指南」三标签抽屉（不离开积木与 3D 视窗即可查目标、看原理、看安全） */}
      {showLessonDrawer && (() => {
        const lesson = ctx.task.meta.lesson;
        const steps = ctx.task.meta.steps ?? ['拼积木', '点运行', '看结果，再改一改'];
        const goalText = ctx.task.meta.summary ?? ctx.task.meta.objectives.join('，');
        return (
          <div
            className="yq-fade-in fixed inset-0 z-40 flex justify-end bg-[#0F172A]/35 backdrop-blur-[1px]"
            onClick={() => setShowLessonDrawer(false)}
          >
            <div
              className="flex h-full w-full max-w-md flex-col overflow-hidden border-l border-[#E2E8F0] bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 pt-4 pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {lesson && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                          {lesson.module_name}
                        </span>
                        <span className="rounded bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                          {lesson.tier_label}
                        </span>
                      </div>
                    )}
                    <h2 className="mt-1 truncate text-lg font-black text-[#0F172A]">课程指南 · {ctx.task.title}</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowLessonDrawer(false)}
                    aria-label="关闭课程指南"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* 3 个清晰标签 */}
                <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-[#EEF2F6] p-1">
                  {(
                    [
                      { id: 'mission', label: '任务目标' },
                      { id: 'principles', label: '看·想·动原理' },
                      { id: 'context', label: '情境与安全' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setGuideTab(t.id)}
                      className={`rounded-lg py-1.5 text-xs font-extrabold transition cursor-pointer ${
                        guideTab === t.id ? 'bg-white text-[#0E3386] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
                {guideTab === 'mission' && (
                  <>
                    <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F1F5FA]">
                      <div className="aspect-[340/185] w-full">
                        <SceneIllustration
                          sceneId={ctx.task.scene.scene_id}
                          modelId={ctx.task.robot.model_id}
                          anchors={ctx.task.scene.anchors}
                          goalAnchors={ctx.task.goal.anchors}
                        />
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#DCE6F7] bg-[#F5F8FF] p-4">
                      <div className="text-xs font-extrabold text-[#0E3386]">今日实训目标</div>
                      <p className="mt-1 text-base font-black text-[#0F172A]">{goalText}</p>
                    </div>
                    <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] px-4 py-3 text-xs">
                      <span className="font-extrabold text-[#9A3412]">安全红线：</span>
                      <span className="font-semibold text-[#334155]">{ctx.task.meta.safety}</span>
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-extrabold text-[#475569]">实训步骤</div>
                      {steps.map((st, idx) => (
                        <div key={idx} className="flex items-center gap-2.5 rounded-xl bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-bold text-[#0F172A]">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E3386] text-[11px] font-black text-white">
                            {idx + 1}
                          </span>
                          {st}
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {guideTab === 'principles' && lesson && (
                  <>
                    <div className="space-y-2">
                      <div className="text-xs font-extrabold text-[#475569]">看 · 想 · 动 · 反馈 闭环</div>
                      {[
                        { label: '看 · 感知', text: lesson.loop_breakdown.see, cls: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]' },
                        { label: '想 · 决策', text: lesson.loop_breakdown.think, cls: 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]' },
                        { label: '动 · 执行', text: lesson.loop_breakdown.act, cls: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
                        { label: '再看 · 反馈', text: lesson.loop_breakdown.feedback, cls: 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]' },
                      ].map((item) => (
                        <div key={item.label} className={`rounded-xl border px-3.5 py-2.5 ${item.cls}`}>
                          <div className="text-[11px] font-black">{item.label}</div>
                          <div className="mt-0.5 text-xs font-semibold text-[#1E293B]">{item.text}</div>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-2.5">
                      <div className="text-xs font-extrabold text-[#475569]">核心原理卡片</div>
                      {lesson.concepts.map((c, idx) => (
                        <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3.5">
                          <div className="text-sm font-black text-[#0F172A]">{c.title}</div>
                          <p className="mt-1 text-xs leading-relaxed text-[#334155]">{c.explain}</p>
                          {c.analogy && (
                            <p className="mt-1.5 rounded bg-[#FFF9F5] px-2.5 py-1 text-[11px] font-semibold text-[#9A3412]">
                              类比：{c.analogy}
                            </p>
                          )}
                          {c.subject_link && (
                            <div className="mt-1.5 text-[11px] font-bold text-[#0E3386]">课标衔接：{c.subject_link}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {guideTab === 'context' && lesson && (
                  <>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <div className="text-xs font-extrabold text-[#0E3386]">本课情境 · {lesson.story.title}</div>
                      <p className="mt-1.5 text-xs leading-relaxed font-medium text-[#334155]">{lesson.story.scene_hook}</p>
                      <p className="mt-2 rounded-lg bg-[#FFF3EC] px-3 py-2 text-xs font-extrabold text-[#9A3412]">
                        思考：{lesson.story.question}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 text-xs">
                      <div className="font-extrabold text-[#0F172A]">现实生活中的同款机器人</div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {lesson.real_world.cases.map((cs, i) => (
                          <span key={i} className="rounded-lg bg-[#F8FAFC] px-2.5 py-1 text-[11.5px] font-bold text-[#334155] ring-1 ring-[#E2E8F0]">
                            {cs}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-[#F4C4AC] bg-[#FFF9F5] p-4 text-xs">
                      <div className="font-extrabold text-[#9A3412]">伦理与安全边界</div>
                      <p className="mt-1.5 leading-relaxed font-semibold text-[#334155]">{lesson.real_world.safety_ethics}</p>
                      <p className="mt-2 text-[#64748B]">反思：{lesson.reflection}</p>
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowLessonDrawer(false);
                    setScreen('task_card');
                  }}
                  className="text-xs font-bold text-[#0E3386] hover:underline cursor-pointer"
                >
                  打开全屏导学卡（点读 / 打印）
                </button>
                <button
                  type="button"
                  onClick={() => setShowLessonDrawer(false)}
                  className="rounded-xl bg-[#0E3386] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-[#0B286B] cursor-pointer"
                >
                  继续实训
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 清空二次确认弹窗（ST-05） */}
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

      {/* 机器人相机照片放大预览（Lightbox） */}
      {lightboxPhoto && (
        <div
          className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
          onClick={() => setLightboxPhoto(null)}
        >
          <div className="yq-scale-in max-w-2xl overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxPhoto.url} alt={lightboxPhoto.label} className="max-h-[70vh] w-full object-contain bg-[#0F172A]" />
            <div className="flex items-center justify-between px-5 py-3">
              <span className="text-base font-extrabold text-[#0F172A]">
                📷 机器人前置相机 · {lightboxPhoto.label}（第 {lightboxPhoto.t} 秒）
              </span>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                className="yq-btn-secondary yq-btn-sm rounded-xl px-4 py-1.5 text-sm font-bold cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ST-13 全班暂停 / 单座锁定 / 肃静黑屏 / 键鼠锁定 / 电源指令遮罩 */}
      {(classPaused || seatLocked || blackScreen || inputLocked || powerNotice) && (
        <PauseOverlay
          seatLocked={seatLocked && !classPaused}
          blackScreen={blackScreen}
          blackScreenMessage={blackScreenMsg}
          inputLocked={inputLocked}
          powerNotice={powerNotice}
        />
      )}

      {/* 温和的退出座位二次确认（防止学生在课中误点返回直接跳回首页登录页） */}
      {showExitConfirm && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl">
            <h3 className="text-[22px] font-black text-[#0F172A]">要离开当前座位吗？</h3>
            <p className="mt-2 text-sm text-[#475569]">
              积木草稿已自动保存，退出后将回到选座页面。
            </p>
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="yq-btn-secondary student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                继续上课
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExitConfirm(false);
                  returnToStart();
                }}
                className="yq-btn-danger student-btn flex-1 rounded-2xl font-bold cursor-pointer"
              >
                退出座位
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 轻提示 Toast */}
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

const PauseOverlay: React.FC<{
  seatLocked?: boolean;
  blackScreen?: boolean;
  blackScreenMessage?: string;
  inputLocked?: boolean;
  powerNotice?: { mode: 'reboot' | 'shutdown'; delayS: number } | null;
}> = ({ seatLocked = false, blackScreen = false, blackScreenMessage = '', inputLocked = false, powerNotice = null }) => {
  if (blackScreen) {
    return (
      <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[#06090F] p-6 text-center text-white select-none">
        <h2 className="text-[40px] font-black tracking-wide sm:text-[48px]">
          {blackScreenMessage || '请抬头看老师 · 课堂肃静模式'}
        </h2>
        <p className="mt-4 text-base text-slate-400">
          {inputLocked ? '屏幕与键鼠均已锁定，教师解除后自动恢复' : '教师已开启肃静黑屏，解除后自动恢复当前画面'}
        </p>
        {powerNotice && (
          <div className="mt-6 rounded-2xl border border-rose-500/40 bg-rose-950/60 px-5 py-2.5 text-sm font-bold text-rose-200">
            系统提示：本机将在 {powerNotice.delayS} 秒后{powerNotice.mode === 'reboot' ? '重启' : '关机'}
          </div>
        )}
      </div>
    );
  }
  if (powerNotice && !seatLocked && !inputLocked) {
    return (
      <div className="fixed top-20 left-1/2 z-[65] -translate-x-1/2 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-6 py-3 text-center text-sm font-extrabold text-[#B91C1C] shadow-xl">
        收到教师端指令：本终端将在 {powerNotice.delayS} 秒后{powerNotice.mode === 'reboot' ? '重启' : '关机'}，请保存并等待
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0F172A]/92 p-6 text-center text-white backdrop-blur-sm select-none">
      <div className={`flex h-24 w-24 items-center justify-center rounded-full shadow-lg ${inputLocked || seatLocked ? 'bg-[#0E3386]' : 'bg-[#EA5B18]'}`}>
        {inputLocked || seatLocked ? <Lock className="h-12 w-12" /> : <Pause className="h-12 w-12" />}
      </div>
      <h2 className="mt-6 text-[44px] font-black tracking-wide">
        {inputLocked ? '键鼠已锁定 · 请专心听讲' : seatLocked ? '老师已锁定你的座位' : '请看老师'}
      </h2>
      <p className="mt-3 text-[20px] text-slate-300">
        {inputLocked
          ? '教师已暂停本机键盘与鼠标操作，解锁后立即恢复'
          : seatLocked
            ? '请先停下操作并专心听讲，老师解锁后会自动恢复画面'
            : '老师暂停了课堂，等老师恢复后会自动回到刚才的画面'}
      </p>
    </div>
  );
};
