import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  ERROR_CATALOG,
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
  type ErrorCode,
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
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { RubberSegment } from '../../components/RubberSegment';
import { useI18n } from '../../i18n';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { StudentPreviewInput } from '../student/StudentFlow';

const SimViewport3D = React.lazy(() =>
  import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })),
);
const StudentFlow = React.lazy(() =>
  import('../student/StudentFlow').then((m) => ({ default: m.StudentFlow })),
);
import {
  ApiError,
  apiRequest,
  getAuthToken,
  isDemoMode,
  isDesktopClient,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { clearShowcaseHandoffStorage } from '../showcase/showcase-types';
import type { SecondarySimTrack, VirtualRobotSpec } from '@yq-edu/curriculum';
import {
  CAT_ORDER,
  type ActiveSessionInfo,
  type LastCollection,
  type ReviewTarget,
  type CatalogUnit,
  type ClassItem,
  type PlanRow,
  type PortfolioData,
  type ReplayPayload,
  type StudentRow,
  type TeacherTab,
} from './teacher-types';
const TeacherClassesTab = React.lazy(() =>
  import('./TeacherClassesTab').then((m) => ({ default: m.TeacherClassesTab })),
);
const TeacherLibraryTab = React.lazy(() =>
  import('./TeacherLibraryTab').then((m) => ({ default: m.TeacherLibraryTab })),
);
const TeacherPrepTab = React.lazy(() =>
  import('./TeacherPrepTab').then((m) => ({ default: m.TeacherPrepTab })),
);
const TeacherClassroomTab = React.lazy(() =>
  import('./TeacherClassroomTab').then((m) => ({ default: m.TeacherClassroomTab })),
);
const TeacherWorkReview = React.lazy(() => import('./TeacherWorkReview'));
const TeacherPortfolioTab = React.lazy(() =>
  import('./TeacherPortfolioTab').then((m) => ({ default: m.TeacherPortfolioTab })),
);
const TeacherBatchSettingsTab = React.lazy(() =>
  import('./TeacherBatchSettingsTab').then((m) => ({ default: m.TeacherBatchSettingsTab })),
);
const TeacherLabOpsTab = React.lazy(() =>
  import('./TeacherLabOpsTab').then((m) => ({ default: m.TeacherLabOpsTab })),
);
const TeacherLectureModal = React.lazy(() =>
  import('./TeacherLectureModal').then((m) => ({ default: m.TeacherLectureModal })),
);
const TeacherModals = React.lazy(() =>
  import('./TeacherModals').then((m) => ({ default: m.TeacherModals })),
);


export type TeacherPortalCtx = ReturnType<typeof useTeacherPortalState>['portalCtx'];

function useTeacherPortalState(onGoHome: () => void) {
  const { messages, tx, tErr, tUnit, tDyn } = useI18n();
  const [authed, setAuthed] = useState(Boolean(getAuthToken('teacher')));
  const [demoMode, setDemoMode] = useState<boolean>(() => isDemoMode());
  const [demoTeacherCreds, setDemoTeacherCreds] = useState<{ username: string; password: string } | null>(null);
  const [teacherName, setTeacherName] = useState(sessionStorage.getItem('yq_teacher_name') || '');
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const formatApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof ApiError) {
        if (err.code && err.code in ERROR_CATALOG) {
          const vars: Record<string, string | number> = {};
          if (typeof err.data?.seat_no === 'number' || typeof err.data?.seat_no === 'string') {
            vars.n = err.data.seat_no;
          } else if (typeof err.data?.row === 'number' || typeof err.data?.row === 'string') {
            vars.n = err.data.row;
          }
          return `${err.code} ${tErr(err.code as ErrorCode, 'staff', Object.keys(vars).length ? vars : undefined)}`;
        }
        return `${err.code ? `${err.code} ` : ''}${tDyn(err.message) || fallback}`;
      }
      if (err instanceof Error && err.message) return tDyn(err.message);
      return fallback;
    },
    [tErr, tDyn],
  );

  useEffect(() => {
    void apiRequest<{
      runtime_mode?: 'production' | 'demo';
      demo_quick_login?: {
        enabled?: boolean;
        teacher?: { username?: string; password?: string };
      };
    }>('/api/v1/discovery', {
      allowWhenSimOffline: true,
    })
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        setDemoMode(isD);
        if (
          isD &&
          !isDesktopClient() &&
          d.demo_quick_login?.enabled &&
          d.demo_quick_login.teacher?.username &&
          d.demo_quick_login.teacher?.password
        ) {
          const creds = {
            username: d.demo_quick_login.teacher.username,
            password: d.demo_quick_login.teacher.password,
          };
          setDemoTeacherCreds(creds);
          setLoginUser((prev) => (prev ? prev : creds.username));
          setLoginPass((prev) => (prev ? prev : creds.password));
        } else {
          setDemoTeacherCreds(null);
        }
      })
      .catch(() => {});
  }, []);
  const [tab, setTab] = useState<TeacherTab>('classroom');
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'warn' | 'info' } | null>(null);
  const [previewInput, setPreviewInput] = useState<StudentPreviewInput | null>(null);

  // 班级与座次（W07）
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('cls_3_2');
  const [classSubTab, setClassSubTab] = useState<'seating' | 'roster'>('seating');
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [seatMap, setSeatMap] = useState<Record<number, string[]>>({});
  const [seatCap, setSeatCap] = useState(DEFAULT_STUDENT_SEATS);
  const [displayMode, setDisplayMode] = useState<'name' | 'student_no'>('name');
  const [draggingStudentNo, setDraggingStudentNo] = useState<string | null>(null);
  const [dragOverSeat, setDragOverSeat] = useState<number | null>(null);
  const [onlyUnlocked, setOnlyUnlocked] = useState(false);
  const [seatFilter, setSeatFilter] = useState<'all' | 'away' | 'help' | 'completed' | 'submitted' | 'editing' | 'not_started'>('all');
  const [compact45View, setCompact45View] = useState(true);
  const [labClaimMode, setLabClaimMode] = useState(false);
  const [semesterTemplates, setSemesterTemplates] = useState<
    Array<{
      template_id: string;
      title: string;
      grade_band: string;
      total_lessons: number;
      policy_alignment: string;
      description: string;
      lessons: Array<{ lesson_no: number; title: string; unit_id: string; focus_point: string; enable_python_view: boolean }>;
    }>
  >([]);
  const [showSemesterModal, setShowSemesterModal] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState('grade_3_4');
  const [importingSemester, setImportingSemester] = useState(false);
  const [batchBillingMode, setBatchBillingMode] = useState<MeterBillingMode>('study_tour');
  const [meterStatus, setMeterStatus] = useState<{
    meter_enabled: boolean;
    balance: number;
    total_recharged: number;
    total_consumed: number;
    security_locked: boolean;
    security_reason: string | null;
    ledger: Array<Record<string, unknown>>;
    afterschool_summary: Array<{ class_id: string; class_name: string; student_no: string; total_lessons: number; uncredited_lessons: number; credited_lessons: number }>;
  } | null>(null);
  const [club430StudentInput, setClub430StudentInput] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(ev.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);
  const [confirmState, setConfirmState] = useState<Omit<ConfirmDialogProps, 'open' | 'onCancel'> | null>(null);
  const [newClassModal, setNewClassModal] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [newClassGrade, setNewClassGrade] = useState('四年级');
  const [addStudNo, setAddStudNo] = useState('');
  const [addStudName, setAddStudName] = useState('');
  const [importErrors, setImportErrors] = useState<Array<{ row: number; message: string }>>([]);
  const rosterFileRef = useRef<HTMLInputElement | null>(null);

  // 课程库（W08 筛选结果 + 未筛选全集供 W09 备课与选择器稳定查询）
  const [catalogUnits, setCatalogUnits] = useState<CatalogUnit[]>([]);
  const [allCatalogUnits, setAllCatalogUnits] = useState<CatalogUnit[]>([]);
  const [customScenes, setCustomScenes] = useState<Array<{ scene_id: string; name: string; authorized: boolean }>>([]);
  const [filters, setFilters] = useState({ level: 'all', grade: 'all', scene: 'all', robot: 'all', domain: 'all', duration: 'all', search: '' });
  const [selectedUnitId, setSelectedUnitId] = useState<string>('BASE-XQ-03');
  const [docModal, setDocModal] = useState<{ title: string; content: string } | null>(null);
  const [curriculumFramework, setCurriculumFramework] = useState<typeof CURRICULUM_FRAMEWORK | null>(null);
  const [secondaryTracks, setSecondaryTracks] = useState<SecondarySimTrack[]>([]);
  const [virtualRobots, setVirtualRobots] = useState<VirtualRobotSpec[]>([]);
  const [libraryView, setLibraryView] = useState<'units' | 'framework'>('units');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [frameworkTab, setFrameworkTab] = useState<'dimensions' | 'tiers' | 'samples' | 'pacing'>('dimensions');
  const [selectedDimId, setSelectedDimId] = useState<string>('embodiment');
  const [selectedTierIdx, setSelectedTierIdx] = useState<number>(3);
  const [selectedSampleIdx, setSelectedSampleIdx] = useState<number>(0);
  const [detailTab, setDetailTab] = useState<'overview' | 'lesson' | 'pacing'>('overview');
  const [lectureModal, setLectureModal] = useState<{
    unit: CatalogUnit;
    slideIndex: number;
    revealedPredict: boolean;
    revealedQuiz: Record<number, boolean>;
    spotlightLoop?: number | null;
    classPickedPredict?: number | null;
  } | null>(null);

  useEffect(() => {
    if (!lectureModal) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setLectureModal(null);
      } else if (ev.key === 'ArrowRight' || ev.key === 'PageDown') {
        setLectureModal((cur) => (cur ? { ...cur, slideIndex: Math.min(3, cur.slideIndex + 1) } : null));
      } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
        setLectureModal((cur) => (cur ? { ...cur, slideIndex: Math.max(0, cur.slideIndex - 1) } : null));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lectureModal]);

  // 备课（W09）
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [editingPlanId, setEditingPlanId] = useState<string | undefined>(undefined);
  const [planTitle, setPlanTitle] = useState(() =>
    tx('新课堂计划', 'Novo Plano de Aula', 'New Lesson Plan', '新課堂計劃'),
  );
  const [planUnits, setPlanUnits] = useState<LessonPlanUnitConfig[]>([]);
  const [activePlanUnitIdx, setActivePlanUnitIdx] = useState(0);
  const [copyTargetClassId, setCopyTargetClassId] = useState('');
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [showAddUnitPicker, setShowAddUnitPicker] = useState(false);
  const prepStartRef = useRef<number>(Date.now());
  const [prepElapsedS, setPrepElapsedS] = useState(0);

  // 实时课堂看板与投屏（W10）
  const [activeSession, setActiveSession] = useState<ActiveSessionInfo | null>(null);
  const [lastCollection, setLastCollection] = useState<LastCollection | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const activeSessionRequestRef = useRef(0);
  const [dashSeats, setDashSeats] = useState<SeatDashboardItem[]>([]);
  const [helpQueue, setHelpQueue] = useState<HelpRecord[]>([]);
  const [selectedSeatNo, setSelectedSeatNo] = useState<number>(7);
  const [replayData, setReplayData] = useState<ReplayPayload | null>(null);
  const [replayRunId, setReplayRunId] = useState<string>('');
  const [replayT, setReplayTState] = useState(0);
  const replayTRef = useRef(0);
  const setReplayT = useCallback((t: number) => {
    replayTRef.current = t;
    setReplayTState(t);
  }, []);
  const [replayPlaying, setReplayPlaying] = useState(true);
  const [fullscreenReplay, setFullscreenReplay] = useState(false);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [showTempSeatModal, setShowTempSeatModal] = useState(false);
  const [tempSeatStudents, setTempSeatStudents] = useState<StudentRow[]>([]);
  const [showStartClassModal, setShowStartClassModal] = useState(false);
  const [modalPlans, setModalPlans] = useState<PlanRow[]>([]);
  const [startClassId, setStartClassId] = useState('cls_3_2');
  const [startPlanId, setStartPlanId] = useState('');
  const replaySeqRef = useRef(0);
  const [wsConnected, setWsConnected] = useState(true);
  const [wsEpoch, setWsEpoch] = useState(0);
  const [elapsedText, setElapsedText] = useState('00:00');

  // 档案与评价（W11）
  const [pfStudentNo, setPfStudentNo] = useState<string>('20230207');
  const [portfolio, setPortfolio] = useState<PortfolioData | null>(null);
  const [evalUnitId, setEvalUnitId] = useState<string>('BASE-XQ-03');
  const [rubricScores, setRubricScores] = useState<Array<{ item: string; weight: number; grade: RubricGrade }>>([]);
  const [evalComment, setEvalComment] = useState('');
  const rosterSeq = useRef(0);
  const portfolioSeq = useRef(0);
  const currentSelection = useRef({ selectedClassId, pfStudentNo, evalUnitId });
  currentSelection.current = { selectedClassId, pfStudentNo, evalUnitId };

  // 研学批次（P1）
  const [batchName, setBatchName] = useState('');

  // 设置与授权状态
  const [licStatus, setLicStatus] = useState<Record<string, unknown> | null>(null);
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');

  const notify = useCallback((text: string, tone: 'ok' | 'warn' | 'info' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((p) => (p?.text === text ? null : p)), 3200);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loggingIn) return;
    setLoginErr(null);
    setLoggingIn(true);
    try {
      const resp = await apiRequest<{ ok: true; token: string; user: { display_name: string } }>('/api/v1/auth/login', {
        method: 'POST',
        body: { username: loginUser, password: loginPass, role: 'teacher' },
      });
      setAuthToken('teacher', resp.token);
      sessionStorage.setItem('yq_teacher_name', resp.user.display_name);
      setTeacherName(resp.user.display_name);
      setLoginPass('');
      setAuthed(true);
    } catch (err) {
      setLoginErr(formatApiError(err, tx('登录失败', 'Falha ao iniciar sessão', 'Sign-in failed', '登入失敗')));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleTeacherAuthErr = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && (err.status === 401 || (err.status === 403 && err.code === 'E107'))) {
      setAuthToken('teacher', null);
      clearShowcaseHandoffStorage();
      setAuthed(false);
      setOldPwd('');
      setNewPwd('');
      if (demoTeacherCreds) {
        setLoginUser(demoTeacherCreds.username);
        setLoginPass(demoTeacherCreds.password);
      } else {
        setLoginPass('');
      }
      setLoginErr(
        tx(
          '登录状态已失效，请重新登录教师账号。',
          'A sessão expirou. Inicia sessão novamente com a tua conta docente.',
          'Your session has expired. Please sign in again.',
          '登入狀態已失效，請重新登入教師帳號。',
        ),
      );
      return true;
    }
    return false;
  }, [demoTeacherCreds, tx]);

  const handleTeacherPasswordChanged = useCallback(
    (nextToken?: string) => {
      if (nextToken) {
        setAuthToken('teacher', nextToken);
        setWsEpoch((v) => v + 1);
      } else {
        setAuthToken('teacher', null);
        clearShowcaseHandoffStorage();
        setAuthed(false);
        setOldPwd('');
        setNewPwd('');
        setLoginPass('');
        setLoginErr(
          tx(
            '密码修改成功，请使用新密码重新登录教师账号。',
            'Palavra-passe alterada com sucesso. Inicia sessão novamente com a nova palavra-passe.',
            'Password updated successfully. Please sign in again with your new password.',
            '密碼修改成功，請使用新密碼重新登入教師帳號。',
          ),
        );
      }
    },
    [tx],
  );

  const loadClasses = useCallback(async () => {
    const r = await apiRequest<{ classes: ClassItem[] }>('/api/v1/classes', { role: 'teacher' });
    setClasses(r.classes);
    if (r.classes.length > 0 && !r.classes.some((c) => c.class_id === selectedClassId)) {
      const firstNormal = r.classes.find((c) => !c.is_batch) ?? r.classes[0];
      setSelectedClassId(firstNormal.class_id);
    }
    return r.classes;
  }, [selectedClassId]);

  const loadRoster = useCallback(async (cid: string) => {
    if (!cid) return;
    const seq = ++rosterSeq.current;
    const r = await apiRequest<{
      class: ClassItem;
      students: StudentRow[];
      seat_map: Record<number, string[]>;
      seat_capacity: number;
    }>(`/api/v1/classes/${cid}/roster`, { role: 'teacher' });
    if (seq !== rosterSeq.current || cid !== currentSelection.current.selectedClassId) return;
    setStudents(r.students);
    setSeatMap(r.seat_map);
    setSeatCap(r.seat_capacity);
    setDisplayMode(r.class.display_mode);
    if (r.students.length === 0) {
      setPfStudentNo('');
      setPortfolio(null);
    } else if (!r.students.some((s) => s.student_no === currentSelection.current.pfStudentNo)) {
      setPfStudentNo(r.students[0].student_no);
    }
  }, []);

  const loadAllCatalog = useCallback(async () => {
    const r = await apiRequest<{
      units: CatalogUnit[];
      custom_scenes: Array<{ scene_id: string; name: string; authorized: boolean }>;
      framework?: typeof CURRICULUM_FRAMEWORK;
      secondaryTracks?: SecondarySimTrack[];
      virtualRobots?: VirtualRobotSpec[];
    }>('/api/v1/curriculum/catalog', { role: 'teacher' });
    setAllCatalogUnits(r.units);
    setCustomScenes(r.custom_scenes);
    if (r.framework) setCurriculumFramework(r.framework);
    if ((r as { secondaryTracks?: SecondarySimTrack[] }).secondaryTracks) setSecondaryTracks((r as { secondaryTracks?: SecondarySimTrack[] }).secondaryTracks ?? []);
    if ((r as { virtualRobots?: VirtualRobotSpec[] }).virtualRobots) setVirtualRobots((r as { virtualRobots?: VirtualRobotSpec[] }).virtualRobots ?? []);
  }, []);

  const loadCatalog = useCallback(async () => {
    const qs = new URLSearchParams(filters);
    const r = await apiRequest<{
      units: CatalogUnit[];
      custom_scenes: Array<{ scene_id: string; name: string; authorized: boolean }>;
    }>(`/api/v1/curriculum/catalog?${qs.toString()}`, { role: 'teacher' });
    setCatalogUnits(r.units);
    setCustomScenes(r.custom_scenes);
  }, [filters]);

  const fetchPlansRaw = useCallback(async (cid?: string) => {
    const url = cid ? `/api/v1/lesson-plans?class_id=${encodeURIComponent(cid)}` : '/api/v1/lesson-plans';
    const r = await apiRequest<{ plans: PlanRow[] }>(url, { role: 'teacher' });
    return r.plans;
  }, []);

  const loadPlans = useCallback(async (cid?: string) => {
    const list = await fetchPlansRaw(cid);
    if (!cid || cid === currentSelection.current.selectedClassId) setPlans(list);
    return list;
  }, [fetchPlansRaw]);

  const loadActiveSession = useCallback(async () => {
    const request = ++activeSessionRequestRef.current;
    const r = await apiRequest<{
      session: ActiveSessionInfo | null;
      last_collection?: LastCollection | null;
      seats?: SeatDashboardItem[];
      help_queue?: HelpRecord[];
    }>('/api/v1/sessions/active', { role: 'teacher' });
    if (request !== activeSessionRequestRef.current) return;
    activeSessionIdRef.current = r.session?.session_id ?? null;
    setActiveSession(r.session);
    setLastCollection(r.session ? null : r.last_collection ?? null);
    setDashSeats(r.session ? (r.seats ?? []) : []);
    setHelpQueue(r.session ? (r.help_queue ?? []) : []);
  }, []);

  const loadSeatReplay = useCallback(async (sessionId: string, seatNo: number, runId?: string) => {
    const seq = ++replaySeqRef.current;
    const qs = new URLSearchParams({ seat_no: String(seatNo) });
    if (runId) qs.set('run_id', runId);
    const r = await apiRequest<ReplayPayload & { ok: true }>(`/api/v1/sessions/${sessionId}/replay?${qs.toString()}`, {
      role: 'teacher',
    });
    if (seq !== replaySeqRef.current || activeSessionIdRef.current !== sessionId) return;
    setReplayData(r);
    setReplayRunId(r.selected_run?.run_id ?? '');
    setReplayT(0);
    setReplayPlaying(true);
  }, []);

  const loadPortfolio = useCallback(async (sno: string) => {
    if (sno !== currentSelection.current.pfStudentNo) return;
    const seq = ++portfolioSeq.current;
    if (!sno) {
      setPortfolio(null);
      return;
    }
    const r = await apiRequest<{ portfolio: PortfolioData }>(`/api/v1/portfolios/${encodeURIComponent(sno)}`, { role: 'teacher' });
    const current = currentSelection.current;
    if (seq !== portfolioSeq.current || current.pfStudentNo !== sno || current.selectedClassId !== r.portfolio.class_id) return;
    setPortfolio(r.portfolio);
    const u = r.portfolio.units.find((x) => x.unit_id === current.evalUnitId) ?? r.portfolio.units[0];
    if (u) {
      setEvalUnitId(u.unit_id);
      setRubricScores(
        u.rubric_scores.length > 0
          ? u.rubric_scores
          : u.rubric_template.map((rt) => ({ item: rt.item, weight: rt.weight, grade: 'good' as RubricGrade })),
      );
      setEvalComment(u.comment);
    } else {
      // 无运行记录的空档案：立即重置评价表单，避免残留上一位学生的评语与维度
      setEvalUnitId('BASE-XQ-03');
      setRubricScores([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
      ]);
      setEvalComment('');
    }
  }, []);

  const allCatalogUnitsRef = useRef(allCatalogUnits);
  allCatalogUnitsRef.current = allCatalogUnits;

  // 登录后初始化数据 & 建立 WebSocket 看板监听
  useEffect(() => {
    if (!authed) return;
    void loadClasses().catch((e) => {
      if (!handleTeacherAuthErr(e)) {
        notify(tx('加载班级失败', 'Falha ao carregar turmas', 'Failed to load classes', '載入班級失敗'), 'warn');
      }
    });
    void loadAllCatalog().catch((e) => { handleTeacherAuthErr(e); });
    void loadCatalog().catch((e) => { handleTeacherAuthErr(e); });
    void loadActiveSession().catch((e) => { handleTeacherAuthErr(e); });
    void apiRequest<Record<string, unknown>>('/api/v1/license/status', { role: 'teacher' })
      .then((st) => {
        setLicStatus(st);
        setLabClaimMode(Boolean(st.lab_seat_claim_mode));
        if (typeof st.seat_capacity === 'number') setSeatCap(st.seat_capacity);
      })
      .catch((e) => { handleTeacherAuthErr(e); });
    void apiRequest<{ templates: typeof semesterTemplates }>('/api/v1/curriculum/semester-templates', { role: 'teacher' })
      .then((r) => setSemesterTemplates(r.templates))
      .catch(() => {});
    void apiRequest<NonNullable<typeof meterStatus>>('/api/v1/metering/status', { role: 'teacher' })
      .then((m) => setMeterStatus(m))
      .catch(() => {});
  }, [authed]);

  // 单独维护教师端 WebSocket 连接，支持改密刷新 JWT 后立即无感重连（P1-3）
  useEffect(() => {
    if (!authed) return;
    const refreshClassroom = () => {
      void loadActiveSession().catch((error) => { handleTeacherAuthErr(error); });
    };
    const ws = openClassroomWebSocket({
      role: 'teacher',
      onStatusChange: (connected) => {
        setWsConnected(connected);
        if (connected) refreshClassroom();
      },
      onMessage: (msg) => {
        if (msg.event === 'session_started') {
          refreshClassroom();
        } else if (msg.event === 'session_ended' && msg.session_id === activeSessionIdRef.current) {
          refreshClassroom();
        } else if (msg.event === 'dashboard_refresh') {
          if (msg.status === 'ended' && !activeSessionIdRef.current) {
            refreshClassroom();
            return;
          }
          if (msg.session_id !== activeSessionIdRef.current) return;
          if (msg.status === 'ended') {
            refreshClassroom();
            return;
          }
          setDashSeats((msg.seats as SeatDashboardItem[]) ?? []);
          setHelpQueue((msg.help_queue as HelpRecord[]) ?? []);
          const nextUid = String(msg.active_unit_id ?? '');
          const unitTitle = allCatalogUnitsRef.current.find((u) => u.unit_id === nextUid)?.title;
          setActiveSession((prev) =>
            prev && prev.session_id === msg.session_id
              ? {
                  ...prev,
                  paused: Boolean(msg.paused),
                  focus_locked: Boolean(msg.focus_locked),
                  locked_seats: Array.isArray(msg.locked_seats) ? (msg.locked_seats as number[]) : prev.locked_seats,
                  black_screen: typeof msg.black_screen === 'boolean' ? Boolean(msg.black_screen) : prev.black_screen,
                  black_screen_seats: Array.isArray(msg.black_screen_seats)
                    ? (msg.black_screen_seats as number[])
                    : prev.black_screen_seats,
                  input_locked: typeof msg.input_locked === 'boolean' ? Boolean(msg.input_locked) : prev.input_locked,
                  input_locked_seats: Array.isArray(msg.input_locked_seats)
                    ? (msg.input_locked_seats as number[])
                    : prev.input_locked_seats,
                  active_unit_index: Number(msg.unit_index),
                  active_unit_id: nextUid,
                  active_unit_title: unitTitle ?? prev.active_unit_title,
                  status: String(msg.status),
                }
              : prev,
          );
        }
      },
    });
    return () => {
      ++activeSessionRequestRef.current;
      activeSessionIdRef.current = null;
      ws.close();
    };
  }, [authed, wsEpoch]);

  // 切换班级时总是同步重置当前编辑中的课堂计划，防止跨班误覆盖原班级计划
  useEffect(() => {
    if (!authed || !selectedClassId) return;
    let cancelled = false;
    setStudents([]);
    setSeatMap({});
    setPlans([]);
    setEditingPlanId(undefined);
    setPlanUnits([]);
    setPortfolio(null);
    void loadRoster(selectedClassId).catch((e) => { handleTeacherAuthErr(e); });
    void loadPlans(selectedClassId)
      .then((list) => {
        if (cancelled) return;
        if (list.length > 0) {
          setEditingPlanId(list[0].plan_id);
          setPlanTitle(list[0].title);
          setPlanUnits(list[0].units);
          setActivePlanUnitIdx(0);
        } else {
          setEditingPlanId(undefined);
          setPlanTitle(tx('第 1 课 · 新课堂计划', 'Aula 1 · Novo Plano', 'Lesson 1 · New Plan', '第 1 課 · 新課堂計劃'));
          setPlanUnits([]);
          setActivePlanUnitIdx(0);
        }
      })
      .catch((e) => { handleTeacherAuthErr(e); });
    return () => { cancelled = true; };
  }, [authed, selectedClassId]);

  // 全屏投影支持按 Esc 键退出
  useEffect(() => {
    if (!fullscreenReplay) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setFullscreenReplay(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenReplay]);

  useEffect(() => {
    if (authed) void loadCatalog();
  }, [authed, filters, loadCatalog]);

  const selectedSeatSnapshot = dashSeats.find((d) => d.seat_no === selectedSeatNo);
  const selectedSeatLiveKey = selectedSeatSnapshot
    ? `${selectedSeatSnapshot.run_count}:${selectedSeatSnapshot.last_run_id ?? ''}:${selectedSeatSnapshot.status}:${selectedSeatSnapshot.status === 'submitted' ? selectedSeatSnapshot.work_saved_at ?? '' : ''}`
    : '';

  useEffect(() => {
    setReplayData(null);
    setFullscreenReplay(false);
    return () => { ++replaySeqRef.current; };
  }, [authed, activeSession?.session_id, activeSession?.active_unit_id, selectedSeatNo, tab]);

  useEffect(() => {
    if (authed && activeSession && tab === 'classroom') {
      void loadSeatReplay(activeSession.session_id, selectedSeatNo).catch((e) => {
        if (!handleTeacherAuthErr(e)) notify(tx('暂时无法载入回放', 'Reprodução indisponível', 'Replay unavailable'), 'warn');
      });
    }
  }, [authed, activeSession?.session_id, activeSession?.active_unit_id, selectedSeatNo, selectedSeatLiveKey, tab]);

  useEffect(() => {
    if (authed && tab === 'portfolio' && pfStudentNo) {
      void loadPortfolio(pfStudentNo).catch((e) => {
        if (!handleTeacherAuthErr(e)) notify(tx('学习档案载入失败', 'Falha ao carregar o portefólio', 'Could not load the portfolio'), 'warn');
      });
    }
    return () => { ++portfolioSeq.current; };
  }, [authed, tab, selectedClassId, pfStudentNo]);

  useEffect(() => {
    if (!authed) {
      setPortfolio(null);
      setLastCollection(null);
      setReviewTarget(null);
    }
  }, [authed]);

  // 备课计时器（表 11-1：备课时长，目标 ≤ 10 分钟）
  useEffect(() => {
    if (tab !== 'prep') return;
    prepStartRef.current = Date.now();
    const id = window.setInterval(() => {
      setPrepElapsedS(Math.floor((Date.now() - prepStartRef.current) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [tab]);

  // 上课已进行时长计时器
  useEffect(() => {
    if (!activeSession) return;
    const update = () => {
      const diff = Math.max(0, Math.floor((Date.now() - new Date(activeSession.started_at).getTime()) / 1000));
      setElapsedText(`${String(Math.floor(diff / 60)).padStart(2, '0')}:${String(diff % 60).padStart(2, '0')}`);
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => clearInterval(id);
  }, [activeSession?.session_id, activeSession?.started_at]);

  // 无视频流确定性 3D 投屏重放（TE-14）
  const projectionSim = useMemo(() => {
    if (!replayData?.selected_run) return null;
    const b = new LightweightKinematicBackend();
    b.loadScene(replayData.scene, replayData.task.scene.anchors);
    return b.executeProgram(replayData.task, replayData.selected_run.program, replayData.selected_run.params, {
      allowedBlocks: replayData.task.blocks.whitelist,
      customWeights: replayData.selected_run.weights,
      seed: replayData.selected_run.seed,
    });
  }, [replayData?.selected_run?.run_id, replayData?.scene.sceneId]);

  useEffect(() => {
    if (!projectionSim || !replayPlaying) return;
    let last = performance.now();
    let lastUiSync = last;
    let raf = 0;
    let curT = replayTRef.current;
    const dur = Math.max(1, projectionSim.durationS);
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      curT += dt * 3.5;
      if (curT >= dur) curT = 0;
      replayTRef.current = curT;
      if (now - lastUiSync >= 80) {
        lastUiSync = now;
        setReplayTState(curT);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [projectionSim, replayPlaying]);

  // 启动学生视角单元预览（TE-07）
  const openStudentPreview = async (unitId: string, overrideCfg?: LessonPlanUnitConfig) => {
    try {
      const qs = overrideCfg?.override_scene_id ? `?scene_id=${encodeURIComponent(overrideCfg.override_scene_id)}` : '';
      const r = await apiRequest<{
        task: TaskDescription;
        scene: SceneDefinition;
        initial_program: StudentPreviewInput['initialProgram'];
        reference_program: StudentPreviewInput['referenceProgram'];
        trained_replay: TrainedReplayData | null;
      }>(`/api/v1/resources/units/${unitId}${qs}`, { role: 'teacher' });
      const task: TaskDescription = overrideCfg
        ? {
            ...r.task,
            blocks: { ...r.task.blocks, whitelist: overrideCfg.allowed_blocks },
            params: overrideCfg.open_params,
          }
        : r.task;
      setPreviewInput({
        task,
        scene: r.scene,
        initialProgram: r.initial_program,
        referenceProgram: r.reference_program,
        level: overrideCfg?.level ?? r.task.levels.default,
        enablePythonView: overrideCfg?.enable_python_view ?? r.task.levels.default >= 3,
        trainedReplay: r.trained_replay,
      });
    } catch {
      notify(tx('加载单元预览失败', 'Falha ao carregar pré-visualização da unidade', 'Failed to load unit preview', '載入單元預覽失敗'), 'warn');
    }
  };

  const currentClass = classes.find((c) => c.class_id === selectedClassId) ?? classes[0];
  const studentByNo = new Map(students.map((s) => [s.student_no, s]));
  const seatedNos = new Set(Object.values(seatMap).flat());
  const unseatedStudents = students.filter((s) => !seatedNos.has(s.student_no));

  const moveStudentToSeat = async (studentNo: string, targetSeat: number | null) => {
    if (currentClass?.archived) return;
    const next: Record<number, string[]> = {};
    for (let s = 1; s <= seatCap; s++) {
      next[s] = (seatMap[s] ?? []).filter((n) => n !== studentNo);
    }
    if (targetSeat !== null) {
      if (next[targetSeat].length >= 2) {
        notify(
          tx(
            `第 ${targetSeat} 号座位最多排 2 名学生`,
            `O lugar n.º ${targetSeat} aceita no máximo 2 alunos`,
            `Seat #${targetSeat} holds at most 2 students`,
            `第 ${targetSeat} 號座位最多排 2 名學生`,
          ),
          'warn',
        );
        return;
      }
      next[targetSeat] = [...next[targetSeat], studentNo];
    }
    setSeatMap(next);
    await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
      method: 'PUT',
      role: 'teacher',
      body: { seat_map: next },
    });
    const studDisplay = studentByNo.get(studentNo)?.name ?? studentNo;
    const seatCode = targetSeat ? String(targetSeat).padStart(2, '0') : '';
    notify(
      targetSeat
        ? tx(
            `已将 ${studDisplay} 排到 ${seatCode} 号座`,
            `${studDisplay} atribuído ao lugar ${seatCode}`,
            `Assigned ${studDisplay} to Seat ${seatCode}`,
            `已將 ${studDisplay} 排到 ${seatCode} 號座`,
          )
        : tx('已移回未排座列表', 'Movido para a lista de alunos sem lugar', 'Moved back to unassigned list', '已移回未排座列表'),
    );
  };

  const handleUploadRoster = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiRequest<{ imported_count: number; errors: Array<{ row: number; message: string }> }>(
        `/api/v1/classes/${selectedClassId}/roster/import`,
        { method: 'POST', role: 'teacher', body: fd, isFormData: true },
      );
      setImportErrors(res.errors);
      await loadRoster(selectedClassId);
      await loadClasses();
      notify(
        tx(
          `导入完成：成功 ${res.imported_count} 人${res.errors.length ? `，错误 ${res.errors.length} 行` : ''}`,
          `Importação concluída: ${res.imported_count} importado(s)${res.errors.length ? `, ${res.errors.length} linha(s) com erro` : ''}`,
          `Import finished: ${res.imported_count} imported${res.errors.length ? `, ${res.errors.length} error row(s)` : ''}`,
          `匯入完成：成功 ${res.imported_count} 人${res.errors.length ? `，錯誤 ${res.errors.length} 行` : ''}`,
        ),
        res.errors.length ? 'warn' : 'ok',
      );
    } catch (err) {
      notify(formatApiError(err, tx('导入失败', 'Falha na importação', 'Import failed', '匯入失敗')), 'warn');
    }
  };

  const addUnitToPrep = (u: CatalogUnit) => {
    if (!u.authorized) {
      notify(
        tx(
          '该课程包尚未开通，如需使用请联系学校管理员开通',
          'Este pacote curricular não está ativo. Contacta o administrador escolar.',
          'This course pack is not unlocked. Contact your school admin to activate it.',
          '該課程包尚未開通，如需使用請聯絡學校管理員開通',
        ),
        'warn',
      );
      return;
    }
    const found = planUnits.findIndex((unit) => unit.unit_id === u.unit_id);
    if (found >= 0) {
      setActivePlanUnitIdx(found);
      setTab('prep');
      setShowAddUnitPicker(false);
      notify(tx('该单元已在计划中，已为你选中', 'A unidade já está no plano e foi selecionada.', 'This unit is already in the plan and is now selected.', '該單元已在計劃中，已為你選取'), 'info');
      return;
    }
    if (planUnits.length >= 2) {
      notify(
        tx('一节课最多编排 2 个单元', 'Cada aula pode incluir no máximo 2 unidades', 'A lesson plan supports at most 2 units', '一節課最多編排 2 個單元'),
        'warn',
      );
      return;
    }
    const maxP = maxOpenParamsForLevel(u.levels.default);
    const levelFilteredBlocks = (u.whitelist ?? ['start_task', 'goto']).filter((bt) => {
      const def = BLOCK_CATALOG[bt as keyof typeof BLOCK_CATALOG];
      return !def || def.minLevel <= u.levels.default;
    });
    const cfg: LessonPlanUnitConfig = {
      unit_id: u.unit_id,
      level: u.levels.default,
      allowed_blocks: levelFilteredBlocks.length > 0 ? levelFilteredBlocks : ['start_task', 'goto'],
      open_params: (u.params ?? []).slice(0, maxP).map((p) => ({ ...p })),
      enable_python_view: u.levels.default >= 3,
      override_scene_id: null,
      weight_ranges: u.levels.default === 4 ? { 完成: { min: 0.3, max: 0.8, default: 0.6 }, 用时: { min: 0.1, max: 0.5, default: 0.2 }, 无碰撞: { min: 0.1, max: 0.5, default: 0.2 } } : undefined,
    };
    setPlanUnits((prev) => [...prev, cfg]);
    setActivePlanUnitIdx(planUnits.length);
    setTab('prep');
    setShowAddUnitPicker(false);
    const localizedUnit = tUnit(u.unit_id, u.title);
    notify(
      tx(
        `已将「${localizedUnit}」加入备课计划`,
        `Unidade "${localizedUnit}" adicionada ao plano`,
        `Added "${localizedUnit}" to lesson plan`,
        `已將「${localizedUnit}」加入備課計劃`,
      ),
    );
  };

  const saveCurrentPlan = async () => {
    if (planUnits.length === 0) {
      notify(tx('请先添加至少 1 个单元', 'Adiciona primeiro pelo menos 1 unidade', 'Add at least 1 unit first', '請先新增至少 1 個單元'), 'warn');
      return;
    }
    try {
      const r = await apiRequest<{ plan_id: string }>('/api/v1/lesson-plans', {
        method: 'POST',
        role: 'teacher',
        body: {
          plan_id: editingPlanId,
          class_id: selectedClassId,
          title: planTitle,
          units: planUnits,
          prep_duration_s: Math.max(15, prepElapsedS),
        },
      });
      setEditingPlanId(r.plan_id);
      await loadPlans(selectedClassId);
      notify(tx('课堂计划已保存', 'Plano de aula guardado', 'Lesson plan saved', '課堂計劃已儲存'));
      return r.plan_id;
    } catch (err) {
      notify(formatApiError(err, tx('保存失败', 'Falha ao guardar', 'Save failed', '儲存失敗')), 'warn');
      return null;
    }
  };

  const sendControl = async (action: string, extra?: Record<string, unknown>) => {
    if (!activeSession) return;
    try {
      await apiRequest(`/api/v1/sessions/${activeSession.session_id}/control`, {
        method: 'POST',
        role: 'teacher',
        body: { action, ...extra },
      });
      await loadActiveSession();
      const seatCode = String(extra?.seat_no ?? '').padStart(2, '0');
      if (action === 'end') {
        notify(
          tx(
            '已下课，学生端已解锁。可在课堂总控核对收取记录。',
            'Aula terminada. Consulte os trabalhos recolhidos no painel da aula.',
            'Class ended and devices unlocked. Review collected work on the classroom dashboard.',
            '已下課，學生端已解鎖。可在課堂總控核對收取記錄。',
          ),
        );
      } else if (action === 'pause') {
        notify(
          tx(
            '已暂停全班，学生端显示「请看老师」',
            'Turma pausada. Os alunos veem "Atenção ao Professor".',
            'Class paused. Students now see "Look at the Teacher".',
            '已暫停全班，學生端顯示「請看老師」',
          ),
        );
      } else if (action === 'resume') {
        notify(tx('已恢复全班操作', 'Operação da turma retomada.', 'Class resumed.', '已恢復全班操作'));
      } else if (action === 'focus_lock') {
        notify(
          tx(
            '已开启全班防脱离专注锁屏（桌面端同步启用底层禁键与防强杀守护）',
            'Bloqueio de foco ativado para toda a turma (proteção de teclas e processo ativa).',
            'Class-wide focus lock enabled (desktop key guard and process protection active).',
            '已開啟全班防脫離專注鎖屏（桌面端同步啟用底層禁鍵與防強殺守護）',
          ),
        );
      } else if (action === 'focus_unlock') {
        notify(
          tx(
            '已解除全班防脱离专注锁屏',
            'Bloqueio de foco desativado para toda a turma.',
            'Class-wide focus lock released.',
            '已解除全班防脫離專注鎖屏',
          ),
        );
      } else if (action === 'black_screen_all') {
        notify(
          tx(
            '已开启全班肃静黑屏，学生机屏幕与操作已锁定',
            'Ecrã negro ativado para toda a turma; ecrãs e entradas bloqueados.',
            'Class-wide blackout enabled; student screens and inputs locked.',
            '已開啟全班肅靜黑屏，學生機螢幕與操作已鎖定',
          ),
        );
      } else if (action === 'unblack_screen_all') {
        notify(tx('已解除全班肃静黑屏', 'Ecrã negro desativado para toda a turma.', 'Class-wide blackout cleared.', '已解除全班肅靜黑屏'));
      } else if (action === 'black_screen_seat') {
        notify(
          tx(
            `已对 ${seatCode} 号机位开启肃静黑屏`,
            `Ecrã negro ativado no lugar ${seatCode}`,
            `Enabled blackout on Seat ${seatCode}`,
            `已對 ${seatCode} 號機位開啟肅靜黑屏`,
          ),
        );
      } else if (action === 'unblack_screen_seat') {
        notify(
          tx(
            `已解除 ${seatCode} 号机位黑屏`,
            `Ecrã negro desativado no lugar ${seatCode}`,
            `Cleared blackout on Seat ${seatCode}`,
            `已解除 ${seatCode} 號機位黑屏`,
          ),
        );
      } else if (action === 'lock_input_all') {
        notify(
          tx(
            '已锁定全班机位键鼠操作',
            'Teclado e rato bloqueados em todos os postos.',
            'Keyboard and mouse locked for all seats.',
            '已鎖定全班機位鍵鼠操作',
          ),
        );
      } else if (action === 'unlock_input_all') {
        notify(
          tx(
            '已解锁全班机位键鼠操作',
            'Teclado e rato desbloqueados em todos os postos.',
            'Keyboard and mouse unlocked for all seats.',
            '已解鎖全班機位鍵鼠操作',
          ),
        );
      } else if (action === 'lock_input_seat') {
        notify(
          tx(
            `已锁定 ${seatCode} 号机位键鼠`,
            `Teclado e rato bloqueados no lugar ${seatCode}`,
            `Locked keyboard & mouse on Seat ${seatCode}`,
            `已鎖定 ${seatCode} 號機位鍵鼠`,
          ),
        );
      } else if (action === 'unlock_input_seat') {
        notify(
          tx(
            `已解锁 ${seatCode} 号机位键鼠`,
            `Teclado e rato desbloqueados no lugar ${seatCode}`,
            `Unlocked keyboard & mouse on Seat ${seatCode}`,
            `已解鎖 ${seatCode} 號機位鍵鼠`,
          ),
        );
      } else if (action === 'launch_client_all') {
        notify(
          tx(
            '已向全部在线守护代理发送远程拉起客户端指令',
            'Comando enviado para abrir o cliente em todos os postos online.',
            'Sent remote client launch command to all online seat agents.',
            '已向全部在線守護代理發送遠程拉起用戶端指令',
          ),
        );
      } else if (action === 'launch_client_seat') {
        notify(
          tx(
            `已向 ${seatCode} 号机位发送远程拉起客户端指令`,
            `Comando enviado para abrir o cliente no lugar ${seatCode}`,
            `Sent remote client launch command to Seat ${seatCode}`,
            `已向 ${seatCode} 號機位發送遠程拉起用戶端指令`,
          ),
        );
      } else if (action === 'reboot_all') {
        notify(
          tx(
            '已下发全班终端定时重启指令（10 秒倒计时，可在更多菜单取消）',
            'Reinício agendado enviado a todos os postos (10 s; cancelável no menu Mais).',
            'Scheduled 10s reboot sent to all terminals (cancel via More menu).',
            '已下發全班終端定時重啟指令（10 秒倒計時，可在更多選單取消）',
          ),
          'warn',
        );
      } else if (action === 'shutdown_all') {
        notify(
          tx(
            '已下发全班终端定时关机指令（10 秒倒计时，可在更多菜单取消）',
            'Encerramento agendado enviado a todos os postos (10 s; cancelável no menu Mais).',
            'Scheduled 10s shutdown sent to all terminals (cancel via More menu).',
            '已下發全班終端定時關機指令（10 秒倒計時，可在更多選單取消）',
          ),
          'warn',
        );
      } else if (action === 'reboot_seat') {
        notify(
          tx(
            `已向 ${seatCode} 号机位下发 10 秒倒计时重启指令`,
            `Reinício em 10 s enviado ao lugar ${seatCode}`,
            `Sent 10s reboot countdown to Seat ${seatCode}`,
            `已向 ${seatCode} 號機位下發 10 秒倒計時重啟指令`,
          ),
          'warn',
        );
      } else if (action === 'shutdown_seat') {
        notify(
          tx(
            `已向 ${seatCode} 号机位下发 10 秒倒计时关机指令`,
            `Encerramento em 10 s enviado ao lugar ${seatCode}`,
            `Sent 10s shutdown countdown to Seat ${seatCode}`,
            `已向 ${seatCode} 號機位下發 10 秒倒計時關機指令`,
          ),
          'warn',
        );
      } else if (action === 'cancel_power_all') {
        notify(
          tx(
            '已向全班下发取消定时关机/重启指令',
            'Comando de encerramento/reinício agendado cancelado para a turma.',
            'Canceled scheduled power action for all seats.',
            '已向全班下發取消定時關機/重啟指令',
          ),
        );
      } else if (action === 'lock_seat') {
        notify(
          tx(
            `已单独锁定 ${seatCode} 号机位`,
            `Lugar ${seatCode} bloqueado individualmente`,
            `Locked Seat ${seatCode}`,
            `已單獨鎖定 ${seatCode} 號機位`,
          ),
        );
      } else if (action === 'unlock_seat') {
        notify(
          tx(
            `已解锁 ${seatCode} 号机位`,
            `Lugar ${seatCode} desbloqueado`,
            `Unlocked Seat ${seatCode}`,
            `已解鎖 ${seatCode} 號機位`,
          ),
        );
      } else if (action === 'recall_seat') {
        notify(
          tx(
            `已向 ${seatCode} 号机位发送强制唤回指令`,
            `Comando de foco forçado enviado ao lugar ${seatCode}`,
            `Sent window recall command to Seat ${seatCode}`,
            `已向 ${seatCode} 號機位發送強制喚回指令`,
          ),
        );
      } else if (action === 'recall_all') {
        notify(
          tx(
            '已向全班学生端发送唤回指令',
            'Comando de foco enviado a todos os postos dos alunos.',
            'Sent window recall command to all student terminals.',
            '已向全班學生端發送喚回指令',
          ),
        );
      } else if (action === 'reset_all') {
        notify(
          tx(
            '已复位全班场景（保留学生积木）',
            'Cenários repostos em toda a turma (blocos preservados).',
            'Reset scene for all seats (student blocks preserved).',
            '已復位全班場景（保留學生積木）',
          ),
        );
      } else if (action === 'clear_all') {
        notify(
          tx(
            '已清空全班编辑区，清空前作品快照已自动保存',
            'Áreas de trabalho limpas; cópias anteriores guardadas automaticamente.',
            'Cleared all workspaces; pre-clear snapshots saved automatically.',
            '已清空全班編輯區，清空前作品快照已自動儲存',
          ),
        );
      } else if (action === 'dispatch_unit') {
        notify(
          tx(
            '已向全班下发下一单元',
            'Próxima unidade enviada para toda a turma.',
            'Dispatched next unit to the class.',
            '已向全班下發下一單元',
          ),
        );
      }
    } catch (err) {
      notify(formatApiError(err, tx('操作失败', 'Operação falhada', 'Operation failed', '操作失敗')), 'warn');
    }
  };

  const visibleCatalogUnits = onlyUnlocked ? catalogUnits.filter((u) => u.authorized) : catalogUnits;
  const selectedCatalogUnit =
    visibleCatalogUnits.find((u) => u.unit_id === selectedUnitId) ?? visibleCatalogUnits[0];
  const prepCatalogPool = allCatalogUnits.length > 0 ? allCatalogUnits : catalogUnits;
  const normalClasses = classes.filter((c) => !c.is_batch);
  const batchClasses = classes.filter((c) => c.is_batch);

  const portalCtx = {
    activePlanUnitIdx,
    activeSession,
    lastCollection,
    reviewTarget,
    setReviewTarget,
    addStudName,
    addStudNo,
    addUnitToPrep,
    allCatalogUnits,
    batchBillingMode,
    batchClasses,
    batchName,
    catalogUnits,
    classSubTab,
    classes,
    club430StudentInput,
    compact45View,
    copyTargetClassId,
    currentClass,
    curriculumFramework,
    customScenes,
    dashSeats,
    detailTab,
    displayMode,
    docModal,
    dragOverSeat,
    draggingStudentNo,
    editingPlanId,
    elapsedText,
    evalComment,
    evalUnitId,
    fetchPlansRaw,
    filters,
    frameworkTab,
    fullscreenReplay,
    handleTeacherAuthErr,
    handleUploadRoster,
    helpQueue,
    importErrors,
    importingSemester,
    labClaimMode,
    handleTeacherPasswordChanged,
    lectureModal,
    libraryView,
    licStatus,
    loadActiveSession,
    loadClasses,
    loadPlans,
    loadPortfolio,
    loadRoster,
    loadSeatReplay,
    meterStatus,
    modalPlans,
    moduleFilter,
    moreMenuOpen,
    moreMenuRef,
    moveStudentToSeat,
    newClassGrade,
    newClassModal,
    newClassName,
    newPwd,
    normalClasses,
    notify,
    oldPwd,
    onlyUnlocked,
    openStudentPreview,
    pfStudentNo,
    planTitle,
    planUnits,
    plans,
    portfolio: portfolio?.student_no === pfStudentNo && portfolio.class_id === selectedClassId ? portfolio : null,
    prepCatalogPool,
    prepElapsedS,
    projectionSim,
    replayData,
    replayPlaying,
    replayRunId,
    replayT,
    replayTRef,
    rosterFileRef,
    rubricScores,
    saveCurrentPlan,
    seatCap,
    seatFilter,
    seatMap,
    secondaryTracks,
    selectedCatalogUnit,
    selectedClassId,
    selectedDimId,
    selectedSampleIdx,
    selectedSeatNo,
    selectedTemplateId,
    selectedTierIdx,
    semesterTemplates,
    sendControl,
    setActivePlanUnitIdx,
    setAddStudName,
    setAddStudNo,
    setBatchBillingMode,
    setBatchName,
    setClassSubTab,
    setClub430StudentInput,
    setCompact45View,
    setConfirmState,
    setCopyTargetClassId,
    setDetailTab,
    setDisplayMode,
    setDocModal,
    setDragOverSeat,
    setDraggingStudentNo,
    setEditingPlanId,
    setEvalComment,
    setEvalUnitId,
    setFilters,
    setFrameworkTab,
    setFullscreenReplay,
    setImportErrors,
    setImportingSemester,
    setLabClaimMode,
    setLectureModal,
    setLibraryView,
    setLicStatus,
    setMeterStatus,
    setModalPlans,
    setModuleFilter,
    setMoreMenuOpen,
    setNewClassGrade,
    setNewClassModal,
    setNewClassName,
    setNewPwd,
    setOldPwd,
    setOnlyUnlocked,
    setPfStudentNo,
    setPlanTitle,
    setPlanUnits,
    setReplayPlaying,
    setReplayRunId,
    setReplayT,
    setRubricScores,
    setSeatFilter,
    setSelectedClassId,
    setSelectedDimId,
    setSelectedSampleIdx,
    setSelectedSeatNo,
    setSelectedTemplateId,
    setSelectedTierIdx,
    setSelectedUnitId,
    setShowAddUnitPicker,
    setShowClearAllModal,
    setShowCopyModal,
    setShowSemesterModal,
    setShowStartClassModal,
    setShowTempSeatModal,
    setStartClassId,
    setStartPlanId,
    setTab,
    setTempSeatStudents,
    showAddUnitPicker,
    showClearAllModal,
    showCopyModal,
    showSemesterModal,
    showStartClassModal,
    showTempSeatModal,
    startClassId,
    startPlanId,
    studentByNo,
    students,
    tab,
    tempSeatStudents,
    unseatedStudents,
    virtualRobots,
  };

  return {
    portalCtx,
    previewInput,
    setPreviewInput,
    authed,
    setAuthed,
    demoMode,
    demoTeacherCreds,
    loginUser,
    setLoginUser,
    loginPass,
    setLoginPass,
    loginErr,
    setLoginErr,
    loggingIn,
    handleLogin,
    teacherName,
    wsConnected,
    licStatus,
    tab,
    setTab,
    helpQueue,
    confirmState,
    setConfirmState,
    toast,
    setToast,
    clearShowcaseHandoffStorage,
  };
}

export const TeacherPortal: React.FC<{ onGoHome: () => void }> = ({ onGoHome }) => {
  const { messages, tx, tDyn } = useI18n();
  const {
    portalCtx,
    previewInput,
    setPreviewInput,
    authed,
    setAuthed,
    demoMode,
    demoTeacherCreds,
    loginUser,
    setLoginUser,
    loginPass,
    setLoginPass,
    loginErr,
    setLoginErr,
    loggingIn,
    handleLogin,
    teacherName,
    wsConnected,
    licStatus,
    tab,
    setTab,
    helpQueue,
    confirmState,
    setConfirmState,
    toast,
    setToast,
    clearShowcaseHandoffStorage,
  } = useTeacherPortalState(onGoHome);

  // 全屏学生端预览覆盖层
  if (previewInput) {
    return (
      <React.Suspense
        fallback={
          <div className="flex h-screen w-full items-center justify-center bg-[#F3F6FA] text-sm font-semibold text-[#475569]">
            {tx('正在载入学生视角预览...', 'A carregar pré-visualização do aluno...', 'Loading student preview...', '正在載入學生視角預覽...')}
          </div>
        }
      >
        <StudentFlow preview={previewInput} onGoHome={() => setPreviewInput(null)} />
      </React.Suspense>
    );
  }

  // 教师登录页
  if (!authed) {
    return (
      <AuthLoginPage
        variant="teacher"
        topBarRoleLabel={tx('教师端 · 登录', 'Professor · Entrar', 'Teacher · Sign In', '教師端 · 登入')}
        onGoHome={onGoHome}
        roleTitle={tx('科创教室 · 教师端', 'Sala Maker · Professor', 'Maker Classroom · Teacher', '科創教室 · 教師端')}
        roleMeta={tx('备课 · 课堂 · 3D 投屏重放', 'Planificação · Aula · Projeção 3D', 'Lesson Prep · Live Class · 3D Replay', '備課 · 課堂 · 3D 投屏重放')}
        formTitle={tx('教师登录', 'Início de Sessão Docente', 'Teacher Sign In', '教師登入')}
        formHint={
          demoTeacherCreds
            ? tx(
                '在线体验示例：已自动填入演示教师账号与密码，可直接点击登录',
                'Demonstração online: conta e palavra-passe docente preenchidas — clica em Entrar.',
                'Online demo: teacher credentials pre-filled — click Sign In directly.',
                '線上體驗範例：已自動填入示範教師帳號與密碼，可直接點擊登入',
              )
            : tx('请输入教师账号与密码', 'Introduz a tua conta docente e palavra-passe', 'Enter your teacher username and password', '請輸入教師帳號與密碼')
        }
        usernameLabel={tx('账号', 'Utilizador', 'Username', '帳號')}
        usernamePlaceholder={tx('请输入教师账号', 'Introduz o utilizador docente', 'Enter teacher username', '請輸入教師帳號')}
        username={loginUser}
        onUsernameChange={setLoginUser}
        password={loginPass}
        onPasswordChange={setLoginPass}
        submitLabel={tx('登录教师端', 'Entrar na Consola Docente', 'Sign In to Teacher Console', '登入教師端')}
        submitting={loggingIn}
        errorMsg={loginErr}
        onSubmit={(e) => void handleLogin(e)}
        demoUser={demoTeacherCreds?.username}
        demoPass={demoTeacherCreds?.password}
        onFillDemo={
          demoTeacherCreds
            ? () => {
                setLoginUser(demoTeacherCreds.username);
                setLoginPass(demoTeacherCreds.password);
                setLoginErr(null);
              }
            : undefined
        }
      />
    );
  }

  const navItems: Array<{ id: TeacherTab; label: string; Icon: React.ElementType; badge?: number }> = [
    { id: 'classes', label: messages.teacher.navClasses, Icon: Users },
    { id: 'library', label: messages.teacher.navLibrary, Icon: Library },
    { id: 'prep', label: messages.teacher.navPrep, Icon: ClipboardList },
    { id: 'classroom', label: messages.teacher.navClassroom, Icon: MonitorPlay, badge: helpQueue.length || undefined },
    { id: 'portfolio', label: messages.teacher.navPortfolio, Icon: FileText },
    { id: 'batch', label: messages.teacher.navBatch, Icon: Compass },
    { id: 'lab_ops', label: tx('机房运维', 'Gestão da Sala', 'Lab Ops', '機房運維'), Icon: Cpu },
    { id: 'settings', label: messages.teacher.navSettings, Icon: Settings },
  ];

  return (
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel={messages.roles.teacher}
        subtitle={`${teacherName || messages.roles.teacher} · ${messages.brand.tierMaker}`}
        connected={wsConnected}
        showLanguageSwitcher={false}
        onGoHome={onGoHome}
        rightSlot={
          <>
            <LanguageSwitcher variant="compact" />
            <button
              type="button"
              onClick={() => {
                setAuthToken('teacher', null);
                clearShowcaseHandoffStorage();
                setAuthed(false);
                portalCtx.setOldPwd('');
                portalCtx.setNewPwd('');
                if (demoTeacherCreds) {
                  setLoginUser(demoTeacherCreds.username);
                  setLoginPass(demoTeacherCreds.password);
                } else {
                  setLoginPass('');
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569] ring-1 ring-[#E2E8F0] transition hover:bg-[#FFF3EC] hover:text-[#EA5B18] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              {tx('退出登录', 'Sair', 'Sign Out', '登出')}
            </button>
          </>
        }
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* 左侧竖排导航（精确对应线框图 W07–W11） */}
        <aside className="no-print flex w-[172px] shrink-0 flex-col gap-1 border-r border-[#E2E8F0]/60 bg-white/55 p-2.5 backdrop-blur-xl">
          {navItems.map(({ id, label, Icon, badge }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`yq-nav-item flex items-center justify-between gap-1.5 rounded-xl px-3 py-2.5 text-left text-[14px] font-bold leading-snug cursor-pointer ${
                  active
                    ? 'yq-nav-item-active'
                    : 'text-[#475569] hover:bg-white/70 hover:text-[#0F172A]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
                {badge ? (
                  <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#EA5B18] px-1 text-[11px] font-black text-white">
                    {badge}
                  </span>
                ) : null}
              </button>
            );
          })}
          <div className="mt-auto rounded-xl border border-[#E2E8F0] bg-white/70 p-2.5 text-[11px] text-[#475569]">
            <div className="font-bold text-[#0F172A]">{tx('隐私保护', 'Privacidade', 'Privacy', '隱私保護')}</div>
            <div className="mt-0.5 leading-snug">
              {tx(
                '花名册与作品仅存校内，绝不上传外网。',
                'Pautas e trabalhos ficam na escola e nunca saem da rede local.',
                'Rosters and works stay on campus and never leave the local network.',
                '花名冊與作品僅存校內，絕不上傳外網。',
              )}
            </div>
          </div>
        </aside>

        {/* 主内容区 */}
        <main className="flex-1 min-w-0 overflow-y-auto px-5 py-5 lg:px-8 lg:py-7 [&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[1680px]">
          {(() => {
            const cp = licStatus?.cloud_policy as
              | {
                  locked?: boolean;
                  lock_reason?: string | null;
                  announcement?: string | null;
                  renewal_alert?: {
                    level?: string;
                    days_remaining?: number;
                    expire_at?: string;
                    message?: string | null;
                  } | null;
                }
              | undefined;
            if (!cp) return null;
            const alert = cp.renewal_alert;
            const localExpired = Boolean((licStatus?.license_eval as { expired?: boolean } | undefined)?.expired);
            const showRenewalBanner = alert && alert.level && alert.level !== 'ok' && !localExpired;
            return (
              <>
                {cp.locked && (
                  <div className="mb-3 flex items-center gap-2 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-2.5 text-xs font-bold text-[#B91C1C]">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      {tx('总部云控锁定提示：', 'Bloqueio na nuvem: ', 'HQ Cloud Lock: ', '總部雲控鎖定提示：')}
                      {cp.lock_reason
                        ? tDyn(cp.lock_reason)
                        : tx(
                            '本校新开课服务已由总部暂时锁定，请联系客服解冻',
                            'O início de novas aulas foi temporariamente bloqueado pela sede. Contacta o suporte.',
                            'Starting new classes has been temporarily locked by HQ. Contact support to unlock.',
                            '本校新開課服務已由總部暫時鎖定，請聯絡客服解凍',
                          )}
                    </span>
                  </div>
                )}
                {cp.announcement && (
                  <div className="mb-3 flex items-center gap-2 rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA] px-4 py-2.5 text-xs font-bold text-[#0E3386]">
                    <BellRing className="h-4 w-4 shrink-0" />
                    <span>
                      {tx('总部通知：', 'Aviso da sede: ', 'HQ Notice: ', '總部通知：')}
                      {tDyn(cp.announcement)}
                    </span>
                  </div>
                )}
                {showRenewalBanner && (
                  <div
                    role="status"
                    className={`mb-3 flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-bold ${
                      alert.level === 'urgent' || alert.level === 'expired'
                        ? 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
                        : 'border-[#F4C4AC] bg-[#FFF8F3] text-[#9A3412]'
                    }`}
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      {alert.message
                        ? tDyn(alert.message)
                        : tx(
                            `服务授权将于 ${alert.expire_at ?? ''} 到期（剩余 ${alert.days_remaining ?? 0} 天），请及时安排续费`,
                            `A licença expira em ${alert.expire_at ?? ''} (${alert.days_remaining ?? 0} dias restantes).`,
                            `Service license expires on ${alert.expire_at ?? ''} (${alert.days_remaining ?? 0} days remaining).`,
                            `服務授權將於 ${alert.expire_at ?? ''} 到期（剩餘 ${alert.days_remaining ?? 0} 天），請及時安排續費`,
                          )}
                    </span>
                  </div>
                )}
              </>
            );
          })()}
          {(() => {
            const ev = licStatus?.license_eval as
              | { expired?: boolean; expiring_soon?: boolean; days_until_expiry?: number | null; expire_at?: string | null; license_type?: string }
              | undefined;
            if (!ev) return null;
            if (ev.expired) {
              const licKindZh = ev.license_type === 'demo' ? '测试' : '年租';
              const licKindTw = ev.license_type === 'demo' ? '測試' : '年租';
              const licKindPt = ev.license_type === 'demo' ? 'de demonstração' : 'anual';
              const licKindEn = ev.license_type === 'demo' ? 'demo' : 'annual';
              return (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-xs font-bold text-[#B91C1C]">
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {tx(
                      `当前${licKindZh}授权已于 ${ev.expire_at} 到期，暂不能新开课或下发任务，历史作品与学习档案仍可查看和导出。请联系总部授权中心续期后在「设置」中点击联网刷新。`,
                      `A licença ${licKindPt} expirou em ${ev.expire_at}. Não é possível iniciar novas aulas ou enviar tarefas, mas os trabalhos e portefólios anteriores continuam visíveis e exportáveis. Renova a licença e atualiza em Definições.`,
                      `Your ${licKindEn} license expired on ${ev.expire_at}. Starting new classes and dispatching tasks are paused, while past works and portfolios remain viewable and exportable. Renew and click Refresh in Settings.`,
                      `目前${licKindTw}授權已於 ${ev.expire_at} 到期，暫不能新開課或下發任務，歷史作品與學習檔案仍可檢視和匯出。請聯絡總部授權中心續期後在「設定」中點擊聯網重新整理。`,
                    )}
                  </span>
                </div>
              );
            }
            if (ev.expiring_soon) {
              return (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-2.5 text-xs font-bold text-[#9A3412]">
                  <span className="flex items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0 text-[#EA5B18]" />
                    {tx(
                      `授权将于 ${ev.expire_at} 到期（剩余约 ${ev.days_until_expiry} 天），请提前联系管理员续期。`,
                      `A licença expira em ${ev.expire_at} (cerca de ${ev.days_until_expiry} dias restantes). Contacta o administrador para renovar.`,
                      `License expires on ${ev.expire_at} (about ${ev.days_until_expiry} days left). Contact your administrator to renew.`,
                      `授權將於 ${ev.expire_at} 到期（剩餘約 ${ev.days_until_expiry} 天），請提前聯絡管理員續期。`,
                    )}
                  </span>
                </div>
              );
            }
            return null;
          })()}
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-[#64748B]">
                {tx('正在加载模块…', 'A carregar módulo…', 'Loading module…', '正在載入模組…')}
              </div>
            }
          >
            {tab === 'classes' && <TeacherClassesTab ctx={portalCtx} />}
            {tab === 'library' && <TeacherLibraryTab ctx={portalCtx} />}
            {tab === 'prep' && <TeacherPrepTab ctx={portalCtx} />}
            {tab === 'classroom' && <TeacherClassroomTab ctx={portalCtx} />}
            {tab === 'portfolio' && <TeacherPortfolioTab ctx={portalCtx} />}
            {tab === 'lab_ops' && <TeacherLabOpsTab onNotify={portalCtx.notify} onAuthErr={portalCtx.handleTeacherAuthErr} />}
            {(tab === 'batch' || tab === 'settings') && <TeacherBatchSettingsTab ctx={portalCtx} />}
          </Suspense>
        </main>
      </div>

      <Suspense fallback={null}>
        {portalCtx.reviewTarget && <TeacherWorkReview target={portalCtx.reviewTarget} onClose={() => portalCtx.setReviewTarget(null)} />}
        <TeacherModals ctx={portalCtx} />
        <TeacherLectureModal ctx={portalCtx} />
      </Suspense>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        inputConfig={confirmState?.inputConfig}
        onConfirm={(v) => confirmState?.onConfirm(v)}
        onCancel={() => setConfirmState(null)}
      />

      {toast && (
        <ToastBanner
          text={toast.text}
          tone={toast.tone}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
