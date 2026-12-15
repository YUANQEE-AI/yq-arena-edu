import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION,
  formatErrorMessage,
  programToPython,
  tOutcome,
  type DifficultyLevel,
  type ErrorCode,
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
  AlertCircle,
  AlertTriangle,
  Clock,
  StopCircle,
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
  PartyPopper,
} from 'lucide-react';
import { AppTopBar, SpeakButton, StatusPill } from '../../components/AppChrome';
import { AudioSettingsPopover } from '../../components/AudioSettingsPopover';
import { ToastBanner } from '../../components/ConfirmModal';
import { SceneIllustration } from '../../components/SceneIllustration';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SimViewport3D, type CameraMode, type SimViewportHandle } from '../../sim3d/SimViewport3D';
import { BlocklyEditor, type BlocklyEditorHandle } from '../../blockly/BlocklyEditor';
import {
  ApiError,
  apiRequest,
  getClientId,
  getServerBaseUrl,
  getSimulatedOffline,
  openClassroomWebSocket,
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
import { speakAuto, stopSpeaking } from '../../utils/tts';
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

type StudentScreen = 'start' | 'code_entry' | 'task_card' | 'workspace' | 'replay';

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
  unit_index: number;
  unit_total: number;
  level: DifficultyLevel;
  enable_python_view: boolean;
  weight_ranges: Record<string, { min: number; max: number; default: number }> | null;
  task: TaskDescription;
  scene: SceneDefinition;
  initial_program: Program;
  work: {
    program: Program;
    params: Record<string, number>;
    weights?: Record<string, number>;
    status: 'editing' | 'submitted' | 'returned' | 'pending_sync';
    saved_at: string;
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
}> = ({ onGoHome, preview }) => {
  const isPreview = Boolean(preview);

  const [screen, setScreen] = useState<StudentScreen>(isPreview ? 'task_card' : 'start');
  const [simSeatMac, setSimSeatMac] = useState('00:1A:2B:07:01:07'); // 默认 07 号座（张同学、李同学，对应线框图 W01）
  const [simMacManual, setSimMacManual] = useState(false);
  const [seatCapacity, setSeatCapacity] = useState(20);
  const [identify, setIdentify] = useState<SeatIdentifyResp | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  // W01 班级码进入（纯触控大数字键盘，零键盘输入 ST-02）
  const [classCodeInput, setClassCodeInput] = useState('');
  const [pickedSeat, setPickedSeat] = useState<number>(7);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeConflictSeat, setCodeConflictSeat] = useState<number | null>(null);
  const [lockCountdown, setLockCountdown] = useState(0);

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

  // 拉取授权机位上限（支持 20 / 40 座扩容）
  useEffect(() => {
    if (isPreview) return;
    void apiRequest<{ seat_capacity?: number }>('/api/v1/discovery')
      .then((d) => {
        if (typeof d.seat_capacity === 'number' && d.seat_capacity >= 1) {
          setSeatCapacity(Math.min(40, Math.max(20, d.seat_capacity)));
        }
      })
      .catch(() => {});
  }, [isPreview]);

  // 自动机位识别（IF-02 / ST-01）：Electron 真机优先真实 MAC，演示模式支持手动下拉覆盖
  const refreshIdentify = useCallback(async (mac: string, manualOverride = false) => {
    if (isPreview) return;
    setStartError(null);
    try {
      const desktop = (window as unknown as { yqDesktop?: { getMacAddress: () => Promise<string | null> } }).yqDesktop;
      const realMac = desktop ? await desktop.getMacAddress() : null;
      const useMac = (manualOverride ? mac : realMac || mac) || '00:1A:2B:07:01:07';
      const reportedVer = useMac.toUpperCase() === '00:1A:2B:07:01:12' ? '1.0.2' : APP_VERSION;
      const resp = await apiRequest<SeatIdentifyResp & { ok: boolean }>('/api/v1/seats/identify', {
        method: 'POST',
        body: { mac_address: useMac, client_version: reportedVer },
      });
      setIdentify(resp);
      if (resp.seat_no) setPickedSeat(resp.seat_no);
    } catch {
      setIdentify(null);
      setStartError(formatErrorMessage('E101', 'student'));
    }
  }, [isPreview]);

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
    setHelpActive(data.help_active);
    setRecentRuns(data.recent_runs);
    setSimResult(null);
    setIsPlaying(false);
    setIsPausedRun(false);
    setPlayTime(0);
    setShowResultModal(false);
    setShowPython(false);
    setCapturedPhotos([]);
    setCodeConflictSeat(null);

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

    if (jumpToTaskCard) setScreen('task_card');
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
          client_version: opts.seatNo === 18 ? '1.0.2' : APP_VERSION,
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
          showToast('作品已提交！', 'ok');
          speakAuto('作品交好啦，你真棒', { delayMs: 220 });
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

  // 每 30 秒自动保存（ST-12）
  const latestProgRef = useRef(program);
  latestProgRef.current = program;
  const latestParamsRef = useRef(params);
  latestParamsRef.current = params;
  useEffect(() => {
    if (isPreview || !ctx || screen === 'start' || screen === 'code_entry' || workStatus === 'submitted') return;
    const id = window.setInterval(() => {
      void persistWork(latestProgRef.current, latestParamsRef.current, false);
    }, 30000);
    return () => clearInterval(id);
  }, [isPreview, ctx, screen, workStatus, persistWork]);

  // 订阅 WebSocket 实时课堂事件（IF-05：开课、下发、暂停、复位、清空、下课、退回、求助熄灯）
  const persistWorkRef = useRef(persistWork);
  persistWorkRef.current = persistWork;
  const joinSeatRef = useRef(joinSeat);
  joinSeatRef.current = joinSeat;
  const flushQueueRef = useRef(flushOfflineQueue);
  flushQueueRef.current = flushOfflineQueue;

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
      clientVersion: ctx.seat_no === 18 ? '1.0.2' : APP_VERSION,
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
        } else if (ev === 'session_ended') {
          setIsPlaying(false);
          setWorkStatus('submitted');
          setLastSavedText('下课自动提交');
          showToast('下课啦，作品已自动提交', 'ok');
        } else if (ev === 'work_returned' && Number(msg.seat_no) === curCtx.seat_no) {
          setWorkStatus('returned');
          setLastSavedText('老师已退回，可继续修改');
          showToast('老师退回了作品，可以继续改一改', 'info');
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
    const sid = ctx?.session_id ?? identify?.active_session?.session_id;
    const sno = ctx?.seat_no ?? identify?.seat_no;
    if (!sid || !sno) {
      showToast('已举手，请等老师过来', 'info');
      return;
    }
    try {
      await apiRequest('/api/v1/student/help', {
        method: 'POST',
        body: { session_id: sid, seat_no: sno, active: next },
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
      if (curT >= totalT) {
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

  const pythonCode = useMemo(() => programToPython(program, params), [program, params]);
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
            <label className="flex items-center gap-1.5 text-xs text-[#5B5F63]">
              <span>模拟机位:</span>
              <Select
                value={simSeatMac}
                onValueChange={(next) => {
                  setSimMacManual(true);
                  setSimSeatMac(next);
                }}
              >
                <SelectTrigger className="rounded-md border border-[#E2E3DD] bg-white px-2 py-1 text-xs text-[#141414]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="00:1A:2B:07:01:07">07 号座（张同学 李同学）</SelectItem>
                  <SelectItem value="00:1A:2B:07:01:01">01 号座（王同学）</SelectItem>
                  <SelectItem value="00:1A:2B:07:01:02">02 号座（赵同学 钱同学）</SelectItem>
                  <SelectItem value="00:1A:2B:07:01:05">05 号座（吴同学）</SelectItem>
                  <SelectItem value="00:1A:2B:07:01:12">18 号座（旧版软件）</SelectItem>
                  <SelectItem value="00:1A:2B:07:01:13">19 号座（空座位）</SelectItem>
                  <SelectItem value="FF:FF:FF:00:00:99">未登记电脑（需班级码）</SelectItem>
                </SelectContent>
              </Select>
            </label>
          }
        />

        <div className="relative flex flex-1 flex-col items-center justify-center p-6">
          {/* 右上角举手求助（线框图 W01） */}
          <button
            type="button"
            onClick={() => void toggleHelp()}
            className={`student-btn absolute top-6 right-6 inline-flex items-center gap-2 rounded-2xl px-6 font-bold transition cursor-pointer ${
              helpActive
                ? 'border-2 border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                : 'yq-btn-secondary'
            }`}
          >
            <Hand className="h-5 w-5" />
            {helpActive ? '已举手' : '举手求助'}
          </button>

          {/* 居中开始卡片 */}
          <div className="w-full max-w-[560px] rounded-[28px] border border-white bg-white px-10 py-14 text-center shadow-[0_26px_64px_-32px_rgba(20,20,20,0.26),0_2px_6px_-2px_rgba(20,20,20,0.05),0_0_0_1px_#E2E3DD]">
            {activeSes ? (
              <>
                <div className="text-[20px] font-semibold text-[#5B5F63]">
                  {activeSes.plan_title} · {activeSes.unit_title}
                </div>
                <div className="mt-5 text-[58px] font-black leading-none tracking-tight text-[#141414]">
                  {seatNumStr} 号座位
                </div>
                {activeSes.has_students ? (
                  <>
                    <div className="mt-6 flex items-center justify-center gap-6 text-[28px] font-bold text-[#141414]">
                      {activeSes.display_names.map((n, i) => (
                        <span key={i}>{n}</span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => identify?.seat_no && void joinSeat({ seatNo: identify.seat_no })}
                      className="mt-9 inline-flex min-h-[64px] w-full max-w-[300px] items-center justify-center rounded-2xl bg-[#EA5B18] px-10 text-[24px] font-extrabold text-white shadow-md transition hover:bg-[#D44D0F] active:scale-[0.98] cursor-pointer"
                    >
                      是我，开始
                    </button>
                    <p className="mt-5 text-[18px] text-[#5B5F63]">
                      不是我？请举手告诉老师
                    </p>
                  </>
                ) : (
                  <div className="mt-8 rounded-2xl border-2 border-[#EA5B18]/50 bg-[#FFF3EC] p-5">
                    <div className="text-[22px] font-bold text-[#9A3412]">
                      {formatErrorMessage('E105', 'student')}
                    </div>
                    <div className="mt-1 text-base text-[#7C2D12]">本座位暂未安排学生，请举手告诉老师</div>
                  </div>
                )}
              </>
            ) : identify && !identify.registered ? (
              <>
                <div className="text-[28px] font-extrabold text-[#141414]">这台电脑还没登记座位</div>
                <p className="mt-3 text-[19px] text-[#5B5F63]">请点下面按钮，用老师给的 4 位数字进入</p>
                <button
                  type="button"
                  onClick={() => {
                    setClassCodeInput('');
                    setCodeError(null);
                    setCodeConflictSeat(null);
                    setScreen('code_entry');
                  }}
                  className="mt-8 inline-flex min-h-[60px] items-center justify-center rounded-2xl bg-[#EA5B18] px-10 text-[22px] font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                >
                  用班级码进入
                </button>
              </>
            ) : (
              <>
                <div className="text-[44px] font-black text-[#141414]">{seatNumStr} 号座位</div>
                <p className="mt-4 text-[20px] font-semibold text-[#5B5F63]">
                  {startError || '等老师开课后，这里会自动出现开始按钮'}
                </p>
                <button
                  type="button"
                  onClick={() => void refreshIdentify(simSeatMac, simMacManual)}
                  className="student-btn mt-7 rounded-2xl border-2 border-[#E2E3DD] bg-[#F1F2EE] px-7 font-bold text-[#141414] hover:bg-[#F0F1EC] cursor-pointer"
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

          {/* 右下角用班级码进入（线框图 W01） */}
          <button
            type="button"
            onClick={() => {
              setClassCodeInput('');
              setCodeError(null);
              setScreen('code_entry');
            }}
            className="student-btn absolute right-6 bottom-6 rounded-2xl border-2 border-[#E2E3DD] bg-white px-6 font-bold text-[#334155] hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
          >
            用班级码进入
          </button>
        </div>
      </div>
    );
  }

  // ============================================================================
  // 页面 1B：班级码进入（ST-02：大号触控数字键盘 + 座位号大面板，零键盘输入）
  // ============================================================================
  if (screen === 'code_entry') {
    const pressDigit = (d: string) => {
      if (classCodeInput.length >= 4 || lockCountdown > 0) return;
      playTapSound();
      setCodeError(null);
      setClassCodeInput((prev) => prev + d);
    };
    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel="学生端 · 班级码进入"
          onGoHome={() => setScreen('start')}
          rightSlot={<AudioSettingsPopover />}
        />
        <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center p-6">
          <div className="grid w-full gap-6 rounded-[28px] border border-white bg-white p-7 yq-auth-shell md:grid-cols-2">
            {/* 左：4 位数字键盘 */}
            <div>
              <h2 className="text-[24px] font-extrabold text-[#141414]">1. 点老师给的 4 位数字</h2>
              <div className="mt-4 flex gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`flex h-16 flex-1 items-center justify-center rounded-2xl border-2 text-[32px] font-black ${
                      classCodeInput[i]
                        ? 'border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                        : 'border-[#E2E3DD] bg-[#FBFAF7] text-[#94A3B8]'
                    }`}
                  >
                    {classCodeInput[i] ?? '·'}
                  </div>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => pressDigit(d)}
                    disabled={lockCountdown > 0}
                    className="h-14 rounded-2xl border-2 border-[#E2E3DD] bg-[#FBFAF7] text-[24px] font-extrabold text-[#141414] hover:border-[#0E3386] hover:bg-[#EAEFFA] active:scale-95 disabled:opacity-40 cursor-pointer"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setClassCodeInput('')}
                  className="h-14 rounded-2xl border-2 border-[#E2E3DD] bg-[#F2F3EF] text-[18px] font-bold text-[#334155] hover:bg-[#E2DFD5] cursor-pointer"
                >
                  重输
                </button>
                <button
                  type="button"
                  onClick={() => pressDigit('0')}
                  disabled={lockCountdown > 0}
                  className="h-14 rounded-2xl border-2 border-[#E2E3DD] bg-[#FBFAF7] text-[24px] font-extrabold text-[#141414] hover:border-[#0E3386] hover:bg-[#EAEFFA] cursor-pointer"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setClassCodeInput((s) => s.slice(0, -1))}
                  className="flex h-14 items-center justify-center rounded-2xl border-2 border-[#E2E3DD] bg-[#F2F3EF] text-[#334155] hover:bg-[#E2DFD5] cursor-pointer"
                  aria-label="退格"
                >
                  <Delete className="h-6 w-6" />
                </button>
              </div>
            </div>

            {/* 右：大号座位号选择面板（自动适配 20 / 40 座授权） */}
            <div className="flex flex-col justify-between">
              <div>
                <h2 className="text-[24px] font-extrabold text-[#141414]">
                  2. 选你的座位号{seatCapacity > 20 ? `（共 ${seatCapacity} 座）` : ''}
                </h2>
                <div className={`mt-4 grid gap-2 ${seatCapacity > 20 ? 'max-h-[280px] overflow-y-auto grid-cols-5 pr-1' : 'grid-cols-5 gap-2.5'}`}>
                  {Array.from({ length: seatCapacity }, (_, i) => i + 1).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setPickedSeat(s);
                        setCodeError(null);
                        setCodeConflictSeat(null);
                      }}
                      className={`h-13 rounded-xl border-2 text-[20px] font-extrabold transition cursor-pointer ${
                        pickedSeat === s
                          ? 'border-[#0E3386] bg-[#0E3386] text-white shadow-sm'
                          : 'border-[#E2E3DD] bg-[#FBFAF7] text-[#141414] hover:border-[#0E3386]'
                      }`}
                    >
                      {String(s).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-5 space-y-3">
                {codeError && (
                  <div className="rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-2.5 text-[17px] font-bold text-[#9A3412]">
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
                          是我换了电脑，接管 {String(pickedSeat).padStart(2, '0')} 号座
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div className="yq-btn-group flex gap-3">
                  <button
                    type="button"
                    onClick={() => setScreen('start')}
                    className="yq-btn-secondary student-btn flex-1 rounded-2xl border-2 border-[#E2E3DD] font-bold text-[#334155] hover:bg-[#F2F3EF] cursor-pointer"
                  >
                    返回
                  </button>
                  <button
                    type="button"
                    disabled={classCodeInput.length !== 4 || lockCountdown > 0}
                    onClick={() => void joinSeat({ seatNo: pickedSeat, classCode: classCodeInput, forceReclaim: false })}
                    className="yq-btn-primary student-btn flex-[2] rounded-2xl bg-[#EA5B18] font-extrabold text-white hover:bg-[#D44D0F] disabled:opacity-40 cursor-pointer"
                  >
                    进入 {String(pickedSeat).padStart(2, '0')} 号座位
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!ctx) return null;

  // ============================================================================
  // 页面 2：W02 任务卡（ST-03，离线可用、每段可点读、支持打印）
  // ============================================================================
  if (screen === 'task_card') {
    const steps = ctx.task.meta.steps ?? ['拼积木', '点运行', '看结果，再改一改'];
    const goalText = ctx.task.meta.summary ?? ctx.task.meta.objectives.join('，');
    const fullRead = `任务：${ctx.task.title}。目标：${goalText}。步骤：${steps.map((s, i) => `第${i + 1}步，${s}`).join('。')}。安全规则：${ctx.task.meta.safety}。`;
    // 步骤主题图标 + 配色：拼积木(蓝) / 点运行(橙) / 看结果(绿)
    const stepVisuals = [
      { Icon: Code2, bg: '#EAEFFA', fg: '#0E3386' },
      { Icon: Play, bg: '#FFF3EC', fg: '#EA5B18' },
      { Icon: Trophy, bg: '#E9F5EE', fg: '#1D5C3B' },
    ];

    return (
      <div className="flex min-h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={isPreview ? '教师预览 · 任务卡' : `学生端 · ${String(ctx.seat_no).padStart(2, '0')} 号座`}
          subtitle={isPreview ? ctx.task.title : ctx.display_names.join(' ')}
          connected={wsConnected && !simOffline}
          onGoHome={isPreview ? onGoHome : returnToStart}
          rightSlot={<AudioSettingsPopover />}
        />

        <div className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center p-6">
          <div className="w-full overflow-hidden rounded-3xl border border-[#E2E3DD] bg-white shadow-[0_18px_60px_-30px_rgba(20,20,20,0.28)]">
            {/* 卡头：机器人吉祥物 + 任务标题 + 全篇点读 */}
            <div className="relative flex items-center justify-between gap-4 overflow-hidden border-b border-[#E2E9F7] bg-gradient-to-r from-[#EEF3FD] via-[#F7F9FE] to-[#FBFAF7] px-7 py-5 sm:px-9">
              {/* 童趣圆点纹理 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-60"
                style={{
                  backgroundImage: 'radial-gradient(#C5D6F5 1.3px, transparent 1.3px)',
                  backgroundSize: '20px 20px',
                  maskImage: 'linear-gradient(90deg, transparent, black 40%, transparent 90%)',
                }}
              />
              <div className="relative flex min-w-0 items-center gap-3.5">
                {/* 机器人吉祥物头像 */}
                <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2E5BD0] to-[#0E3386] shadow-[0_6px_14px_-6px_rgba(14,51,134,0.65)] ring-[3px] ring-white">
                  <Bot className="h-8 w-8 text-white" strokeWidth={2.2} />
                  <Sparkles className="absolute -right-1.5 -top-1.5 h-4 w-4 text-[#EA5B18]" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="shrink-0 rounded-lg bg-[#0E3386] px-2.5 py-0.5 text-xs font-bold tracking-wide text-white">
                      任务
                    </span>
                    <h1 className="truncate text-[26px] font-black leading-tight text-[#141414]">
                      {ctx.task.title}
                    </h1>
                  </div>
                  <p className="mt-1 flex items-center gap-1 truncate text-[13px] font-semibold text-[#0E3386]">
                    <Rocket className="h-3.5 w-3.5 shrink-0 text-[#EA5B18]" />
                    小Q机器人陪你一起完成挑战，出发吧！
                  </p>
                </div>
              </div>
              <SpeakButton text={fullRead} label="全篇点读" audioUrl={ctx.task.assets.tts_audio} className="relative shrink-0" />
            </div>

            {/* 主体：左插图 / 右目标步骤 */}
            <div className="grid gap-8 px-7 py-7 sm:px-9 md:grid-cols-12">
              {/* 左：任务插图 */}
              <div className="flex flex-col gap-4 md:col-span-5">
                <div className="relative aspect-[16/11] w-full overflow-hidden rounded-2xl border border-[#E2E3DD] bg-[#F2F3EF]">
                  <SceneIllustration
                    sceneId={ctx.task.scene.scene_id}
                    modelId={ctx.task.robot.model_id}
                    anchors={ctx.task.scene.anchors}
                    goalAnchors={ctx.task.goal.anchors}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F7F6F2] px-3.5 py-2.5">
                  <span className="truncate text-sm font-semibold text-[#5B5F63]">
                    {ctx.scene.name} · 第 {ctx.level} 档
                  </span>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-semibold text-[#0E3386] transition hover:bg-[#EAEFFA] cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    打印任务卡
                  </button>
                </div>
              </div>

              {/* 右：目标 + 步骤 */}
              <div className="flex flex-col gap-6 md:col-span-7">
                {/* 目标 */}
                <div className="rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-5">
                  <div className="mb-2.5 flex items-center justify-between gap-3">
                    <span className="inline-flex items-center rounded-full bg-[#0E3386] px-3 py-0.5 text-sm font-bold text-white">
                      目标
                    </span>
                    <SpeakButton text={`目标：${goalText}`} label="点读" size="sm" />
                  </div>
                  <p className="text-[19px] font-semibold leading-relaxed text-[#141414]">
                    {goalText}
                  </p>
                </div>

                {/* 步骤 */}
                <div className="space-y-2.5">
                  {steps.map((st, idx) => {
                    const visual = stepVisuals[idx % stepVisuals.length];
                    const StepIcon = visual.Icon;
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E3DD] bg-white px-3.5 py-2.5 transition hover:border-[#C5D6F5] hover:bg-[#F7F9FE]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {/* 数字序号在最前：实心彩色圆 */}
                          <span
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[17px] font-black text-white shadow-sm"
                            style={{ backgroundColor: visual.fg }}
                          >
                            {idx + 1}
                          </span>
                          {/* 主题图标作为辅助点缀 */}
                          <StepIcon
                            className="h-5 w-5 shrink-0"
                            style={{ color: visual.fg }}
                            strokeWidth={2.3}
                          />
                          <span className="truncate text-[18px] font-bold text-[#141414]">{st}</span>
                        </div>
                        <SpeakButton text={`第${idx + 1}步，${st}`} label="读" size="sm" />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 安全规则警示条 */}
            <div className="mx-7 mb-7 flex items-center justify-between gap-4 rounded-2xl border-2 border-[#EA5B18] bg-[#FFF3EC] px-5 py-4 sm:mx-9">
              <div className="flex min-w-0 items-center gap-3 text-[19px] font-bold text-[#9A3412]">
                <AlertTriangle className="h-6 w-6 shrink-0 text-[#EA5B18]" />
                <span>安全规则　{ctx.task.meta.safety}</span>
              </div>
              <SpeakButton text={`安全规则：${ctx.task.meta.safety}`} label="点读" size="sm" />
            </div>

            {/* 页脚：确认按钮 */}
            <div className="no-print flex items-center justify-center gap-4 border-t border-[#EDEAE2] bg-[#FBFAF7] px-7 py-5">
              <Sparkles className="hidden h-5 w-5 text-[#F5A623] sm:block" />
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  setScreen('workspace');
                }}
                className="inline-flex min-h-[60px] min-w-[260px] items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-b from-[#F5752F] to-[#EA5B18] px-12 text-[22px] font-extrabold text-white shadow-[0_10px_24px_-10px_rgba(234,91,24,0.9)] transition hover:from-[#EA5B18] hover:to-[#D44D0F] cursor-pointer"
              >
                <Rocket className="h-6 w-6" />
                我看懂了，出发！
              </button>
              <Sparkles className="hidden h-5 w-5 text-[#F5A623] sm:block" />
            </div>
          </div>
        </div>

        {classPaused && <PauseOverlay />}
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
          onGoHome={() => setScreen('workspace')}
        />

        <div className="flex flex-1 flex-col gap-4 overflow-hidden p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[26px] font-black text-[#141414]">
              看回放　训练好的结果和我的结果
            </h1>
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
                  <SelectTrigger className="student-btn rounded-xl border-2 border-[#E2E3DD] bg-white px-4 font-bold text-[#141414]">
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
                onClick={() => setScreen('workspace')}
                className="yq-btn-primary student-btn rounded-xl bg-[#252C34] px-6 font-bold text-white hover:bg-[#EA5B18] cursor-pointer"
              >
                返回编辑区
              </button>
            </div>
          </div>

          {/* 左右双 3D 同步视窗 */}
          <div className="grid flex-1 min-h-0 gap-4 md:grid-cols-2">
            <div className="flex flex-col rounded-2xl border-2 border-[#E2E3DD] bg-white p-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[19px] font-extrabold text-[#0E3386]">训练好的结果</span>
                <span className="text-sm text-[#5B5F63]">完整仿真参考轨迹</span>
              </div>
              <div className="flex-1 min-h-0">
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
              </div>
            </div>

            <div className="flex flex-col rounded-2xl border-2 border-[#0E3386]/40 bg-white p-3">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[19px] font-extrabold text-[#141414]">
                  我的结果{myIdx > 0 ? `（第 ${myIdx} 次）` : ''}
                </span>
                <span className="text-sm text-[#5B5F63]">
                  {selectedReplayRun ? `${tOutcome(selectedReplayRun.outcome)} · ${selectedReplayRun.duration_s} 秒` : '还没有运行记录'}
                </span>
              </div>
              <div className="flex-1 min-h-0">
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
              </div>
            </div>
          </div>

          {/* 统一同步播放进度条 */}
          <div className="flex items-center gap-4 rounded-2xl border-2 border-[#E2E3DD] bg-white px-5 py-3">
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
            <span className="shrink-0 whitespace-nowrap text-right font-mono text-[18px] font-bold text-[#141414]">
              {formatClock(replayTime)} / {formatClock(maxReplayDuration)}
            </span>
          </div>

          {/* 底部 3 个指标对比卡（线框图 W05） */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-[#E2E3DD] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#5B5F63]">用时</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#141414]">
                <span className="whitespace-nowrap text-[#0E3386]">训练好的 {trained?.duration_s ?? '--'} 秒</span>
                <span className="whitespace-nowrap">我的 {selectedReplayRun?.duration_s ?? '--'} 秒</span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E3DD] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#5B5F63]">碰撞</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#141414]">
                <span className="whitespace-nowrap text-[#0E3386]">训练好的 {trained?.collisions ?? 0} 次</span>
                <span className="whitespace-nowrap">我的 {selectedReplayRun?.outcome === 'collision' ? 1 : 0} 次</span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E3DD] bg-white px-5 py-3.5">
              <div className="text-base font-bold text-[#5B5F63]">拍照</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[18px] font-extrabold text-[#141414]">
                <span className="whitespace-nowrap text-[#0E3386]">训练好的 {trained?.photos ?? 0} 张</span>
                <span className="whitespace-nowrap">我的 {selectedReplayRun?.photos_count ?? 0} 张</span>
              </div>
            </div>
          </div>
        </div>
        {classPaused && <PauseOverlay />}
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
        onGoHome={onGoHome}
        rightSlot={
          <div className="flex items-center gap-2">
            <AudioSettingsPopover />
            {!isPreview && (
              <button
                type="button"
                onClick={toggleSimulatedOffline}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold ring-1 transition cursor-pointer ${
                  simOffline
                    ? 'bg-[#FFF3EC] text-[#9A3412] ring-[#F4C4AC]'
                    : 'bg-[#F2F3EF] text-[#5B5F63] ring-[#E2E3DD] hover:bg-[#EAEBE5]'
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

      {/* 版本不一致提示条（E501） */}
      {ctx.version_mismatch && (
        <div className="flex items-center justify-center gap-2 bg-[#FFF3EC] border-b border-[#F4C4AC] px-4 py-1.5 text-sm font-bold text-[#9A3412]">
          <AlertTriangle className="h-4 w-4" />
          <span>{formatErrorMessage('E501', 'student')}（本机软件版本需要更新）</span>
        </div>
      )}

      {/* 顶部任务动作栏（对应线框图 W03） */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E2E3DD]/70 bg-white/75 px-5 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="truncate text-[25px] font-black tracking-tight text-[#141414]">
            {ctx.task.title}
          </h1>
          <StatusPill tone={lockedBySubmit ? 'green' : workStatus === 'returned' ? 'orange' : 'blue'}>
            {lockedBySubmit ? '已提交' : workStatus === 'returned' ? '老师已退回' : workStatus === 'pending_sync' ? '暂存本机' : '编辑中'}
          </StatusPill>
          {isPreview && preview?.referenceProgram && (
            <button
              type="button"
              onClick={() => editorRef.current?.loadProgram(preview.referenceProgram!)}
              className="rounded-xl border border-[#0E3386] bg-[#EAEFFA] px-3 py-1.5 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
            >
              载入参考程序
            </button>
          )}
        </div>

        <div className="yq-btn-group flex items-center gap-3">
          {ctx.enable_python_view && (
            <button
              type="button"
              onClick={() => setShowPython((v) => !v)}
              className={`yq-seg yq-seg-box student-btn inline-flex items-center gap-2 rounded-xl border-2 px-4 font-bold transition cursor-pointer ${
                showPython
                  ? 'yq-seg-active border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                  : 'border-[#E2E3DD] bg-white text-[#141414] hover:bg-[#F2F3EF]'
              }`}
            >
              <Code2 className="h-5 w-5" />
              Python
            </button>
          )}
          {ctx.level === 4 && (
            <button
              type="button"
              onClick={() => setShowWeights((v) => !v)}
              className={`yq-seg yq-seg-box student-btn inline-flex items-center gap-2 rounded-xl border-2 px-4 font-bold transition cursor-pointer ${
                showWeights
                  ? 'yq-seg-active border-[#0E3386] bg-[#EAEFFA] text-[#0E3386]'
                  : 'border-[#E2E3DD] bg-white text-[#141414] hover:bg-[#F2F3EF]'
              }`}
            >
              <Scale className="h-5 w-5" />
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
              className="yq-btn-secondary student-btn inline-flex items-center gap-2 rounded-xl border-2 border-[#E2E3DD] bg-white px-4 font-bold text-[#141414] hover:bg-[#F2F3EF] cursor-pointer"
            >
              <Film className="h-5 w-5" />
              看回放
            </button>
          )}
          <button
            type="button"
            onClick={() => setScreen('task_card')}
            className="yq-btn-secondary student-btn inline-flex items-center gap-2 rounded-xl border-2 border-[#E2E3DD] bg-white px-5 font-bold text-[#141414] hover:bg-[#F2F3EF] cursor-pointer"
          >
            <BookOpen className="h-5 w-5" />
            任务卡
          </button>
          <button
            type="button"
            onClick={() => void toggleHelp()}
            className={`yq-btn-secondary student-btn inline-flex items-center gap-2 rounded-xl border-2 px-5 font-bold transition cursor-pointer ${
              helpActive
                ? 'yq-seg-active border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                : 'border-[#E2E3DD] bg-white text-[#141414] hover:bg-[#F2F3EF]'
            }`}
          >
            <Hand className="h-5 w-5" />
            {helpActive ? '已举手' : '举手求助'}
          </button>
          {!isPreview && (
            <button
              type="button"
              disabled={lockedBySubmit}
              onClick={() => setShowSubmitConfirm(true)}
              className="yq-btn-primary student-btn inline-flex items-center gap-2 rounded-xl bg-[#252C34] px-6 font-extrabold text-white transition hover:bg-[#EA5B18] disabled:bg-[#236B46] disabled:opacity-90 cursor-pointer"
            >
              <Send className="h-5 w-5" />
              {lockedBySubmit ? '已提交' : '提交作品'}
            </button>
          )}
        </div>
      </div>

      {/* 主体可拖拽双栏区：左 积木工具箱+Blockly 编辑区，右 3D 视窗+单行运行控制+参数滑块 */}
      <div ref={splitContainerRef} className="flex flex-1 min-h-0 flex-col gap-2.5 p-3 md:flex-row md:gap-0">
        {/* 左侧：积木编辑区 + 撤销/重做/清空 */}
        <div
          className="flex flex-col gap-2.5 min-h-0 min-w-0 flex-1 md:flex-none"
          style={{ flexBasis: `${splitPct}%` }}
        >
          <div className="flex-1 min-h-0">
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
              onUndoRedoState={(u, r) => {
                setCanUndo(u);
                setCanRedo(r);
              }}
            />
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 yq-panel px-3 py-2">
            <div className="yq-btn-group flex items-center gap-2.5">
              <button
                type="button"
                disabled={!canUndo || lockedBySubmit}
                onClick={() => editorRef.current?.undo()}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 rounded-xl border-2 border-[#E2E3DD] bg-[#FBFAF7] px-3.5 font-bold text-[#141414] hover:bg-[#F2F3EF] disabled:opacity-40 cursor-pointer"
                title="撤销 (Ctrl/Cmd+Z)"
              >
                <Undo2 className="h-5 w-5" />
                撤销
              </button>
              <button
                type="button"
                disabled={!canRedo || lockedBySubmit}
                onClick={() => editorRef.current?.redo()}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 rounded-xl border-2 border-[#E2E3DD] bg-[#FBFAF7] px-3.5 font-bold text-[#141414] hover:bg-[#F2F3EF] disabled:opacity-40 cursor-pointer"
                title="重做 (Ctrl/Cmd+Shift+Z)"
              >
                <Redo2 className="h-5 w-5" />
                重做
              </button>
              <button
                type="button"
                disabled={lockedBySubmit}
                onClick={() => setShowClearConfirm(true)}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 rounded-xl border-2 border-[#E2E3DD] bg-[#FBFAF7] px-3.5 font-bold text-[#334155] hover:border-[#EA5B18] hover:text-[#9A3412] disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-5 w-5" />
                清空
              </button>
            </div>
            <span className="hidden sm:inline whitespace-nowrap text-sm font-semibold text-[#5B5F63]">
              共 {totalBlockCount} 块积木
            </span>
          </div>
        </div>

        {/* 可拖拽分栏手柄（双击恢复默认比例） */}
        <div
          onPointerDown={startSplitDrag}
          onDoubleClick={() => setSplitPct(51)}
          title="左右拖拽调整编辑区与 3D 视窗宽度（双击恢复默认）"
          className="group hidden md:flex w-3 shrink-0 cursor-col-resize items-center justify-center"
        >
          <div className="h-12 w-1 rounded-full bg-[#D5D7D0] transition group-hover:h-20 group-hover:bg-[#0E3386]" />
        </div>

        {/* 右侧：3D 仿真视窗（或 P1 Python 对照 W06）+ 单行运行控制 + 开放参数滑块 */}
        <div className="flex flex-1 min-h-0 min-w-0 flex-col gap-2.5">
          <div className={`grid flex-1 min-h-0 gap-2.5 ${showPython ? 'grid-rows-2' : 'grid-rows-1'}`}>
            <div className="min-h-0">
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
            </div>

            {/* W06 Python 代码对照视图 */}
            {showPython && (
              <div className="flex flex-col overflow-hidden rounded-2xl border border-[#16202A] bg-[#16202A] text-slate-100 shadow-sm">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
                  <span className="text-sm font-bold">Python 代码对照</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-[#141414]">
                    教师已开启
                  </span>
                </div>
                <pre className="flex-1 overflow-auto p-4 font-mono text-[15px] leading-relaxed text-emerald-200 select-text">
                  {pythonCode}
                </pre>
              </div>
            )}
          </div>

          {/* 紧凑单行运行控制栏（释放更多 3D 视窗纵向空间，保持按钮 ≥ 48px） */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 yq-panel px-3 py-2">
            <div className="yq-btn-group flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRun()}
                disabled={isPlaying && !isPausedRun}
                className="yq-btn-primary student-btn inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#EA5B18] px-5 font-extrabold text-white shadow-xs transition hover:bg-[#D44D0F] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
              >
                <Play className="h-5 w-5 fill-current" />
                {isPlaying && isPausedRun ? '继续' : '运行'}
              </button>
              <button
                type="button"
                disabled={!isPlaying || isPausedRun}
                onClick={() => setIsPausedRun(true)}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border-2 border-[#E2E3DD] bg-white px-3.5 font-bold text-[#141414] hover:bg-[#F2F3EF] disabled:opacity-40 cursor-pointer"
              >
                <Pause className="h-4.5 w-4.5" />
                暂停
              </button>
              <button
                type="button"
                onClick={() => {
                  const wasRunning = isPlaying;
                  setIsPlaying(false);
                  setIsPausedRun(false);
                  setPlayTime(0);
                  setSimResult(null);
                  setActiveOverlayLabel(null);
                  wsRef.current?.send({ type: 'running_state', running: false });
                  if (wasRunning) showToast(formatErrorMessage('E207', 'student'), 'info');
                }}
                className="yq-btn-secondary student-btn inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border-2 border-[#E2E3DD] bg-white px-3.5 font-bold text-[#141414] hover:bg-[#F2F3EF] cursor-pointer"
              >
                <RotateCcw className="h-4.5 w-4.5" />
                重置
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-full border border-[#E2E3DD] bg-[#FBFAF7] p-0.5">
                {([1, 2, 4] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSpeedMult(m)}
                    className={`yq-seg yq-btn-sm min-h-[44px] min-w-[44px] rounded-full text-[15px] font-extrabold transition cursor-pointer ${
                      speedMult === m
                        ? 'yq-seg-active bg-[#252C34] text-white shadow-xs'
                        : 'text-[#334155] hover:bg-[#F2F3EF]'
                    }`}
                  >
                    {m}×
                  </button>
                ))}
              </div>
              {recentRuns.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowResultModal(true)}
                  className="yq-btn-secondary min-h-[48px] whitespace-nowrap rounded-xl border-2 border-[#0E3386]/30 bg-[#EAEFFA] px-3 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                >
                  对比({recentRuns.length})
                </button>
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
                        <div className="flex justify-between text-base font-bold text-[#141414]">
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
              <div className={`grid gap-5 ${ctx.task.params.length >= 2 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                {ctx.task.params.map((p) => {
                  const val = params[p.name] ?? p.default;
                  const unitCn = p.unit === 'm/s' ? '米/秒' : p.unit === 'm' ? '米' : p.unit === 'cm' ? '厘米' : p.unit;
                  const label =
                    p.label ??
                    (p.name === 'speed' ? '速度' : p.name === 'safety_distance' ? '安全距离' : p.name === 'grasp_height_cm' ? '抓取高度' : p.name);
                  return (
                    <div key={p.name}>
                      <div className="flex items-center justify-between text-[18px] font-bold text-[#141414]">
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
            ) : (
              <div className="text-center text-base text-[#5B5F63]">本节未开放额外参数滑块，直接拼积木运行即可。</div>
            )}
          </div>
        </div>
      </div>

      {/* W04 运行结果与最近三次对比弹窗（ST-08 / ST-09） */}
      {showResultModal && (
        <div className="yq-fade-in fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="本次运行结果"
            className="yq-scale-in max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border-2 border-[#E2E3DD] bg-white p-5 shadow-2xl"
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
              const IconComp =
                outcome === 'completed'
                  ? CheckCircle2
                  : outcome === 'collision'
                    ? AlertTriangle
                    : outcome === 'timeout'
                      ? Clock
                      : outcome === 'aborted'
                        ? StopCircle
                        : AlertCircle;
              const iconBg =
                outcome === 'completed'
                  ? 'bg-[#236B46] text-white'
                  : outcome === 'collision' || outcome === 'timeout'
                    ? 'bg-[#EA5B18] text-white'
                    : 'bg-[#0E3386] text-white';
              // 头部英雄区渐变（成功绿 / 异常橙 / 中性蓝）
              const heroGradient =
                outcome === 'completed'
                  ? 'from-[#1E7A4E] via-[#23885B] to-[#2E9E68]'
                  : outcome === 'collision' || outcome === 'timeout'
                    ? 'from-[#D44D0F] via-[#EA5B18] to-[#F5752F]'
                    : 'from-[#0E3386] via-[#1E4BA8] to-[#2E63C8]';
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

              return (
                <>
                  {/* 英雄头部：主次焦点——完成状态 + 用时大数字 + 机器人吉祥物 */}
                  <div className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${heroGradient} px-5 py-3.5 text-white shadow-[0_10px_30px_-12px_rgba(14,51,134,0.4)]`}>
                    {/* 童趣装饰：星芒 + 光斑 */}
                    <Sparkles className="pointer-events-none absolute right-20 top-3 h-4 w-4 text-white/40" />
                    <Sparkles className="pointer-events-none absolute right-4 top-12 h-3 w-3 text-white/30" />
                    <div className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-white/10" />

                    <div className="relative flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        {/* 机器人吉祥物 + 成功勾 */}
                        <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 ring-2 ring-white/40 backdrop-blur-sm">
                          <Bot className="h-6 w-6" strokeWidth={2.1} />
                          <span className={`absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full ring-2 ring-white ${iconBg}`}>
                            <IconComp className="h-3 w-3" />
                          </span>
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h2 className="text-[21px] font-black leading-tight">{headline}</h2>
                            {isNewBest && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-extrabold ring-1 ring-white/40">
                                <Trophy className="h-3 w-3" />
                                最好成绩
                              </span>
                            )}
                            {fasterDelta !== null && fasterDelta > 0.2 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-extrabold ring-1 ring-white/40">
                                <Sparkles className="h-2.5 w-2.5" />
                                比上次快 {fasterDelta} 秒
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-white/85">
                            {outcome === 'completed' ? '机器人小伙伴为你欢呼，任务完成啦！' : '机器人小伙伴和你一起再接再厉！'}
                          </div>
                        </div>
                      </div>
                      <div className="relative flex shrink-0 items-center gap-1.5">
                        <SpeakButton text={`${headline}，用时${dur}秒`} label="读" size="sm" />
                        <button
                          type="button"
                          onClick={() => setShowResultModal(false)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 text-white transition hover:bg-white/25 cursor-pointer"
                          aria-label="关闭"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* 核心数据条：用时为主，其余为辅 */}
                    <div className="relative mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/25 pt-2.5">
                      <div className="flex items-baseline gap-1">
                        <Clock className="h-4 w-4 text-white/80" />
                        <span className="text-xs font-semibold text-white/85">用时</span>
                        <span className="text-2xl font-black tabular-nums">{dur}</span>
                        <span className="text-sm font-bold text-white/85">秒</span>
                      </div>
                      <div className="flex items-center gap-1 rounded-lg bg-white/15 px-2 py-0.5 text-xs font-bold">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {outcome === 'collision' ? '发生碰撞' : '没有碰撞'}
                      </div>
                      {bestRun?.outcome === 'completed' && (
                        <div className="flex items-center gap-1 text-xs font-semibold text-white/90">
                          <Trophy className="h-3.5 w-3.5 text-amber-200" />
                          最好一次 {bestRun.duration_s} 秒
                        </div>
                      )}
                      {showScore && (
                        <div className="rounded-lg bg-white/20 px-2 py-0.5 text-xs font-extrabold">
                          自动得分 {score} 分（参考）
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 目标完成度：独立卡片 + 进度徽章 */}
                  {latest && (
                    <div className="mt-3 rounded-2xl border border-[#E2E3DD] bg-white px-4 py-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EAEFFA]">
                            <Target className="h-3.5 w-3.5 text-[#0E3386]" />
                          </span>
                          <h3 className="text-[15px] font-extrabold text-[#141414]">目标完成情况</h3>
                        </div>
                        <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${heroSoft}`}>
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
                                done ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#F2F3EF] text-[#616E7C]'
                              }`}
                            >
                              <span className={`flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] ${done ? 'bg-[#1D5C3B] text-white' : 'bg-white text-[#616E7C]'}`}>
                                {done ? '✓' : '○'}
                              </span>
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
                        <div className="mt-2 flex items-start gap-1.5 rounded-xl bg-[#FFF3EC] px-3 py-1.5 text-xs font-semibold text-[#9A3412]">
                          <PartyPopper className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          小提示：{latest.goalSummary.missingHints.slice(0, 2).join('；')}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 机器人前置相机真实拍照缩略图（支持点击放大预览） */}
                  {capturedPhotos.length > 0 && (
                    <div className="mt-3 rounded-2xl border border-[#E2E3DD] bg-white px-4 py-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#FFF3EC]">
                            <Camera className="h-3.5 w-3.5 text-[#EA5B18]" />
                          </span>
                          <h3 className="text-[15px] font-extrabold text-[#141414]">机器人拍到的照片</h3>
                        </div>
                        <span className="text-[11px] font-semibold text-[#5B5F63]">{capturedPhotos.length} 张 · 点击可放大</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {capturedPhotos.slice(0, 3).map((ph, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={!ph.url}
                            onClick={() => ph.url && setLightboxPhoto({ label: ph.label, t: ph.t, url: ph.url })}
                            className="group relative overflow-hidden rounded-xl border border-[#E2E3DD] bg-[#F2F3EF] text-left transition hover:border-[#0E3386] cursor-pointer"
                          >
                            {ph.url ? (
                              <>
                                <img src={ph.url} alt={ph.label} className="h-16 w-full object-cover transition group-hover:scale-105" />
                                <span className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition group-hover:opacity-100">
                                  <ZoomIn className="h-3.5 w-3.5" />
                                </span>
                              </>
                            ) : (
                              <div className="flex h-16 items-center justify-center text-xs text-[#5B5F63]">相机画面</div>
                            )}
                            <div className="truncate bg-white px-2 py-1 text-center text-xs font-semibold text-[#141414]">
                              {ph.label} ({ph.t}s)
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 全部运行并排对比表（ST-09，改过的参数橙色标出 — 线框图 W04） */}
                  {compareRuns.length > 0 && (
                    <div className="mt-3 overflow-hidden rounded-2xl border border-[#E2E3DD] bg-white">
                      <div className="flex items-center justify-between gap-2 border-b border-[#EDEAE2] bg-[#FBFAF7] px-4 py-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EAEFFA]">
                            <Sliders className="h-3.5 w-3.5 text-[#0E3386]" />
                          </span>
                          <h3 className="text-[15px] font-extrabold text-[#141414]">
                            {compareRuns.length} 次尝试对比
                          </h3>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9A3412]">
                          <Sparkles className="h-3 w-3" />
                          橙色为这次改的参数
                        </span>
                      </div>
                      <div className="max-h-[176px] overflow-y-auto">
                        <table className="w-full text-left text-[15px]">
                          <thead className="sticky top-0 z-10 bg-[#F2F3EF] text-[#334155]">
                            <tr>
                              <th className="px-4 py-1.5 font-bold">次数</th>
                              <th className="px-4 py-1.5 font-bold">结果</th>
                              <th className="px-4 py-1.5 font-bold">用时</th>
                              {paramKeys.map((pk) => (
                                <th key={pk.name} className="px-4 py-1.5 font-bold">{pk.label}</th>
                              ))}
                              <th className="px-3 py-1.5 text-right font-bold">重放</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F0F1EC]">
                          {[...compareRuns].reverse().map((run, idx) => {
                            const prev = idx > 0 ? [...compareRuns].reverse()[idx - 1] : null;
                            const absIdx = compareRuns.length - idx;
                            const isBest = bestRun?.run_id === run.run_id && run.outcome === 'completed';
                            return (
                              <tr key={run.run_id} className="hover:bg-[#FBFAF7]">
                                <td className="whitespace-nowrap px-4 py-1.5 font-semibold text-[#141414]">第 {absIdx} 次</td>
                                <td className="px-4 py-1.5">
                                  <StatusPill tone={run.outcome === 'completed' ? 'green' : run.outcome === 'collision' ? 'red' : 'orange'}>
                                    {tOutcome(run.outcome)}
                                  </StatusPill>
                                </td>
                                <td className={`whitespace-nowrap px-4 py-1.5 ${isBest ? 'font-black text-[#236B46]' : 'font-semibold'}`}>
                                  {run.duration_s} 秒 {isBest ? '★' : ''}
                                </td>
                                {paramKeys.map((pk) => {
                                  const v = run.params?.[pk.name];
                                  const changed = prev !== null && prev.params?.[pk.name] !== v;
                                  return (
                                    <td
                                      key={pk.name}
                                      className={`whitespace-nowrap px-4 py-1.5 ${changed ? 'font-extrabold text-[#9A3412]' : 'text-[#141414]'}`}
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

                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-[#F5F8FF] px-3.5 py-2 text-sm font-semibold text-[#0E3386]">
                    <Bot className="h-4 w-4 shrink-0" />
                    试试改一个数字，看看会怎样
                  </div>

                  <div className="yq-btn-group mt-3 flex flex-wrap justify-end gap-3 border-t border-[#EDEAE2] pt-3">
                    <button
                      type="button"
                      onClick={() => setShowResultModal(false)}
                      className="yq-btn-secondary student-btn min-w-[140px] rounded-2xl px-6 font-bold cursor-pointer"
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
                        className="yq-btn-secondary student-btn min-w-[140px] rounded-2xl border-2 border-[#0E3386] bg-[#EAEFFA] px-6 font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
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
                        className="yq-btn-primary student-btn min-w-[160px] rounded-2xl bg-[#EA5B18] px-7 font-extrabold text-white hover:bg-[#D44D0F] cursor-pointer"
                      >
                        提交作品
                      </button>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* 清空二次确认弹窗（ST-05） */}
      {showClearConfirm && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E3DD] bg-white p-6 text-center shadow-2xl">
            <h3 className="text-[24px] font-black text-[#141414]">要清空积木吗？</h3>
            <p className="mt-2 text-[18px] text-[#5B5F63]">清空后会只留下「开始任务」</p>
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
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E3DD] bg-white p-6 text-center shadow-2xl">
            <h3 className="text-[24px] font-black text-[#141414]">准备好交作品了吗？</h3>
            <p className="mt-2 text-[18px] text-[#5B5F63]">提交后本节课不能再改，需要修改可以请老师退回。</p>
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
            <img src={lightboxPhoto.url} alt={lightboxPhoto.label} className="max-h-[70vh] w-full object-contain bg-[#141414]" />
            <div className="flex items-center justify-between px-5 py-3">
              <span className="text-base font-extrabold text-[#141414]">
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

      {/* ST-13 全班暂停「请看老师」遮罩 */}
      {classPaused && <PauseOverlay />}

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

const PauseOverlay: React.FC = () => (
  <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#141414]/92 p-6 text-center text-white backdrop-blur-sm">
    <div className="flex h-24 w-24 items-center justify-center rounded-full bg-[#EA5B18] shadow-lg">
      <Pause className="h-12 w-12" />
    </div>
    <h2 className="mt-6 text-[48px] font-black tracking-wide">请看老师</h2>
    <p className="mt-3 text-[22px] text-slate-300">老师暂停了课堂，等老师恢复后会自动回到刚才的画面</p>
  </div>
);
