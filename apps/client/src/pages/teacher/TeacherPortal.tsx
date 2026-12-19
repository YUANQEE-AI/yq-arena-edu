import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

const SimViewport3D = React.lazy(() =>
  import('../../sim3d/SimViewport3D').then((m) => ({ default: m.SimViewport3D })),
);
const StudentFlow = React.lazy(() =>
  import('../student/StudentFlow').then((m) => ({ default: m.StudentFlow })),
);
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

type TeacherTab = 'classes' | 'library' | 'prep' | 'classroom' | 'portfolio' | 'batch' | 'settings';

interface ClassItem {
  class_id: string;
  name: string;
  grade: string;
  teacher_name: string;
  display_mode: 'name' | 'student_no';
  semester: string;
  archived: boolean;
  is_batch: boolean;
  billing_mode?: MeterBillingMode | null;
  student_count: number;
}

interface StudentRow {
  student_no: string;
  name: string;
  class_id: string;
  status: string;
}

interface CatalogUnit {
  unit_id: string;
  title: string;
  pack_id: string;
  pack_name: string;
  pack_type: string;
  authorized: boolean;
  scene_id: string;
  scene_name: string;
  model_id: string;
  levels: { min: DifficultyLevel; max: DifficultyLevel; default: DifficultyLevel };
  grades: string;
  duration_min: number;
  domain: string;
  summary: string;
  curriculum_standards?: string[];
  gd_2plus1_grade?: string;
  competition_tags?: string[];
  objectives?: string[];
  safety?: string;
  whitelist?: string[];
  params?: TaskDescription['params'];
  rubric?: TaskDescription['rubric'];
  anchors?: TaskDescription['scene']['anchors'];
  teacher_guide_md?: string;
  slide_outline?: string[];
  module_id?: string;
  module_name?: string;
  lesson?: LessonContent;
}

interface PlanRow {
  plan_id: string;
  class_id: string;
  title: string;
  units: LessonPlanUnitConfig[];
  prep_duration_s: number;
  updated_at: string;
}

interface ActiveSessionInfo {
  session_id: string;
  class_id: string;
  plan_id: string;
  class_code: string;
  active_unit_index: number;
  paused: boolean;
  focus_locked?: boolean;
  locked_seats?: number[];
  black_screen?: boolean;
  black_screen_seats?: number[];
  input_locked?: boolean;
  input_locked_seats?: number[];
  status: string;
  started_at: string;
  class_name: string;
  plan_title: string;
  is_batch: boolean;
  units: Array<{ unit_id: string; title: string; level: DifficultyLevel }>;
  active_unit_id: string;
  active_unit_title: string;
  absent_nos: string[];
}

interface ReplayPayload {
  seat_no: number;
  display_names: string[];
  task: TaskDescription;
  scene: SceneDefinition;
  runs: RunRecord[];
  selected_run: RunRecord | null;
  work: { status: string; auto_submitted?: boolean } | null;
  snapshots: Array<{ snapshot_id: string; reason: string; created_at: string }>;
}

interface PortfolioData {
  school_name: string;
  student_no: string;
  name: string;
  class_id: string;
  class_name: string;
  semester: string;
  archived: boolean;
  completed_units: number;
  earned_badges_count?: number;
  earned_badges?: Array<{ unit_id: string; unit_title: string; badge_name: string; earned_at: string }>;
  total_runs: number;
  total_helps: number;
  units: Array<{
    unit_id: string;
    title: string;
    scene_name: string;
    run_count: number;
    help_count: number;
    best_outcome: string | null;
    best_duration_s: number | null;
    auto_score_ref: number | null;
    quiz_passed?: boolean;
    quiz_correct?: number;
    quiz_total?: number;
    badge_name?: string | null;
    teacher_grade: RubricGrade | null;
    comment: string;
    rubric_scores: Array<{ item: string; weight: number; grade: RubricGrade }>;
    rubric_template: Array<{ item: string; weight: number }>;
  }>;
  timeline: Array<{
    kind: 'run' | 'help';
    id: string;
    unit_id: string;
    unit_title: string;
    t: string;
    seat_no: number;
    outcome: string;
    duration_s: number;
    auto_score: number;
  }>;
}

const CAT_ORDER: BlockCategory[] = ['task', 'motion', 'manipulation', 'transport', 'perception', 'control', 'robot_action'];

export const TeacherPortal: React.FC<{ onGoHome: () => void }> = ({ onGoHome }) => {
  const [authed, setAuthed] = useState(Boolean(getAuthToken('teacher')));
  const [demoMode, setDemoMode] = useState<boolean>(() => isDemoMode());
  const [teacherName, setTeacherName] = useState(sessionStorage.getItem('yq_teacher_name') || '教师');
  const [loginUser, setLoginUser] = useState(() => (isDemoMode() ? 'teacher' : ''));
  const [loginPass, setLoginPass] = useState(() => (isDemoMode() ? 'teacher123' : ''));
  const [loginErr, setLoginErr] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<{ runtime_mode?: 'production' | 'demo' }>('/api/v1/discovery', {
      allowWhenSimOffline: true,
    })
      .then((d) => {
        const isD = d.runtime_mode === 'demo';
        setRuntimeMode(isD ? 'demo' : 'production');
        setDemoMode(isD);
        if (isD) {
          setLoginUser((cur) => cur || 'teacher');
          setLoginPass((cur) => cur || 'teacher123');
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
  const [libraryView, setLibraryView] = useState<'units' | 'framework'>('units');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [frameworkTab, setFrameworkTab] = useState<'dimensions' | 'tiers' | 'samples' | 'pacing'>('dimensions');
  const [selectedDimId, setSelectedDimId] = useState<string>('embodiment');
  const [selectedTierIdx, setSelectedTierIdx] = useState<number>(1);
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
  const [planTitle, setPlanTitle] = useState('新课堂计划');
  const [planUnits, setPlanUnits] = useState<LessonPlanUnitConfig[]>([]);
  const [activePlanUnitIdx, setActivePlanUnitIdx] = useState(0);
  const [copyTargetClassId, setCopyTargetClassId] = useState('');
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [showAddUnitPicker, setShowAddUnitPicker] = useState(false);
  const prepStartRef = useRef<number>(Date.now());
  const [prepElapsedS, setPrepElapsedS] = useState(0);

  // 实时课堂看板与投屏（W10）
  const [activeSession, setActiveSession] = useState<ActiveSessionInfo | null>(null);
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
  const [elapsedText, setElapsedText] = useState('00:00');

  // 档案与评价（W11）
  const [pfStudentNo, setPfStudentNo] = useState<string>('20230207');
  const [portfolio, setPortfolio] = useState<PortfolioData | null>(null);
  const [evalUnitId, setEvalUnitId] = useState<string>('BASE-XQ-03');
  const [rubricScores, setRubricScores] = useState<Array<{ item: string; weight: number; grade: RubricGrade }>>([]);
  const [evalComment, setEvalComment] = useState('');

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
    setLoginErr(null);
    try {
      const resp = await apiRequest<{ ok: true; token: string; user: { display_name: string } }>('/api/v1/auth/login', {
        method: 'POST',
        body: { username: loginUser, password: loginPass, role: 'teacher' },
      });
      setAuthToken('teacher', resp.token);
      sessionStorage.setItem('yq_teacher_name', resp.user.display_name);
      setTeacherName(resp.user.display_name);
      setAuthed(true);
    } catch (err) {
      setLoginErr(err instanceof ApiError ? `${err.code ?? ''} ${err.message}` : '登录失败');
    }
  };

  const handleTeacherAuthErr = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      setAuthToken('teacher', null);
      setAuthed(false);
      setLoginErr('登录状态已失效，请重新登录教师账号。');
      return true;
    }
    return false;
  }, []);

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
    const r = await apiRequest<{
      class: ClassItem;
      students: StudentRow[];
      seat_map: Record<number, string[]>;
      seat_capacity: number;
    }>(`/api/v1/classes/${cid}/roster`, { role: 'teacher' });
    setStudents(r.students);
    setSeatMap(r.seat_map);
    setSeatCap(r.seat_capacity);
    setDisplayMode(r.class.display_mode);
    if (r.students.length === 0) {
      setPfStudentNo('');
      setPortfolio(null);
    } else if (!r.students.some((s) => s.student_no === pfStudentNo)) {
      setPfStudentNo(r.students[0].student_no);
    }
  }, [pfStudentNo]);

  const loadAllCatalog = useCallback(async () => {
    const r = await apiRequest<{
      units: CatalogUnit[];
      custom_scenes: Array<{ scene_id: string; name: string; authorized: boolean }>;
      framework?: typeof CURRICULUM_FRAMEWORK;
    }>('/api/v1/curriculum/catalog', { role: 'teacher' });
    setAllCatalogUnits(r.units);
    setCustomScenes(r.custom_scenes);
    if (r.framework) setCurriculumFramework(r.framework);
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
    setPlans(list);
    return list;
  }, [fetchPlansRaw]);

  const loadActiveSession = useCallback(async () => {
    const r = await apiRequest<{
      session: ActiveSessionInfo | null;
      seats?: SeatDashboardItem[];
      help_queue?: HelpRecord[];
    }>('/api/v1/sessions/active', { role: 'teacher' });
    setActiveSession(r.session);
    if (r.seats) setDashSeats(r.seats);
    setHelpQueue(r.session ? (r.help_queue ?? []) : []);
  }, []);

  const loadSeatReplay = useCallback(async (sessionId: string, seatNo: number, runId?: string) => {
    const seq = ++replaySeqRef.current;
    const qs = new URLSearchParams({ seat_no: String(seatNo) });
    if (runId) qs.set('run_id', runId);
    const r = await apiRequest<ReplayPayload & { ok: true }>(`/api/v1/sessions/${sessionId}/replay?${qs.toString()}`, {
      role: 'teacher',
    });
    if (seq !== replaySeqRef.current) return;
    setReplayData(r);
    setReplayRunId(r.selected_run?.run_id ?? '');
    setReplayT(0);
    setReplayPlaying(true);
  }, []);

  const loadPortfolio = useCallback(async (sno: string) => {
    if (!sno) {
      setPortfolio(null);
      return;
    }
    const r = await apiRequest<{ portfolio: PortfolioData }>(`/api/v1/portfolios/${sno}`, { role: 'teacher' });
    setPortfolio(r.portfolio);
    const u = r.portfolio.units.find((x) => x.unit_id === evalUnitId) ?? r.portfolio.units[0];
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
  }, [evalUnitId]);

  const allCatalogUnitsRef = useRef(allCatalogUnits);
  allCatalogUnitsRef.current = allCatalogUnits;

  // 登录后初始化数据 & 建立 WebSocket 看板监听
  useEffect(() => {
    if (!authed) return;
    void loadClasses().catch((e) => { if (!handleTeacherAuthErr(e)) notify('加载班级失败', 'warn'); });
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

    const ws = openClassroomWebSocket({
      role: 'teacher',
      onStatusChange: setWsConnected,
      onMessage: (msg) => {
        if (msg.event === 'session_started') {
          void loadActiveSession();
        } else if (msg.event === 'dashboard_refresh') {
          const ended = msg.status === 'ended';
          setDashSeats((msg.seats as SeatDashboardItem[]) ?? []);
          setHelpQueue(ended ? [] : ((msg.help_queue as HelpRecord[]) ?? []));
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
          if (ended) setActiveSession(null);
        }
      },
    });
    return () => ws.close();
  }, [authed]);

  // 切换班级时总是同步重置当前编辑中的课堂计划，防止跨班误覆盖原班级计划
  useEffect(() => {
    if (!authed || !selectedClassId) return;
    let cancelled = false;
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
          setPlanTitle('第 1 课 · 新课堂计划');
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
    ? `${selectedSeatSnapshot.run_count}:${selectedSeatSnapshot.last_run_id ?? ''}:${selectedSeatSnapshot.status}`
    : '';

  useEffect(() => {
    if (authed && activeSession && tab === 'classroom') {
      void loadSeatReplay(activeSession.session_id, selectedSeatNo);
    }
  }, [authed, activeSession?.session_id, activeSession?.active_unit_id, selectedSeatNo, selectedSeatLiveKey, tab]);

  useEffect(() => {
    if (authed && tab === 'portfolio' && pfStudentNo) {
      void loadPortfolio(pfStudentNo);
    }
  }, [authed, tab, pfStudentNo]);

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
      notify('加载单元预览失败', 'warn');
    }
  };

  // 全屏学生端预览覆盖层
  if (previewInput) {
    return (
      <React.Suspense
        fallback={
          <div className="flex h-screen w-full items-center justify-center bg-[#F3F6FA] text-sm font-semibold text-[#475569]">
            正在载入学生视角预览...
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
        topBarRoleLabel="教师端 · 登录"
        onGoHome={onGoHome}
        roleTitle="科创教室 · 教师端"
        roleMeta="备课 · 课堂 · 3D 投屏重放"
        formTitle="教师登录"
        formHint="输错 5 次将锁定 5 分钟"
        usernameLabel="账号"
        usernamePlaceholder="请输入教师账号"
        username={loginUser}
        onUsernameChange={setLoginUser}
        password={loginPass}
        onPasswordChange={setLoginPass}
        submitLabel="登录教师端"
        errorMsg={loginErr}
        onSubmit={(e) => void handleLogin(e)}
        {...(demoMode
          ? {
              demoUser: 'teacher',
              demoPass: 'teacher123',
              onFillDemo: () => {
                setLoginUser('teacher');
                setLoginPass('teacher123');
                setLoginErr(null);
              },
            }
          : {})}
      />
    );
  }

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
        notify(`第 ${targetSeat} 号座位最多排 2 名学生`, 'warn');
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
    notify(targetSeat ? `已将 ${studentByNo.get(studentNo)?.name ?? studentNo} 排到 ${String(targetSeat).padStart(2, '0')} 号座` : '已移回未排座列表');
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
      notify(`导入完成：成功 ${res.imported_count} 人${res.errors.length ? `，错误 ${res.errors.length} 行` : ''}`, res.errors.length ? 'warn' : 'ok');
    } catch (err) {
      notify(err instanceof Error ? err.message : '导入失败', 'warn');
    }
  };

  const addUnitToPrep = (u: CatalogUnit) => {
    if (!u.authorized) {
      notify('该课程包尚未开通，如需使用请联系学校管理员开通', 'warn');
      return;
    }
    if (planUnits.length >= 2) {
      notify('一节课最多编排 2 个单元', 'warn');
      return;
    }
    const maxP = maxOpenParamsForLevel(u.levels.default);
    const cfg: LessonPlanUnitConfig = {
      unit_id: u.unit_id,
      level: u.levels.default,
      allowed_blocks: u.whitelist ? [...u.whitelist] : ['start_task', 'goto'],
      open_params: (u.params ?? []).slice(0, maxP).map((p) => ({ ...p })),
      enable_python_view: u.levels.default >= 3,
      override_scene_id: null,
      weight_ranges: u.levels.default === 4 ? { 完成: { min: 0.3, max: 0.8, default: 0.6 }, 用时: { min: 0.1, max: 0.5, default: 0.2 }, 无碰撞: { min: 0.1, max: 0.5, default: 0.2 } } : undefined,
    };
    setPlanUnits((prev) => [...prev, cfg]);
    setActivePlanUnitIdx(planUnits.length);
    setTab('prep');
    setShowAddUnitPicker(false);
    notify(`已将「${u.title}」加入备课计划`);
  };

  const saveCurrentPlan = async () => {
    if (planUnits.length === 0) {
      notify('请先添加至少 1 个单元', 'warn');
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
      notify('课堂计划已保存');
      return r.plan_id;
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'warn');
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
      if (action === 'end') notify('已下课，所有未提交作品已自动提交并已自动解除学生防脱离锁屏');
      else if (action === 'pause') notify('已暂停全班，学生端显示「请看老师」');
      else if (action === 'resume') notify('已恢复全班操作');
      else if (action === 'focus_lock') notify('已开启全班防脱离专注锁屏（桌面端同步启用底层禁键与防强杀守护）');
      else if (action === 'focus_unlock') notify('已解除全班防脱离专注锁屏');
      else if (action === 'black_screen_all') notify('已开启全班肃静黑屏，学生机屏幕与操作已锁定');
      else if (action === 'unblack_screen_all') notify('已解除全班肃静黑屏');
      else if (action === 'black_screen_seat') notify(`已对 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位开启肃静黑屏`);
      else if (action === 'unblack_screen_seat') notify(`已解除 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位黑屏`);
      else if (action === 'lock_input_all') notify('已锁定全班机位键鼠操作');
      else if (action === 'unlock_input_all') notify('已解锁全班机位键鼠操作');
      else if (action === 'lock_input_seat') notify(`已锁定 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位键鼠`);
      else if (action === 'unlock_input_seat') notify(`已解锁 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位键鼠`);
      else if (action === 'launch_client_all') notify('已向全部在线守护代理发送远程拉起客户端指令');
      else if (action === 'launch_client_seat') notify(`已向 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位发送远程拉起客户端指令`);
      else if (action === 'reboot_all') notify('已下发全班终端定时重启指令（10 秒倒计时，可在更多菜单取消）', 'warn');
      else if (action === 'shutdown_all') notify('已下发全班终端定时关机指令（10 秒倒计时，可在更多菜单取消）', 'warn');
      else if (action === 'reboot_seat') notify(`已向 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位下发 10 秒倒计时重启指令`, 'warn');
      else if (action === 'shutdown_seat') notify(`已向 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位下发 10 秒倒计时关机指令`, 'warn');
      else if (action === 'cancel_power_all') notify('已向全班下发取消定时关机/重启指令');
      else if (action === 'lock_seat') notify(`已单独锁定 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位`);
      else if (action === 'unlock_seat') notify(`已解锁 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位`);
      else if (action === 'recall_seat') notify(`已向 ${String(extra?.seat_no ?? '').padStart(2, '0')} 号机位发送强制唤回指令`);
      else if (action === 'recall_all') notify('已向全班学生端发送唤回指令');
      else if (action === 'reset_all') notify('已复位全班场景（保留学生积木）');
      else if (action === 'clear_all') notify('已清空全班编辑区，清空前作品快照已自动保存');
      else if (action === 'dispatch_unit') notify('已向全班下发下一单元');
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'warn');
    }
  };

  const navItems: Array<{ id: TeacherTab; label: string; Icon: React.ElementType; badge?: number }> = [
    { id: 'classes', label: '班级与排座', Icon: Users },
    { id: 'library', label: '课程库', Icon: Library },
    { id: 'prep', label: '备课与课标', Icon: ClipboardList },
    { id: 'classroom', label: '课堂总控', Icon: MonitorPlay, badge: helpQueue.length || undefined },
    { id: 'portfolio', label: '学习档案', Icon: FileText },
    { id: 'batch', label: '研学/430计次', Icon: Compass },
    { id: 'settings', label: '设置', Icon: Settings },
  ];

  const visibleCatalogUnits = onlyUnlocked ? catalogUnits.filter((u) => u.authorized) : catalogUnits;
  const selectedCatalogUnit =
    visibleCatalogUnits.find((u) => u.unit_id === selectedUnitId) ?? visibleCatalogUnits[0];
  const prepCatalogPool = allCatalogUnits.length > 0 ? allCatalogUnits : catalogUnits;
  const normalClasses = classes.filter((c) => !c.is_batch);
  const batchClasses = classes.filter((c) => c.is_batch);

  return (
    <div className="flex h-screen flex-col overflow-hidden yq-page-canvas">
      <AppTopBar
        roleLabel="教师端"
        subtitle={`${teacherName} · 科创教室`}
        connected={wsConnected}
        onGoHome={onGoHome}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setAuthToken('teacher', null);
              setAuthed(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569] ring-1 ring-[#E2E8F0] transition hover:bg-[#FFF3EC] hover:text-[#EA5B18] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出登录
          </button>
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
                className={`yq-nav-item flex items-center justify-between rounded-xl px-3.5 py-2.5 text-[15px] font-bold cursor-pointer ${
                  active
                    ? 'yq-nav-item-active'
                    : 'text-[#475569] hover:bg-white/70 hover:text-[#0F172A]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-4 w-4" />
                  {label}
                </span>
                {badge ? (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#EA5B18] px-1 text-[11px] font-black text-white">
                    {badge}
                  </span>
                ) : null}
              </button>
            );
          })}
          <div className="mt-auto rounded-xl border border-[#E2E8F0] bg-white/70 p-2.5 text-[11px] text-[#475569]">
            <div className="font-bold text-[#0F172A]">隐私保护</div>
            <div className="mt-0.5 leading-snug">花名册与作品仅存校内，绝不上传外网。</div>
          </div>
        </aside>

        {/* 主内容区 */}
        <main className="flex-1 min-w-0 overflow-y-auto px-5 py-5 lg:px-8 lg:py-7 [&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[1680px]">
          {(() => {
            const ev = licStatus?.license_eval as
              | { expired?: boolean; expiring_soon?: boolean; days_until_expiry?: number | null; expire_at?: string | null; license_type?: string }
              | undefined;
            if (!ev) return null;
            if (ev.expired) {
              return (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F5BDBD] bg-[#FEECEB] px-4 py-3 text-xs font-bold text-[#B91C1C]">
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    当前{ev.license_type === 'demo' ? '演示' : '年租'}授权已于 {ev.expire_at} 到期，暂不能新开课或下发任务，历史作品与学习档案仍可查看和导出。请联系管理员导入新的离线授权文件。
                  </span>
                </div>
              );
            }
            if (ev.expiring_soon) {
              return (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-2.5 text-xs font-bold text-[#9A3412]">
                  <span className="flex items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0 text-[#EA5B18]" />
                    授权将于 {ev.expire_at} 到期（剩余约 {ev.days_until_expiry} 天），请提前联系管理员续期。
                  </span>
                </div>
              );
            }
            return null;
          })()}
          {/* ================= W07 班级、花名册与座次表 ================= */}
          {tab === 'classes' && (
            <div className="space-y-4">
              <div className="border-b border-[#E2E8F0]/70 pb-3.5">
                <h1 className="text-[26px] font-black leading-none tracking-tight text-[#0F172A]">班级</h1>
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
                          {c.name}（{c.student_count}人）{c.archived ? ' [已归档]' : ''}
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
                    新建班级
                  </button>
                  <RubberSegment
                    aria-label="班级视图切换"
                    value={classSubTab}
                    onChange={(v) => setClassSubTab(v as 'roster' | 'seating')}
                    items={[
                      { value: 'roster', label: '花名册' },
                      { value: 'seating', label: '座次表' },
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
                  <a
                    href={buildDownloadUrl(`/api/v1/classes/${selectedClassId}/roster/template`, 'teacher')}
                    className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8]"
                  >
                    <Download className="h-4 w-4" />
                    模板
                  </a>
                  <button
                    type="button"
                    disabled={currentClass?.archived}
                    onClick={() => rosterFileRef.current?.click()}
                    className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] px-3.5 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    导入花名册 (Excel)
                  </button>
                  <button
                    type="button"
                    disabled={currentClass?.archived}
                    onClick={async () => {
                      await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
                        method: 'PUT',
                        role: 'teacher',
                        body: { auto_assign: true },
                      });
                      await loadRoster(selectedClassId);
                      notify('已按学号自动排座');
                    }}
                    className="yq-btn-secondary rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm font-bold hover:bg-[#EFF3F8] disabled:opacity-40 cursor-pointer"
                  >
                    按学号排座
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-sm font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    打印
                  </button>
                  {!currentClass?.archived && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: `归档「${currentClass?.name}」？`,
                          description: '归档后将为全班学生生成本学期加密学习档案快照，班级与评价将变为只读状态（仍可随时查看与导出）。',
                          confirmLabel: '确认归档',
                          tone: 'warn',
                          onConfirm: async () => {
                            await apiRequest(`/api/v1/classes/${selectedClassId}`, {
                              method: 'PATCH',
                              role: 'teacher',
                              body: { archived: true },
                            });
                            await loadClasses();
                            await loadRoster(selectedClassId);
                            setConfirmState(null);
                            notify('班级已归档并生成学习档案快照');
                          },
                        })
                      }
                      className="yq-btn-secondary inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#475569] hover:border-[#EA5B18] hover:text-[#9A3412] cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      学期归档
                    </button>
                  )}
                </div>
              </div>

              {/* 学生端显示方式切换（TE-04：显示姓名 / 只显示学号） */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2 text-sm">
                <span className="text-[#475569]">
                  座位号与机房电脑一一对应，每个座位可拖拽安排 <strong>1 至 2 名</strong>学生。
                </span>
                <label className="flex items-center gap-2 font-semibold text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={currentClass?.archived}
                    checked={displayMode === 'student_no'}
                    onChange={async (e) => {
                      const mode = e.target.checked ? 'student_no' : 'name';
                      setDisplayMode(mode);
                      await apiRequest(`/api/v1/classes/${selectedClassId}/seating`, {
                        method: 'PUT',
                        role: 'teacher',
                        body: { display_mode: mode },
                      });
                      notify(mode === 'student_no' ? '学生端将只显示学号' : '学生端将显示学生姓名');
                    }}
                  />
                  学生端只显示学号（保护隐私）
                </label>
              </div>

              {importErrors.length > 0 && (
                <div className="rounded-xl border border-[#F5BDBD] bg-[#FEECEB] p-3 text-sm text-[#B91C1C]">
                  <div className="flex items-center justify-between font-bold">
                    <span>花名册导入有误，请核对以下行：</span>
                    <button type="button" onClick={() => setImportErrors([])} className="text-xs underline cursor-pointer">
                      关闭
                    </button>
                  </div>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {importErrors.map((e, i) => (
                      <li key={i}>{e.message}</li>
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
                              <span className="text-sm text-[#94A3B8]">空</span>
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
                                      title="移出座位"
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
                      未排座 {unseatedStudents.length} 人
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">拖到左侧座位卡片，或点击快速填入空座</p>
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
                              入空座
                            </button>
                          )}
                        </div>
                      ))}
                      {unseatedStudents.length === 0 && (
                        <div className="rounded-xl bg-white/70 p-4 text-center text-xs text-[#475569]">
                          全班同学均已排座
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
                        placeholder="学号（本校唯一）"
                        className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm"
                      />
                      <input
                        value={addStudName}
                        onChange={(e) => setAddStudName(e.target.value)}
                        placeholder="学生姓名"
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
                            notify('已添加学生');
                          } catch (err) {
                            notify(err instanceof Error ? err.message : '添加失败', 'warn');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#EA5B18] px-4 py-1.5 text-sm font-bold text-white cursor-pointer"
                      >
                        <UserPlus className="h-4 w-4" />
                        手工新增
                      </button>
                    </div>
                  )}
                  <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#EFF3F8] text-[#334155]">
                        <tr>
                          <th className="px-4 py-2.5">学号</th>
                          <th className="px-4 py-2.5">姓名（加密存储）</th>
                          <th className="px-4 py-2.5">当前座位</th>
                          <th className="px-4 py-2.5 text-right">操作</th>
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
                                {seatEntry ? `${String(seatEntry[0]).padStart(2, '0')} 号座` : '未排座'}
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
                                  看档案
                                </button>
                                {!currentClass?.archived && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/v1/classes/${selectedClassId}/students/${s.student_no}`, {
                                        method: 'DELETE',
                                        role: 'teacher',
                                      });
                                      await loadRoster(selectedClassId);
                                      await loadClasses();
                                      notify('已从本班移除');
                                    }}
                                    className="yq-btn-text-danger yq-btn-sm text-xs font-semibold text-[#B91C1C] hover:underline cursor-pointer"
                                  >
                                    移除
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

          {/* ================= W08 课程库（具身智能课程体系总览 + 48 课实训目录） ================= */}
          {tab === 'library' && (() => {
            const visibleCatalogUnits = catalogUnits.filter((u) => {
              if (onlyUnlocked && !u.authorized) return false;
              if (moduleFilter !== 'all' && u.module_id !== moduleFilter) return false;
              return true;
            });
            return (
              <div className="space-y-4">
                {/* 顶部视图切换条：48 课实训目录 vs 具身智能课程体系总览 */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
                  <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
                    <button
                      type="button"
                      onClick={() => setLibraryView('units')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-extrabold transition cursor-pointer ${
                        libraryView === 'units'
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <Library className="h-4 w-4" />
                      48 课实训目录
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryView('framework')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-extrabold transition cursor-pointer ${
                        libraryView === 'framework'
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      <GraduationCap className="h-4 w-4" />
                      具身智能课程体系总览
                    </button>
                  </div>

                  {libraryView === 'units' && curriculumFramework && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setModuleFilter('all')}
                        className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                          moduleFilter === 'all'
                            ? 'bg-[#252C34] text-white'
                            : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                        }`}
                      >
                        全部维度
                      </button>
                      {curriculumFramework.fiveDimensions.map((dim) => (
                        <button
                          key={dim.id}
                          type="button"
                          onClick={() => setModuleFilter(dim.id)}
                          className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                            moduleFilter === dim.id
                              ? 'bg-[#0E3386] text-white'
                              : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                          }`}
                        >
                          {dim.order}. {dim.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 视图 A：具身智能课程体系交互浏览器（4 标签页，告别超长文档滚动） */}
                {libraryView === 'framework' && curriculumFramework && (() => {
                  const activeDim =
                    curriculumFramework.fiveDimensions.find((d) => d.id === selectedDimId) ??
                    curriculumFramework.fiveDimensions[0];
                  const activeDimUnits = allCatalogUnits.filter((u) => u.module_id === activeDim.id);
                  const activeTier =
                    curriculumFramework.sixTiers[Math.min(selectedTierIdx, curriculumFramework.sixTiers.length - 1)];
                  const activeSample =
                    curriculumFramework.sampleLessons[Math.min(selectedSampleIdx, curriculumFramework.sampleLessons.length - 1)];

                  return (
                    <div className="space-y-4 pb-2">
                      {/* 紧凑顶部主线横幅 + 4 项子导航标签 */}
                      <div className="rounded-2xl bg-gradient-to-r from-[#0E3386] via-[#1746A2] to-[#1E3A8A] px-5 py-4 text-white shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-bold text-blue-200">
                              {curriculumFramework.publisher} · 学术指导：{curriculumFramework.academicSupport}
                            </div>
                            <h2 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">
                              核心主线：{curriculumFramework.theme}
                            </h2>
                          </div>
                          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-white/12 p-1 backdrop-blur-xs">
                            {(
                              [
                                { id: 'dimensions', label: '五维图谱' },
                                { id: 'tiers', label: '六阶分龄' },
                                { id: 'samples', label: '五大示范课' },
                                { id: 'pacing', label: '45 分钟节奏' },
                              ] as const
                            ).map((ft) => (
                              <button
                                key={ft.id}
                                type="button"
                                onClick={() => setFrameworkTab(ft.id)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                                  frameworkTab === ft.id
                                    ? 'bg-white text-[#0E3386] shadow-xs'
                                    : 'text-blue-100 hover:bg-white/10 hover:text-white'
                                }`}
                              >
                                {ft.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          {curriculumFramework.principles.map((p, idx) => (
                            <div key={idx} className="flex items-start gap-2 rounded-xl bg-white/10 px-3 py-2 text-[11.5px] leading-snug text-blue-50">
                              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#EA5B18] text-[10px] font-black text-white">
                                {idx + 1}
                              </span>
                              <span>{p}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* 标签 1：五维螺旋图谱（点击任意维度下方实时联动该维度知识要点与实训单元） */}
                      {frameworkTab === 'dimensions' && (
                        <div className="space-y-4">
                          <div className="grid gap-3 md:grid-cols-5">
                            {curriculumFramework.fiveDimensions.map((dim) => {
                              const count = allCatalogUnits.filter((u) => u.module_id === dim.id).length;
                              const isSel = activeDim.id === dim.id;
                              return (
                                <button
                                  key={dim.id}
                                  type="button"
                                  onClick={() => setSelectedDimId(dim.id)}
                                  className={`flex flex-col justify-between rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                                    isSel
                                      ? 'border-[#0E3386] bg-[#EEF3FD]/70 shadow-sm'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#0E3386]/40'
                                  }`}
                                >
                                  <div>
                                    <div className="flex items-center justify-between">
                                      <span
                                        className={`inline-flex h-6 w-6 items-center justify-center rounded-lg text-xs font-black ${
                                          isSel ? 'bg-[#0E3386] text-white' : 'bg-[#EAEFFA] text-[#0E3386]'
                                        }`}
                                      >
                                        {dim.order}
                                      </span>
                                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#475569] ring-1 ring-[#E2E8F0]">
                                        {count} 课
                                      </span>
                                    </div>
                                    <div className="mt-2.5 text-[15px] font-black text-[#0F172A]">{dim.name}</div>
                                    <div className="text-[11px] font-medium text-[#64748B]">{dim.enName}</div>
                                    <p className="mt-1.5 text-xs leading-relaxed text-[#334155]">{dim.focus}</p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {/* 选中维度的聚焦面板：知识要点 + 对应实训单元快捷预览 */}
                          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="rounded-md bg-[#0E3386] px-2 py-0.5 text-xs font-black text-white">
                                    维度 {activeDim.order}
                                  </span>
                                  <h3 className="text-lg font-black text-[#0F172A]">{activeDim.name}</h3>
                                  <span className="text-xs font-semibold text-[#64748B]">{activeDim.enName}</span>
                                </div>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {activeDim.keyTopics.map((topic, idx) => (
                                    <span key={idx} className="rounded-lg bg-[#F5F8FF] px-2.5 py-1 text-xs font-bold text-[#0E3386] ring-1 ring-[#DCE6F7]">
                                      {topic}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setModuleFilter(activeDim.id);
                                  setLibraryView('units');
                                }}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#D44D0F] cursor-pointer"
                              >
                                在目录中筛选全部 {activeDimUnits.length} 课
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                              {activeDimUnits.slice(0, 8).map((u) => (
                                <button
                                  key={u.unit_id}
                                  type="button"
                                  onClick={() => {
                                    setModuleFilter(activeDim.id);
                                    setSelectedUnitId(u.unit_id);
                                    setLibraryView('units');
                                  }}
                                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3 text-left transition hover:border-[#0E3386] hover:bg-white cursor-pointer"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-mono text-[10.5px] font-bold text-[#64748B]">{u.unit_id}</span>
                                    <span className="text-[10.5px] font-bold text-[#0E3386]">{LEVEL_LABELS[u.levels.default].title}</span>
                                  </div>
                                  <div className="mt-1 truncate text-sm font-extrabold text-[#0F172A]">{u.title}</div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#475569]">{u.scene_name} · {getRobotSpec(u.model_id).shortName}</div>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 2：六阶精准分龄（左阶梯选择器 + 右聚焦详情卡，取代拥挤长表） */}
                      {frameworkTab === 'tiers' && activeTier && (
                        <div className="grid gap-4 lg:grid-cols-12">
                          <div className="space-y-1.5 lg:col-span-4">
                            {curriculumFramework.sixTiers.map((t, idx) => {
                              const active = selectedTierIdx === idx;
                              return (
                                <button
                                  key={t.tier}
                                  type="button"
                                  onClick={() => setSelectedTierIdx(idx)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-xl border-2 px-4 py-2.5 text-left transition cursor-pointer ${
                                    active
                                      ? 'border-[#0E3386] bg-[#EEF3FD] shadow-2xs'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      <span className={`whitespace-nowrap text-xs font-black ${active ? 'text-[#0E3386]' : 'text-[#475569]'}`}>
                                        {t.tier}
                                      </span>
                                      <span className="text-sm font-extrabold text-[#0F172A]">{t.grades}</span>
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-[#64748B]">{t.ageRange} · {t.hoursBaseline}</div>
                                  </div>
                                  <ChevronRight className={`h-4 w-4 ${active ? 'text-[#0E3386]' : 'text-[#CBD5E1]'}`} />
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:col-span-8">
                            <div className="space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2F6] pb-3">
                                <div>
                                  <span className="rounded-md bg-[#0E3386] px-2.5 py-0.5 text-xs font-black text-white">
                                    {activeTier.tier}
                                  </span>
                                  <h3 className="mt-1.5 text-2xl font-black text-[#0F172A]">
                                    {activeTier.grades}（{activeTier.ageRange}）
                                  </h3>
                                </div>
                                <span className="rounded-xl bg-[#EAEFFA] px-3.5 py-1.5 text-xs font-extrabold text-[#0E3386]">
                                  课时基线：{activeTier.hoursBaseline}
                                </span>
                              </div>

                              <div className="grid gap-3 sm:grid-cols-2">
                                <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                                  <div className="text-xs font-extrabold text-[#0E3386]">跨学科与课标衔接</div>
                                  <p className="mt-1.5 text-sm font-bold leading-relaxed text-[#0F172A]">
                                    {activeTier.subjectAnchor}
                                  </p>
                                </div>
                                <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                                  <div className="text-xs font-extrabold text-[#0E3386]">实训交互形态</div>
                                  <p className="mt-1.5 text-sm font-bold leading-relaxed text-[#0F172A]">
                                    {activeTier.operationStyle}
                                  </p>
                                </div>
                              </div>

                              <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] p-4">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#9A3412]">
                                  <ShieldAlert className="h-4 w-4 text-[#EA5B18]" />
                                  适龄合规红线
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">{activeTier.redline}</p>
                              </div>

                              <div className="rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE]/70 p-4">
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#1D5C3B]">
                                  <Award className="h-4 w-4" />
                                  核心学习产出
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">{activeTier.outcome}</p>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 3：五大典型本体 45 分钟示范课精讲 */}
                      {frameworkTab === 'samples' && activeSample && (
                        <div className="space-y-4">
                          <div className="grid gap-2 sm:grid-cols-5">
                            {curriculumFramework.sampleLessons.map((sl, idx) => {
                              const active = selectedSampleIdx === idx;
                              return (
                                <button
                                  key={sl.code}
                                  type="button"
                                  onClick={() => setSelectedSampleIdx(idx)}
                                  className={`rounded-2xl border-2 p-3 text-left transition cursor-pointer ${
                                    active
                                      ? 'border-[#0E3386] bg-[#EEF3FD] shadow-xs'
                                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className={`rounded px-1.5 py-0.5 font-mono text-xs font-black ${active ? 'bg-[#0E3386] text-white' : 'bg-[#EAEFFA] text-[#0E3386]'}`}>
                                      {sl.code}
                                    </span>
                                    <span className="truncate text-[10.5px] font-bold text-[#64748B]">{sl.gradeBand}</span>
                                  </div>
                                  <div className="mt-1.5 truncate text-xs font-black text-[#0F172A]">{sl.robotBody}</div>
                                  <div className="mt-0.5 truncate text-[11px] text-[#475569]">{sl.scene}</div>
                                </button>
                              );
                            })}
                          </div>

                          <div className="grid gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 lg:grid-cols-12">
                            <div className="space-y-4 lg:col-span-7">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-lg bg-[#0E3386] px-2.5 py-0.5 font-mono text-xs font-black text-white">
                                  示范课 {activeSample.code}
                                </span>
                                <span className="rounded-lg bg-[#FFF3EC] px-2.5 py-0.5 text-xs font-bold text-[#9A3412]">
                                  {activeSample.gradeBand}
                                </span>
                                <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-0.5 text-xs font-bold text-[#334155]">
                                  {activeSample.robotBody} · {activeSample.scene}
                                </span>
                              </div>
                              <h3 className="text-2xl font-black leading-snug text-[#0F172A]">{activeSample.title}</h3>
                              <div className="rounded-2xl bg-[#F8FAFC] p-4">
                                <div className="text-xs font-extrabold text-[#0E3386]">真实痛点与情境导入</div>
                                <p className="mt-1.5 text-sm leading-relaxed font-medium text-[#334155]">
                                  {activeSample.hookStory}
                                </p>
                              </div>
                              <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#FFF9F5] p-4">
                                <div className="text-xs font-extrabold text-[#9A3412]">伦理与安全思辨</div>
                                <p className="mt-1 text-sm font-bold text-[#0F172A]">{activeSample.ethicsTakeaway}</p>
                              </div>
                            </div>

                            <div className="flex flex-col justify-between rounded-2xl border border-[#DCE6F7] bg-[#F7FAFF] p-5 lg:col-span-5">
                              <div>
                                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#0E3386]">
                                  <Lightbulb className="h-4 w-4 text-[#EA5B18]" />
                                  本课核心具身原理拆解
                                </div>
                                <div className="mt-3 space-y-2.5">
                                  {activeSample.corePrinciples.map((cp, idx) => (
                                    <div key={idx} className="flex items-start gap-2.5 rounded-xl bg-white p-3 text-sm font-bold text-[#0F172A] shadow-2xs ring-1 ring-[#E2E8F0]">
                                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E3386] text-xs font-black text-white">
                                        {idx + 1}
                                      </span>
                                      <span>{cp}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                              <div className="mt-4 border-t border-[#DCE6F7] pt-3 text-xs font-semibold text-[#475569]">
                                建议配合左侧 45 分钟标准节拍与教室 4 页授课课件开展教学。
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 标签 4：45 分钟可视化课堂时间轴（比例彩条 + 双模型对比） */}
                      {frameworkTab === 'pacing' && (
                        <div className="grid gap-4 lg:grid-cols-2">
                          {(
                            [
                              {
                                title: '45 分钟引导探究节奏（小学 / 初中）',
                                subtitle: '先预测 · 再动手 · 再复盘',
                                accent: '#0E3386',
                                softBg: 'bg-[#F8FAFC]',
                                badgeCls: 'bg-[#0E3386]',
                                colors: ['bg-[#3B82F6]', 'bg-[#6366F1]', 'bg-[#0E3386]', 'bg-[#EA5B18]', 'bg-[#236B46]'],
                                steps: curriculumFramework.pacingModels.guided45,
                              },
                              {
                                title: '45 分钟工程进阶节奏（高年级 / 高中）',
                                subtitle: '代码对照 · 权重权衡 · 伦理审查',
                                accent: '#9A3412',
                                softBg: 'bg-[#FFF9F5]',
                                badgeCls: 'bg-[#EA5B18]',
                                colors: ['bg-[#EA5B18]', 'bg-[#0E3386]', 'bg-[#1D4ED8]', 'bg-[#236B46]'],
                                steps: curriculumFramework.pacingModels.inquiry45,
                              },
                            ] as const
                          ).map((model) => {
                            const minsList = model.steps.map((s) => parseInt(s.minutes, 10) || 10);
                            const totalM = minsList.reduce((a, b) => a + b, 0) || 45;
                            return (
                              <div key={model.title} className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                                <div className="flex flex-col gap-0.5">
                                  <span className="text-[15.5px] font-black leading-snug" style={{ color: model.accent }}>{model.title}</span>
                                  <span className="text-xs font-semibold text-[#64748B]">{model.subtitle}</span>
                                </div>
                                {/* 比例时间进度条 */}
                                <div className="mt-3 flex h-7 w-full overflow-hidden rounded-xl bg-[#EEF2F6]">
                                  {model.steps.map((st, idx) => (
                                    <div
                                      key={idx}
                                      style={{ width: `${(minsList[idx] / totalM) * 100}%` }}
                                      title={`${st.phase} (${st.minutes})`}
                                      className={`flex items-center justify-center px-1 text-[11px] font-black text-white border-r border-white/30 last:border-r-0 ${model.colors[idx % model.colors.length]}`}
                                    >
                                      <span className="whitespace-nowrap">{minsList[idx]}分</span>
                                    </div>
                                  ))}
                                </div>
                                <div className="mt-3.5 space-y-2">
                                  {model.steps.map((step, i) => (
                                    <div key={i} className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs ${model.softBg}`}>
                                      <span className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold text-white ${model.colors[i % model.colors.length]}`}>
                                        {step.minutes}
                                      </span>
                                      <div>
                                        <div className="font-extrabold text-[#0F172A]">{step.phase}</div>
                                        <div className="mt-0.5 text-[#475569]">{step.desc}</div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 视图 B：48 课实训目录 */}
                {libraryView === 'units' && (
                  <div className="grid h-full gap-5 lg:grid-cols-12">
                    <div className="flex flex-col gap-4 min-w-0 lg:col-span-8">
                      {/* 搜索与多维筛选胶囊栏（W08） */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-[190px] flex-1 max-w-[260px]">
                          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#616E7C]" />
                          <input
                            value={filters.search}
                            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                            placeholder="搜索单元或编号…"
                            className="w-full rounded-full border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pr-7 pl-9 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
                          />
                          {filters.search && (
                            <button
                              type="button"
                              onClick={() => setFilters((f) => ({ ...f, search: '' }))}
                              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#616E7C] hover:text-[#0F172A] cursor-pointer"
                              aria-label="清除搜索"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <Select
                          value={filters.level}
                          onValueChange={(next) => setFilters((f) => ({ ...f, level: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">难度档 全部</SelectItem>
                            <SelectItem value="1">第一档（三四年级）</SelectItem>
                            <SelectItem value="2">第二档（五六年级）</SelectItem>
                            <SelectItem value="3">第三档（初中）</SelectItem>
                            <SelectItem value="4">第四档（高中）</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.scene}
                          onValueChange={(next) => setFilters((f) => ({ ...f, scene: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">场景 全部</SelectItem>
                            <SelectItem value="仓储分拣">仓储分拣</SelectItem>
                            <SelectItem value="家庭客厅">家庭客厅</SelectItem>
                            <SelectItem value="小区巡检">小区巡检</SelectItem>
                            <SelectItem value="校园巡检">校园巡检</SelectItem>
                            <SelectItem value="公园巡检">公园巡检（扩展包）</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.robot}
                          onValueChange={(next) => setFilters((f) => ({ ...f, robot: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">机型 全部</SelectItem>
                            <SelectItem value="QUAD-GO2">四足机器人 (Go2)</SelectItem>
                            <SelectItem value="ARM-SO101">桌面机械臂 (SO-101)</SelectItem>
                            <SelectItem value="BIPED-MICRODUCK">YQ MicroDuck 双足机器人</SelectItem>
                            <SelectItem value="WHEEL-FHL">YQ 风火轮平衡机器人</SelectItem>
                          </SelectContent>
                        </Select>
                        <Select
                          value={filters.domain}
                          onValueChange={(next) => setFilters((f) => ({ ...f, domain: next }))}
                        >
                          <SelectTrigger className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">方向 全部</SelectItem>
                            <SelectItem value="物业服务">物业服务</SelectItem>
                            <SelectItem value="智慧校园">智慧校园</SelectItem>
                            <SelectItem value="智能物流">智能物流</SelectItem>
                            <SelectItem value="家庭服务">家庭服务</SelectItem>
                            <SelectItem value="生态环保">生态环保</SelectItem>
                            <SelectItem value="互动陪伴">互动陪伴</SelectItem>
                          </SelectContent>
                        </Select>
                        <button
                          type="button"
                          onClick={() => setOnlyUnlocked((v) => !v)}
                          className={`rounded-full border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                            onlyUnlocked
                              ? 'border-[#0E3386] bg-[#0E3386] text-white'
                              : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#EFF3F8]'
                          }`}
                        >
                          只看已开通
                        </button>
                        <span className="ml-auto text-xs font-semibold text-[#475569]">
                          显示 {visibleCatalogUnits.length} / {catalogUnits.length} 个（已开通 {catalogUnits.filter((u) => u.authorized).length}）
                        </span>
                      </div>

                      {/* 单元卡片网格 */}
                      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(258px,1fr))]">
                        {visibleCatalogUnits.map((u) => {
                          const selected = selectedCatalogUnit?.unit_id === u.unit_id;
                          const bot = getRobotSpec(u.model_id);
                          return (
                            <button
                              key={u.unit_id}
                              type="button"
                              onClick={() => setSelectedUnitId(u.unit_id)}
                              className={`group flex flex-col rounded-2xl border p-3 text-left transition duration-150 cursor-pointer ${
                                selected
                                  ? 'border-[#0E3386] bg-[#EAEFFA]/40 shadow-[0_8px_20px_-10px_rgba(14,51,134,0.3)] ring-2 ring-[#0E3386]/20'
                                  : u.authorized
                                    ? 'border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:-translate-y-0.5 hover:border-[#0E3386]/55 hover:shadow-[0_8px_20px_-12px_rgba(15,23,42,0.18)]'
                                    : 'border-[#E2E8F0] bg-[#F8FAFC] opacity-85'
                              }`}
                            >
                              <div className="aspect-[16/10] w-full overflow-hidden rounded-xl">
                                <SceneIllustration
                                  sceneId={u.scene_id}
                                  modelId={u.model_id}
                                  anchors={u.anchors}
                                  locked={!u.authorized}
                                />
                              </div>
                              <div className="mt-2.5 flex items-center justify-between gap-1">
                                <span className={`truncate text-base font-extrabold ${u.authorized ? 'text-[#0F172A]' : 'text-[#616E7C]'}`}>
                                  {u.title}
                                </span>
                                {!u.authorized && <Lock className="h-4 w-4 shrink-0 text-[#94A3B8]" />}
                              </div>
                              <div className="mt-0.5 text-xs text-[#475569]">
                                {u.scene_name} · {bot.shortName}
                              </div>
                              {u.module_name && (
                                <div className="mt-1.5 flex items-center gap-1.5">
                                  <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[10.5px] font-extrabold text-[#0E3386]">
                                    {u.module_name}
                                  </span>
                                </div>
                              )}
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                                <StatusPill tone={u.authorized ? 'neutral' : 'orange'}>
                                  {LEVEL_LABELS[u.levels.default].title}
                                </StatusPill>
                                {u.authorized ? (
                                  <span className="text-xs text-[#475569]">约 {u.duration_min} 分钟</span>
                                ) : (
                                  <span className="rounded-full border border-[#F4C4AC] bg-[#FFF3EC] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                                    可另购 · {u.pack_type === 'scene' ? '场景包' : '机型包'}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 右侧单元详情栏（3 标签分栏 + 固定底栏操作按钮永不裁切） */}
                    <div className="min-w-0 lg:col-span-4">
                      {selectedCatalogUnit && (
                        <div className="sticky top-0 flex max-h-[calc(100vh-195px)] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC]">
                          {/* 固定头部：编号、维度、标题 + 3 迷你标签 */}
                          <div className="shrink-0 border-b border-[#E2E8F0] bg-white px-4 pt-4 pb-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono text-[#64748B]">{selectedCatalogUnit.unit_id}</span>
                              {selectedCatalogUnit.module_name && (
                                <span className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-extrabold text-[#0E3386]">
                                  {selectedCatalogUnit.module_name}
                                </span>
                              )}
                            </div>
                            <h2 className="mt-1 truncate text-lg font-black text-[#0F172A]">{selectedCatalogUnit.title}</h2>
                            {selectedCatalogUnit.lesson && (
                              <div className="mt-2.5">
                                <RubberSegment
                                  aria-label="单元详情切换"
                                  value={detailTab}
                                  onChange={(v) => setDetailTab(v as 'overview' | 'lesson' | 'pacing')}
                                  items={[
                                    { value: 'overview', label: '概览课标' },
                                    { value: 'lesson', label: '情境原理' },
                                    { value: 'pacing', label: '45分节拍' },
                                  ]}
                                  size="sm"
                                  radius={10}
                                  inset={3}
                                  equalSlots
                                  trackColor="#F1F5F9"
                                  thumbColor="#0E3386"
                                  textColor="#475569"
                                  activeTextColor="#FFFFFF"
                                  className="w-full"
                                />
                              </div>
                            )}
                          </div>

                          {/* 可滚动内容区 */}
                          <div className="flex-1 space-y-3 overflow-y-auto p-4">
                            {(!selectedCatalogUnit.lesson || detailTab === 'overview') && (
                              <>
                                <div className="aspect-[16/9] w-full overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
                                  <SceneIllustration
                                    sceneId={selectedCatalogUnit.scene_id}
                                    modelId={selectedCatalogUnit.model_id}
                                    anchors={selectedCatalogUnit.anchors}
                                    locked={!selectedCatalogUnit.authorized}
                                  />
                                </div>
                                <dl className="space-y-1.5 text-xs">
                                  <div className="flex justify-between gap-2">
                                    <dt className="shrink-0 font-bold text-[#64748B]">目标</dt>
                                    <dd className="text-right font-semibold text-[#0F172A]">{selectedCatalogUnit.summary}</dd>
                                  </div>
                                  <div className="flex justify-between">
                                    <dt className="font-bold text-[#64748B]">机型</dt>
                                    <dd className="font-semibold text-[#0F172A]">{getRobotSpec(selectedCatalogUnit.model_id).name}</dd>
                                  </div>
                                  <div className="flex justify-between">
                                    <dt className="font-bold text-[#64748B]">难度档</dt>
                                    <dd className="font-semibold text-[#0F172A]">{LEVEL_LABELS[selectedCatalogUnit.levels.default].title}（{selectedCatalogUnit.grades}）</dd>
                                  </div>
                                  <div className="flex justify-between">
                                    <dt className="font-bold text-[#64748B]">课时 / 课程包</dt>
                                    <dd className="font-semibold text-[#0F172A]">约 {selectedCatalogUnit.duration_min} 分钟 · {selectedCatalogUnit.pack_name}</dd>
                                  </div>
                                </dl>
                                {selectedCatalogUnit.gd_2plus1_grade && (
                                  <div className="rounded-xl border border-[#C5D6F5] bg-[#EAEFFA]/60 p-2.5 text-xs">
                                    <div className="font-bold text-[#0E3386]">新课标 & 广东“2+1”方案对标</div>
                                    <div className="mt-1 font-semibold text-[#0F172A]">{selectedCatalogUnit.gd_2plus1_grade}</div>
                                    {selectedCatalogUnit.curriculum_standards?.slice(0, 2).map((s, i) => (
                                      <div key={i} className="mt-0.5 text-[#475569]">· {s}</div>
                                    ))}
                                  </div>
                                )}
                                {selectedCatalogUnit.competition_tags && selectedCatalogUnit.competition_tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {selectedCatalogUnit.competition_tags.map((tag, i) => (
                                      <span key={i} className="rounded-full bg-[#FFF3EC] px-2.5 py-0.5 text-[11px] font-bold text-[#9A3412] ring-1 ring-[#F4C4AC]">
                                        🏆 {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}

                            {selectedCatalogUnit.lesson && detailTab === 'lesson' && (
                              <div className="space-y-3 text-xs">
                                <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-extrabold text-[#0E3386]">情境导入</span>
                                    <span className="rounded bg-[#E9F5EE] px-2 py-0.5 text-[10.5px] font-bold text-[#1D5C3B]">
                                      徽章：{selectedCatalogUnit.lesson.badge.name}
                                    </span>
                                  </div>
                                  <div className="mt-1 text-sm font-black text-[#0F172A]">{selectedCatalogUnit.lesson.story.title}</div>
                                  <p className="mt-1 leading-relaxed text-[#334155]">{selectedCatalogUnit.lesson.story.scene_hook}</p>
                                  <p className="mt-1.5 rounded-lg bg-[#FFF3EC] px-2.5 py-1.5 font-bold text-[#9A3412]">
                                    提问：{selectedCatalogUnit.lesson.story.question}
                                  </p>
                                </div>
                                <div className="space-y-2">
                                  <div className="font-extrabold text-[#475569]">核心原理要点</div>
                                  {selectedCatalogUnit.lesson.concepts.map((c, idx) => (
                                    <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                      <div className="font-black text-[#0F172A]">{c.title}</div>
                                      <p className="mt-1 leading-relaxed text-[#334155]">{c.explain}</p>
                                      {c.subject_link && (
                                        <div className="mt-1 text-[11px] font-bold text-[#0E3386]">{c.subject_link}</div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {selectedCatalogUnit.lesson && detailTab === 'pacing' && (
                              <div className="space-y-2 text-xs">
                                {selectedCatalogUnit.lesson.classroom_pacing.map((st, idx) => (
                                  <div key={idx} className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-black text-[#0F172A]">{idx + 1}. {st.phase}</span>
                                      <span className="rounded bg-[#EAEFFA] px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E3386]">
                                        {st.minutes}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 text-[#334155]">
                                      <span className="font-bold text-[#0E3386]">教师：</span>{st.teacher_action}
                                    </div>
                                    <div className="mt-0.5 text-[#475569]">
                                      <span className="font-bold text-[#236B46]">学生：</span>{st.student_action}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* 固定底栏：最常用操作按钮永驻可见，绝不掉出折叠线 */}
                          <div className="shrink-0 border-t border-[#E2E8F0] bg-white p-3.5">
                            {selectedCatalogUnit.authorized ? (
                              <div className="space-y-2">
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDocModal({
                                        title: `教案 · ${selectedCatalogUnit.title}`,
                                        content: selectedCatalogUnit.teacher_guide_md ?? '',
                                      })
                                    }
                                    className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                                  >
                                    <BookOpen className="h-3.5 w-3.5 text-[#0E3386]" />
                                    完整教案
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (selectedCatalogUnit.lesson) {
                                        setLectureModal({
                                          unit: selectedCatalogUnit,
                                          slideIndex: 0,
                                          revealedPredict: false,
                                          revealedQuiz: {},
                                          spotlightLoop: null,
                                          classPickedPredict: null,
                                        });
                                      } else {
                                        setDocModal({
                                          title: `课件提纲 · ${selectedCatalogUnit.title}`,
                                          content: (selectedCatalogUnit.slide_outline ?? []).map((s, i) => `第 ${i + 1} 页：${s}`).join('\n\n'),
                                        });
                                      }
                                    }}
                                    className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#C5D6F5] bg-[#EAEFFA] font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                                  >
                                    <Presentation className="h-3.5 w-3.5 text-[#EA5B18]" />
                                    授课课件
                                  </button>
                                </div>
                                <div className="grid grid-cols-2 gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => void openStudentPreview(selectedCatalogUnit.unit_id)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                                  >
                                    <Eye className="h-4 w-4" />
                                    预览运行
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => addUnitToPrep(selectedCatalogUnit)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#EA5B18] font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                                  >
                                    <Plus className="h-4 w-4" />
                                    加入备课
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="rounded-xl border border-[#F4C4AC] bg-[#FFF3EC] p-3 text-xs leading-relaxed text-[#9A3412]">
                                <div className="font-bold">扩展课程包 · 尚未开通</div>
                                <p className="mt-0.5">
                                  开通「{selectedCatalogUnit.pack_name}」后导入新授权即可解锁。
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ================= W09 实验编排（备课 TE-08） ================= */}
          {tab === 'prep' && (
            <div className="space-y-5">
              {/* 顶部横条：课堂计划与本节单元（替代原左栏，消除左侧空白） */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#EFF3F8]/65 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-[#0F172A]">备课 · {currentClass?.name}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSemesterModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B286B] cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      按课标一键导入整学期计划
                    </button>
                    <a
                      href={buildDownloadUrl(`/api/v1/exports/syllabus?template_id=${selectedTemplateId}&class_id=${selectedClassId}`, 'teacher')}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <Printer className="h-3.5 w-3.5 text-[#EA5B18]" />
                      导出校本教学大纲
                    </a>
                    <span
                      className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-mono text-[#0E3386] border border-[#E2E8F0]"
                      title="本次进入备课页的计时（用于统计平均备课时长指标）"
                    >
                      <Clock className="h-3 w-3" />
                      备课 {Math.floor(prepElapsedS / 60)}:{String(prepElapsedS % 60).padStart(2, '0')}
                    </span>
                  </div>
                </div>

                <div className="grid gap-3 lg:grid-cols-12">
                  <div className="flex flex-col gap-1 lg:col-span-4">
                    <label className="text-xs font-bold text-[#475569]">课堂计划</label>
                <Select
                  value={editingPlanId ?? '__new__'}
                  onValueChange={(next) => {
                    if (next === '__new__') {
                      setEditingPlanId(undefined);
                      setPlanTitle(`第 ${plans.length + 1} 课 · 新课堂计划`);
                      setPlanUnits([]);
                      setActivePlanUnitIdx(0);
                    } else {
                      const found = plans.find((p) => p.plan_id === next);
                      if (found) {
                        setEditingPlanId(found.plan_id);
                        setPlanTitle(found.title);
                        setPlanUnits(found.units);
                        setActivePlanUnitIdx(0);
                      }
                    }
                  }}
                >
                  <SelectTrigger className="w-full yq-panel px-3 py-2 text-sm font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {plans.map((p) => (
                      <SelectItem key={p.plan_id} value={p.plan_id}>{p.title}</SelectItem>
                    ))}
                    <SelectItem value="__new__">+ 新建空白课堂计划</SelectItem>
                  </SelectContent>
                </Select>
                  </div>

                  <div className="flex flex-col gap-1 lg:col-span-3">
                    <label className="text-xs font-bold text-[#475569]">计划名称</label>
                <input
                  value={planTitle}
                  onChange={(e) => setPlanTitle(e.target.value)}
                  className="w-full yq-panel px-3 py-2 text-sm font-semibold"
                  placeholder="课堂计划名称"
                />
                  </div>

                  <div className="flex flex-col gap-1 lg:col-span-5">
                    <label className="text-xs font-bold text-[#475569]">本节单元（一般 1 个，最多 2 个）</label>
                    <div className="flex flex-wrap items-stretch gap-2">
                  {planUnits.map((pu, idx) => {
                    const meta = prepCatalogPool.find((x) => x.unit_id === pu.unit_id);
                    return (
                      <div
                        key={`${pu.unit_id}-${idx}`}
                        onClick={() => setActivePlanUnitIdx(idx)}
                        className={`flex min-w-[200px] flex-1 items-center justify-between rounded-xl border-2 p-3 cursor-pointer ${
                          activePlanUnitIdx === idx
                            ? 'border-[#0E3386] bg-white shadow-sm ring-2 ring-[#0E3386]/15'
                            : 'border-[#E2E8F0] bg-white/70 hover:bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center text-sm font-extrabold text-[#0F172A]">
                            <span className="w-5 shrink-0">{idx === 0 ? '①' : '②'}</span>
                            <span className="truncate">{meta?.title ?? pu.unit_id}</span>
                          </div>
                          <div className="mt-0.5 pl-5 text-xs text-[#475569]">
                            第 {pu.level} 档 · 开放 {pu.allowed_blocks.length} 块积木 · {pu.open_params.length} 个参数
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`移除单元 ${meta?.title ?? pu.unit_id}`}
                          title="从本节计划中移除"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPlanUnits((prev) => prev.filter((_, i) => i !== idx));
                            setActivePlanUnitIdx(0);
                          }}
                          className="text-xs text-[#94A3B8] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                  {planUnits.length < 2 && (
                    <button
                      type="button"
                      onClick={() => setShowAddUnitPicker(true)}
                      className="min-w-[150px] flex-1 rounded-xl border-2 border-dashed border-[#B8B4A8] bg-white/50 py-3 text-sm font-bold text-[#475569] hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
                    >
                      + 添加单元
                    </button>
                  )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 设置区：选中单元的难度档、开放积木、参数上下限、Python 与校园专属场景（W09），全宽 */}
              <div>
                {planUnits[activePlanUnitIdx] ? (
                  (() => {
                    const pu = planUnits[activePlanUnitIdx];
                    const meta = prepCatalogPool.find((x) => x.unit_id === pu.unit_id);
                    const robotKind = meta ? getRobotSpec(meta.model_id).kind : 'quadruped';
                    const maxParams = maxOpenParamsForLevel(pu.level);

                    const updatePu = (patch: Partial<LessonPlanUnitConfig>) => {
                      setPlanUnits((prev) => prev.map((it, i) => (i === activePlanUnitIdx ? { ...it, ...patch } : it)));
                    };

                    return (
                      <div className="space-y-6 rounded-2xl border border-[#E2E8F0] bg-white p-6">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                          <div className="flex items-start gap-3">
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EAEFFA] text-[#0E3386]">
                              <Settings className="h-6 w-6" />
                            </span>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-xl font-black text-[#0F172A]">{meta?.title ?? pu.unit_id}</h2>
                                <span className="rounded-md bg-[#EFF3F8] px-2 py-0.5 text-xs font-bold text-[#475569]">设置</span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                                <span className="inline-flex items-center gap-1">
                                  <Compass className="h-3.5 w-3.5 text-[#94A3B8]" />
                                  {meta?.scene_name}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Puzzle className="h-3.5 w-3.5 text-[#94A3B8]" />
                                  {meta ? getRobotSpec(meta.model_id).name : ''}
                                </span>
                              </div>
                            </div>
                          </div>
                          {meta && (
                            <button
                              type="button"
                              onClick={() => {
                                const mp = maxOpenParamsForLevel(meta.levels.default);
                                updatePu({
                                  level: meta.levels.default,
                                  allowed_blocks: meta.whitelist ? [...meta.whitelist] : ['start_task', 'goto'],
                                  open_params: (meta.params ?? []).slice(0, mp).map((p) => ({ ...p })),
                                  enable_python_view: meta.levels.default >= 3,
                                  override_scene_id: null,
                                });
                                notify('已恢复该单元推荐默认配置', 'info');
                              }}
                              className="yq-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                              恢复默认
                            </button>
                          )}
                        </div>

                        {/* 难度档 */}
                        <div>
                          <div className="mb-2.5 flex items-center gap-2">
                            <span className="h-4 w-1 rounded-full bg-[#0E3386]" />
                            <span className="text-sm font-bold text-[#0F172A]">难度档</span>
                          </div>
                          <div className="max-w-full overflow-x-auto pb-0.5">
                            <RubberSegment
                              aria-label="课程难度档"
                              value={String(pu.level)}
                              onChange={(v) => {
                                const lv = Number(v) as DifficultyLevel;
                                const mp = maxOpenParamsForLevel(lv);
                                const wl = meta?.whitelist ?? [];
                                const filteredBlocks = pu.allowed_blocks.filter((bt) => {
                                  const def = BLOCK_CATALOG[bt as keyof typeof BLOCK_CATALOG];
                                  if (!def) return true;
                                  return def.minLevel <= lv || wl.includes(bt);
                                });
                                updatePu({
                                  level: lv,
                                  allowed_blocks: filteredBlocks,
                                  open_params: pu.open_params.slice(0, mp),
                                  enable_python_view: lv >= 3 ? true : lv >= 2 ? pu.enable_python_view : false,
                                  weight_ranges:
                                    lv === 4
                                      ? { 完成: { min: 0.3, max: 0.8, default: 0.6 }, 用时: { min: 0.1, max: 0.5, default: 0.2 }, 无碰撞: { min: 0.1, max: 0.5, default: 0.2 } }
                                      : undefined,
                                });
                              }}
                              items={([1, 2, 3, 4] as const).map((lv) => ({
                                value: String(lv),
                                label: `${LEVEL_LABELS[lv].title}（${LEVEL_LABELS[lv].grades}）`,
                              }))}
                              size="md"
                              radius={999}
                              inset={3}
                              trackColor="#EFF3F8"
                              thumbColor="#0E3386"
                              textColor="#334155"
                              activeTextColor="#FFFFFF"
                            />
                          </div>
                          <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-[#F5F8FF] px-2.5 py-1.5 text-xs font-medium text-[#0E3386]">
                            <Info className="h-3.5 w-3.5 shrink-0" />
                            {LEVEL_LABELS[pu.level].summary}
                          </p>
                        </div>

                        {/* 开放的积木（按类别勾选，仅列本机型与单元可用） */}
                        <div>
                          <div className="mb-2.5 flex items-center gap-2">
                            <span className="h-4 w-1 rounded-full bg-[#0E3386]" />
                            <span className="text-sm font-bold text-[#0F172A]">开放的积木</span>
                          </div>
                          <div className="space-y-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-4">
                            {CAT_ORDER.map((cat) => {
                              const items = Object.values(BLOCK_CATALOG).filter(
                                (b) =>
                                  b.category === cat &&
                                  !b.isConditionOnly &&
                                  (b.robots === 'all' || b.robots.includes(robotKind)) &&
                                  (b.minLevel <= pu.level || (meta?.whitelist ?? []).includes(b.type)),
                              );
                              if (items.length === 0) return null;
                              return (
                                <div key={cat} className="flex items-start gap-3">
                                  <span className="mt-0.5 inline-flex w-14 shrink-0 items-center justify-center rounded-md bg-[#EAEFFA] px-1 py-1 text-xs font-extrabold text-[#0E3386]">
                                    {BLOCK_CATEGORIES[cat].label}
                                  </span>
                                  <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-2">
                                  {items.map((b) => {
                                    const checked = pu.allowed_blocks.includes(b.type);
                                    return (
                                      <label key={b.type} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          className="h-4 w-4 accent-[#0E3386]"
                                          checked={checked}
                                          onChange={(e) => {
                                            const next = e.target.checked
                                              ? [...pu.allowed_blocks, b.type]
                                              : pu.allowed_blocks.filter((x) => x !== b.type);
                                            updatePu({ allowed_blocks: next });
                                          }}
                                        />
                                        {b.label}
                                      </label>
                                    );
                                  })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* 参数范围设置（上下限不超单元规定，数量受难度档控制 TE-08） */}
                        <div>
                          <div className="mb-2.5 flex items-center justify-between gap-3">
                            <span className="flex items-center gap-2">
                              <span className="h-4 w-1 rounded-full bg-[#0E3386]" />
                              <span className="text-sm font-bold text-[#0F172A]">开放参数与范围</span>
                            </span>
                            <span className="shrink-0 rounded-full bg-[#EFF3F8] px-2.5 py-1 text-xs font-semibold text-[#475569]">
                              本档最多开放 {maxParams >= 99 ? '不限' : `${maxParams} 个`}（已开 {pu.open_params.length} 个）
                            </span>
                          </div>
                          <div className="space-y-3">
                            {(meta?.params ?? []).map((orig) => {
                              const open = pu.open_params.find((x) => x.name === orig.name);
                              const label = orig.label ?? (orig.name === 'speed' ? '速度' : orig.name === 'safety_distance' ? '安全距离' : orig.name === 'grasp_height_cm' ? '抓取高度' : orig.name);
                              return (
                                <div key={orig.name} className="rounded-xl border border-[#E2E8F0] p-3.5">
                                  <div className="flex items-center justify-between gap-3">
                                    <label className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] cursor-pointer">
                                      <input
                                        type="checkbox"
                                        className="h-4 w-4 accent-[#0E3386]"
                                        checked={Boolean(open)}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            if (pu.open_params.length >= maxParams) {
                                              notify(`第 ${pu.level} 档最多同时开放 ${maxParams} 个参数`, 'warn');
                                              return;
                                            }
                                            updatePu({ open_params: [...pu.open_params, { ...orig }] });
                                          } else {
                                            updatePu({ open_params: pu.open_params.filter((x) => x.name !== orig.name) });
                                          }
                                        }}
                                      />
                                      {label}
                                      <span className="text-xs font-medium text-[#94A3B8]">
                                        单元允许 {orig.min}–{orig.max} {orig.unit}
                                      </span>
                                    </label>
                                    {open && (
                                      <span className="shrink-0 rounded-md bg-[#EAEFFA] px-2.5 py-1 text-sm font-extrabold text-[#0E3386]">
                                        {open.min} 至 {open.max} {open.unit}
                                      </span>
                                    )}
                                  </div>
                                  {open && (
                                    <div className="mt-3 space-y-2.5 text-xs">
                                      {/* 区间可视化高亮条 */}
                                      <div className="relative h-2 w-full overflow-hidden rounded-full bg-[#EFF3F8]">
                                        <div
                                          className="absolute inset-y-0 rounded-full bg-[#0E3386]"
                                          style={{
                                            left: `${((open.min - orig.min) / Math.max(0.001, orig.max - orig.min)) * 100}%`,
                                            right: `${((orig.max - open.max) / Math.max(0.001, orig.max - orig.min)) * 100}%`,
                                          }}
                                        />
                                      </div>
                                      <div className="grid gap-3 sm:grid-cols-2">
                                        <div>
                                          <span className="text-[#475569]">下限：{open.min} {open.unit}</span>
                                          <input
                                            type="range"
                                            min={orig.min}
                                            max={open.max}
                                            step={orig.step}
                                            value={open.min}
                                            onChange={(e) => {
                                              const v = Number(e.target.value);
                                              updatePu({
                                                open_params: pu.open_params.map((x) =>
                                                  x.name === orig.name ? { ...x, min: v, default: Math.max(v, x.default) } : x,
                                                ),
                                              });
                                            }}
                                            className="yq-slider mt-1 w-full"
                                          />
                                        </div>
                                        <div>
                                          <span className="text-[#475569]">上限：{open.max} {open.unit}</span>
                                          <input
                                            type="range"
                                            min={open.min}
                                            max={orig.max}
                                            step={orig.step}
                                            value={open.max}
                                            onChange={(e) => {
                                              const v = Number(e.target.value);
                                              updatePu({
                                                open_params: pu.open_params.map((x) =>
                                                  x.name === orig.name ? { ...x, max: v, default: Math.min(v, x.default) } : x,
                                                ),
                                              });
                                            }}
                                            className="yq-slider mt-1 w-full"
                                          />
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* P1 增强项：Python 对照视图 + 校园专属场景切换（CL-09） */}
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label
                            className={`flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] p-3 text-sm font-semibold ${
                              pu.level >= 3 ? 'cursor-pointer bg-white' : 'bg-[#F8FAFC] opacity-55'
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-[#0E3386]"
                              disabled={pu.level < 2}
                              checked={Boolean(pu.enable_python_view)}
                              onChange={(e) => updatePu({ enable_python_view: e.target.checked })}
                            />
                            <div>
                              <div>开启 Python 代码对照</div>
                              <div className="text-xs font-normal text-[#475569]">支持第 2–4 档单元，选中或运行积木时同步高亮对应 Python 语句</div>
                            </div>
                          </label>

                          <div className="rounded-xl border border-[#E2E8F0] p-3 text-sm">
                            <div className="font-semibold flex items-center gap-1">
                              <Sparkles className="h-3.5 w-3.5 text-[#EA5B18]" />
                              教学场景切换（支持本校专属场景）
                            </div>
                            <Select
                              value={pu.override_scene_id ?? ''}
                              onValueChange={async (next) => {
                                const target = next || null;
                                if (target) {
                                  const chk = await apiRequest<{ compatible: boolean; missing: string[] }>(
                                    `/api/v1/curriculum/check-scene-switch?unit_id=${pu.unit_id}&target_scene_id=${target}`,
                                    { role: 'teacher' },
                                  );
                                  if (!chk.compatible) {
                                    notify(`无法切换：定制场景缺少点位 ${chk.missing.join('、')}`, 'warn');
                                    return;
                                  }
                                }
                                updatePu({ override_scene_id: target });
                                notify(target ? '已切换为本校专属场景' : '已恢复标准场景');
                              }}
                            >
                              <SelectTrigger className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="">使用标准场景（{meta?.scene_name}）</SelectItem>
                                {customScenes.map((cs) => (
                                  <SelectItem key={cs.scene_id} value={cs.scene_id} disabled={!cs.authorized}>
                                    {cs.name} {cs.authorized ? '' : '（未开通）'}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        {/* 底部操作按钮（对应线框图 W09） */}
                        <div className="yq-btn-group flex flex-wrap items-center gap-3 border-t border-[#EFF3F8] pt-4">
                          <button
                            type="button"
                            onClick={() => void openStudentPreview(pu.unit_id, pu)}
                            className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] px-5 py-2.5 text-sm font-bold hover:bg-[#EFF3F8] cursor-pointer"
                          >
                            <Eye className="h-4 w-4" />
                            预览
                          </button>
                          <button
                            type="button"
                            onClick={() => void saveCurrentPlan()}
                            className="yq-btn-secondary rounded-xl bg-[#252C34] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#EA5B18] cursor-pointer"
                          >
                            保存课堂计划
                          </button>
                          {editingPlanId && (
                            <button
                              type="button"
                              onClick={() => {
                                const other = normalClasses.find((c) => c.class_id !== selectedClassId);
                                setCopyTargetClassId(other?.class_id ?? selectedClassId);
                                setShowCopyModal(true);
                              }}
                              className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold hover:bg-[#EFF3F8] cursor-pointer"
                            >
                              <Copy className="h-4 w-4" />
                              复制到其他班
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              const pid = await saveCurrentPlan();
                              if (!pid) return;
                              await apiRequest('/api/v1/sessions/start', {
                                method: 'POST',
                                role: 'teacher',
                                body: { class_id: selectedClassId, plan_id: pid },
                              });
                              await loadActiveSession();
                              setTab('classroom');
                              notify('已开课！学生机将自动出现开始页面');
                            }}
                            className="yq-btn-primary ml-auto inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            保存并立即开课
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="flex h-64 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                    <p className="text-base font-bold">当前课堂计划还没有单元</p>
                    <button
                      type="button"
                      onClick={() => setShowAddUnitPicker(true)}
                      className="mt-3 rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-bold text-white cursor-pointer"
                    >
                      + 从已开通课程库选择单元
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= W10 课堂看板与无视频流投屏重放 ================= */}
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
                        const tok = getAuthToken('teacher') || '';
                        const url = `${window.location.origin}${window.location.pathname}#/showcase${tok ? `?st=${encodeURIComponent(tok)}` : ''}`;
                        window.open(url, '_blank', 'noopener');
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

          {/* ================= W11 学习档案与量规评价 ================= */}
          {tab === 'portfolio' && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* 左侧学生列表 */}
              <div className="flex flex-col gap-2 rounded-2xl border border-[#E2E8F0] bg-[#EFF3F8]/65 p-3 lg:col-span-3 lg:max-h-[calc(100vh-9rem)] lg:self-start">
                <Select value={selectedClassId} onValueChange={setSelectedClassId}>
                  <SelectTrigger className="w-full yq-panel px-2.5 py-2 text-sm font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {normalClasses.map((c) => (
                      <SelectItem key={c.class_id} value={c.class_id}>{c.name}{c.archived ? ' [已归档]' : ''}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="max-h-[540px] min-h-0 flex-1 space-y-1.5 overflow-y-auto pt-1 pb-1 lg:max-h-none">
                  {students.map((st) => (
                    <button
                      key={st.student_no}
                      type="button"
                      onClick={() => setPfStudentNo(st.student_no)}
                      className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-bold transition cursor-pointer ${
                        pfStudentNo === st.student_no
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'bg-white text-[#0F172A] hover:bg-[#EAEFFA]'
                      }`}
                    >
                      <span>{st.name}</span>
                      <span className={`font-mono text-xs ${pfStudentNo === st.student_no ? 'text-slate-300' : 'text-[#616E7C]'}`}>
                        {st.student_no.slice(-4)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 右侧单生学习档案 + 量规评价 + 导出（对应线框图 W11） */}
              <div className="space-y-5 lg:col-span-9">
                {portfolio && (
                  <>
                    <div>
                      <h1 className="text-2xl font-black text-[#0F172A]">
                        {portfolio.name} · 学号 {portfolio.student_no} · {portfolio.class_name}
                      </h1>
                      <div className="mt-3 flex flex-wrap gap-2.5">
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          完成单元 {portfolio.completed_units}
                        </span>
                        <span className="rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-4 py-1 text-sm font-bold text-[#1D5C3B]">
                          原理徽章 {portfolio.earned_badges_count ?? portfolio.earned_badges?.length ?? 0} 枚
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          运行 {portfolio.total_runs} 次
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          求助 {portfolio.total_helps} 次
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-semibold text-[#475569]">
                          {portfolio.semester}
                        </span>
                      </div>
                      {portfolio.earned_badges && portfolio.earned_badges.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[#B6DFC7] bg-[#F3FAF6] px-4 py-2.5 text-xs">
                          <span className="font-extrabold text-[#1D5C3B]">已点亮具身智能徽章：</span>
                          {portfolio.earned_badges.map((b) => (
                            <span
                              key={`${b.unit_id}_${b.badge_name}`}
                              className="inline-flex items-center gap-1 rounded-full bg-[#236B46] px-2.5 py-0.5 font-bold text-white"
                            >
                              {b.badge_name}
                              <span className="opacity-80">· {b.unit_title}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 单元明细表 */}
                    <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-[#EFF3F8] text-[#334155]">
                          <tr>
                            <th className="px-4 py-2.5">单元</th>
                            <th className="px-4 py-2.5">最好结果</th>
                            <th className="px-4 py-2.5">运行次数</th>
                            <th className="px-4 py-2.5">原理测验 / 徽章</th>
                            <th className="px-4 py-2.5">自动得分（仅作参考）</th>
                            <th className="px-4 py-2.5">教师评价</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFF3F8]">
                          {portfolio.units.map((u) => (
                            <tr
                              key={u.unit_id}
                              onClick={() => {
                                setEvalUnitId(u.unit_id);
                                setRubricScores(
                                  u.rubric_scores.length > 0
                                    ? u.rubric_scores
                                    : u.rubric_template.map((rt) => ({ item: rt.item, weight: rt.weight, grade: 'good' })),
                                );
                                setEvalComment(u.comment);
                              }}
                              className={`cursor-pointer ${evalUnitId === u.unit_id ? 'bg-[#EAEFFA]/50' : 'hover:bg-[#F8FAFC]'}`}
                            >
                              <td className="px-4 py-2.5 font-bold">{u.title}</td>
                              <td className="px-4 py-2.5">
                                {u.best_outcome === 'completed' && u.best_duration_s !== null
                                  ? `完成 ${u.best_duration_s} 秒`
                                  : u.best_outcome
                                    ? tOutcome(u.best_outcome)
                                    : '未完成'}
                              </td>
                              <td className="px-4 py-2.5">{u.run_count}</td>
                              <td className="px-4 py-2.5">
                                {u.quiz_passed && u.badge_name ? (
                                  <StatusPill tone="green">{u.badge_name}</StatusPill>
                                ) : u.quiz_total ? (
                                  <span className="text-xs font-semibold text-[#64748B]">
                                    {u.quiz_correct ?? 0}/{u.quiz_total} 题
                                  </span>
                                ) : (
                                  <span className="text-xs text-[#94A3B8]">—</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-[#475569]">{u.auto_score_ref ?? '—'}</td>
                              <td className="px-4 py-2.5">
                                <StatusPill tone={u.teacher_grade === 'excellent' ? 'green' : u.teacher_grade === 'good' ? 'blue' : 'neutral'}>
                                  {u.teacher_grade ? tGrade(u.teacher_grade) : '待评价'}
                                </StatusPill>
                              </td>
                            </tr>
                          ))}
                          {portfolio.units.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-[#616E7C]">
                                该生本学期暂无运行记录，仍可直接选择「巡检三个点位」录入评价。
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* 量规评分与评语区（对应线框图 W11） */}
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-base font-black text-[#0F172A]">
                            本课评价　{portfolio.units.find((u) => u.unit_id === evalUnitId)?.title ?? '巡检三个点位'}
                          </h3>
                          {(() => {
                            const list = rubricScores.length ? rubricScores : [{ weight: 1, grade: 'good' as RubricGrade }];
                            const sm = { excellent: 3, good: 2, keep_going: 1 };
                            const ws = list.reduce((a, b) => a + b.weight, 0);
                            const avg = ws > 0 ? list.reduce((a, b) => a + sm[b.grade] * b.weight, 0) / ws : 2;
                            const est = avg >= 2.55 ? 'excellent' : avg >= 1.65 ? 'good' : 'keep_going';
                            return (
                              <StatusPill tone={est === 'excellent' ? 'green' : est === 'good' ? 'blue' : 'orange'}>
                                加权总评：{tGrade(est)}
                              </StatusPill>
                            );
                          })()}
                        </div>
                        <span className="text-xs text-[#475569]">
                          过程评价结论由任课教师自主评定，系统仅提供客观数据参考
                        </span>
                      </div>
                      <div className="mt-4 space-y-3">
                        {(rubricScores.length
                          ? rubricScores
                          : [
                              { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
                              { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
                              { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
                            ]
                        ).map((row, idx) => (
                          <div key={idx} className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                              <span>{row.item}</span>
                              <input
                                type="number"
                                min={0.1}
                                max={0.8}
                                step={0.1}
                                disabled={portfolio.archived}
                                value={row.weight}
                                onChange={(e) => {
                                  const raw = Number(e.target.value);
                                  if (!Number.isFinite(raw)) return;
                                  const w = Math.max(0.1, Math.min(0.8, Math.round(raw * 10) / 10));
                                  setRubricScores((prev) => {
                                    const base = prev.length
                                      ? prev
                                      : [
                                          { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
                                          { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
                                          { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
                                        ];
                                    return base.map((it, i) => (i === idx ? { ...it, weight: w } : it));
                                  });
                                }}
                                className="w-16 rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-xs text-center"
                                title="调整该项量规权重"
                              />
                            </div>
                            <RubberSegment
                              aria-label={row.item}
                              disabled={portfolio.archived}
                              value={row.grade}
                              onChange={(v) => {
                                const g = v as RubricGrade;
                                setRubricScores((prev) => {
                                  const base = prev.length
                                    ? prev
                                    : [
                                        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
                                        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
                                        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
                                      ];
                                  return base.map((it, i) => (i === idx ? { ...it, grade: g } : it));
                                });
                              }}
                              items={(['excellent', 'good', 'keep_going'] as const).map((g) => ({
                                value: g,
                                label: tGrade(g),
                              }))}
                              size="sm"
                              radius={999}
                              inset={3}
                              equalSlots
                              trackColor="#EFF3F8"
                              thumbColor="#0E3386"
                              textColor="#334155"
                              activeTextColor="#FFFFFF"
                            />
                          </div>
                        ))}
                      </div>
                      <textarea
                        disabled={portfolio.archived}
                        value={evalComment}
                        onChange={(e) => setEvalComment(e.target.value)}
                        rows={2}
                        placeholder="请输入教师评语，例如：能通过单变量对比优化参数，路线规划清晰。"
                        className="mt-4 w-full yq-panel p-3 text-sm outline-none focus:border-[#0E3386]"
                      />

                      {/* 保存与导出按钮（对应线框图 W11）—— 作为卡片页脚，随卡片一起，不再独立成行 */}
                      <div className="yq-btn-group mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-[#E2E8F0] pt-4">
                        <button
                          type="button"
                          disabled={portfolio.archived}
                          onClick={async () => {
                            await apiRequest('/api/v1/evaluations', {
                              method: 'POST',
                              role: 'teacher',
                              body: {
                                student_no: portfolio.student_no,
                                class_id: portfolio.class_id,
                                unit_id: evalUnitId || 'BASE-XQ-03',
                                rubric_scores: rubricScores,
                                comment: evalComment,
                              },
                            });
                            await loadPortfolio(portfolio.student_no);
                            notify('教师评价已保存并同步到学习档案');
                          }}
                          className="yq-btn-primary rounded-xl bg-[#252C34] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#EA5B18] disabled:opacity-40 cursor-pointer"
                        >
                          保存评价
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const lastRun = portfolio.timeline.find((it) => it.kind === 'run');
                            const curClass = classes.find((c) => c.class_id === portfolio.class_id);
                            const rubricMap: Record<string, number> = {};
                            const gradeScore = (g: RubricGrade) => (g === 'excellent' ? 96 : g === 'good' ? 84 : 70);
                            for (const rs of rubricScores) rubricMap[rs.item] = gradeScore(rs.grade);
                            void downloadStudentReportPng({
                              schoolName: portfolio.school_name || 'YQ Arena OS 具身智能教育实训平台',
                              className: curClass?.name ?? portfolio.class_name ?? '',
                              seatNo: lastRun?.seat_no ?? 1,
                              studentNames: [portfolio.name],
                              unitId: evalUnitId || lastRun?.unit_id || 'BASE-XQ-03',
                              unitTitle: lastRun?.unit_title ?? (evalUnitId || '实训任务'),
                              sceneName: '实训仿真场景',
                              robotName: '具身智能机器人',
                              outcome: lastRun?.outcome === 'completed' ? 'completed' : lastRun?.outcome === 'collision' ? 'collision' : lastRun?.outcome === 'timeout' ? 'timeout' : 'draft',
                              durationS: lastRun?.duration_s ?? 0,
                              autoScore: lastRun?.outcome === 'completed' ? 92 : 76,
                              attempts: portfolio.timeline.filter((it) => it.kind === 'run').length || 1,
                              blockCount: 6,
                              teacherComment: evalComment,
                              rubricScores: rubricMap,
                            });
                            notify('已生成高清成果海报（PNG）');
                          }}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#159957] bg-[#EDF9F2] px-4 py-2.5 text-sm font-bold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
                        >
                          <Download className="h-4 w-4" />
                          成果海报 PNG
                        </button>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/portfolio/${portfolio.student_no}`, 'teacher')}
                          target="_blank"
                          rel="noreferrer"
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white px-5 py-2.5 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8]"
                        >
                          <Printer className="h-4 w-4" />
                          导出 PDF 档案
                        </a>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/grades?class_id=${portfolio.class_id}&format=xlsx`, 'teacher')}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#0E3386] bg-[#EAEFFA] px-5 py-2.5 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa]"
                        >
                          <Download className="h-4 w-4" />
                          导出成绩 Excel
                        </a>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/grades?class_id=${portfolio.class_id}&format=csv`, 'teacher')}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 yq-panel px-4 py-2.5 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8]"
                        >
                          导出 CSV
                        </a>
                      </div>
                    </div>

                    {/* 过程记录时间线（TE-15） */}
                    {portfolio.timeline.length > 0 && (
                      <div className="rounded-2xl border border-[#E2E8F0] p-4">
                        <h4 className="text-sm font-extrabold text-[#0F172A]">过程记录时间线（最近 {Math.min(10, portfolio.timeline.length)} 条）</h4>
                        <div className="mt-2 divide-y divide-[#EFF3F8] text-xs">
                          {portfolio.timeline.slice(0, 10).map((it) => (
                            <div key={it.id} className="flex items-center justify-between py-2">
                              <span className="font-semibold text-[#0F172A]">
                                {it.kind === 'run' ? `▶ 运行「${it.unit_title}」` : '✋ 发起举手求助'} · {String(it.seat_no).padStart(2, '0')} 号座
                              </span>
                              <span className="text-[#475569]">
                                {it.kind === 'run' ? `${tOutcome(it.outcome)} · ${it.duration_s}s` : it.outcome === 'resolved' ? '已处理' : '待处理'} · {it.t.replace('T', ' ').slice(5, 16)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* ================= PRD V2.3 TE-19 研学与公办 430 课后双口径计次引擎 ================= */}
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
                          onClick={async () => {
                            const nos = club430StudentInput.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
                            if (!nos.length) return;
                            try {
                              const r = await apiRequest<{ total_deducted: number; balance: number }>('/api/v1/metering/430-checkin', {
                                method: 'POST',
                                role: 'teacher',
                                body: { class_id: b.class_id, student_nos: nos },
                              });
                              setClub430StudentInput('');
                              void apiRequest<NonNullable<typeof meterStatus>>('/api/v1/metering/status', { role: 'teacher' }).then(setMeterStatus).catch(() => {});
                              notify(`已登记 ${nos.length} 名社团学员 1 节课时（本次触发扣点 ${r.total_deducted} 点，剩余 ${r.balance} 点）`);
                            } catch (err) {
                              notify(err instanceof Error ? err.message : '课时登记失败', 'warn');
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

          {/* ================= 教师设置（授权只读 + 改本人密码） ================= */}
          {tab === 'settings' && (
            <div className="max-w-xl space-y-6">
              <div className="rounded-2xl border border-[#E2E8F0] p-5">
                <h2 className="text-lg font-black text-[#0F172A]">当前授权状态（只读）</h2>
                <div className="mt-3 space-y-1.5 text-sm text-[#334155]">
                  <div>学校与场地：{String(licStatus?.school_name ?? '')} · {String(licStatus?.venue_name ?? '')}</div>
                  <div>服务器版本：v{String(licStatus?.server_version ?? '')} · {String(licStatus?.curriculum_version_label ?? '')}</div>
                  <div>
                    学生席位：{(licStatus?.license as Record<string, unknown> | undefined)?.student_seats ? `${(licStatus?.license as Record<string, unknown>).student_seats} 个` : '未导入授权'}（当前在线 {String(licStatus?.online_seats ?? 0)} 个）
                  </div>
                  <div>
                    年度服务期限：{(licStatus?.license as Record<string, unknown> | undefined)?.service_start_date ? `${(licStatus?.license as Record<string, unknown>).service_start_date} 至 ${(licStatus?.license as Record<string, unknown>).service_end_date}` : '—'}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] p-5">
                <h2 className="text-lg font-black text-[#0F172A]">修改登录密码</h2>
                <div className="mt-3 space-y-3">
                  <input
                    type="password"
                    value={oldPwd}
                    onChange={(e) => setOldPwd(e.target.value)}
                    placeholder="当前密码"
                    className="w-full rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-sm"
                  />
                  <input
                    type="password"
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
        </main>
      </div>

      {/* 全屏投屏重放弹窗（TE-14） */}
      {fullscreenReplay && replayData && projectionSim && (
        <div className="yq-fade-in fixed inset-0 z-50 flex flex-col bg-[#16202A] p-5 text-white">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="rounded-lg bg-[#EA5B18] px-3 py-1 text-sm font-black">
                {String(replayData.seat_no).padStart(2, '0')} 号座位
              </span>
              <span className="text-xl font-black">{replayData.display_names.join('　')}</span>
              <span className="text-sm text-slate-300">
                {replayData.task.title} · 判定：{tOutcome(projectionSim.outcome)} · 用时 {projectionSim.durationS} 秒
              </span>
            </div>
            <button
              type="button"
              onClick={() => setFullscreenReplay(false)}
              className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-4 py-2 text-sm font-bold hover:bg-white/25 cursor-pointer"
            >
              <X className="h-4 w-4" />
              退出全屏投影
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <React.Suspense
              fallback={
                <div className="flex h-full items-center justify-center rounded-2xl bg-slate-900/60 text-sm font-semibold text-slate-300">
                  正在载入 3D 投屏视口...
                </div>
              }
            >
              <SimViewport3D
                scene={replayData.scene}
                taskAnchors={replayData.task.scene.anchors}
                modelId={replayData.task.robot.model_id}
                frames={projectionSim.frames}
                currentTime={replayT}
                liveTimeRef={replayTRef}
                totalDurationS={projectionSim.durationS}
                isPlaying={replayPlaying}
                collisionPos={projectionSim.collisionPos}
              />
            </React.Suspense>
          </div>
          <div className="mt-3 flex items-center gap-4">
            <button
              type="button"
              onClick={() => setReplayPlaying((p) => !p)}
              className="rounded-xl bg-white px-5 py-2 text-sm font-bold text-[#0F172A] cursor-pointer"
            >
              {replayPlaying ? '暂停' : '播放'}
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(1, projectionSim.durationS)}
              step={0.1}
              value={replayT}
              onChange={(e) => {
                setReplayPlaying(false);
                setReplayT(Number(e.target.value));
              }}
              className="yq-slider flex-1"
            />
            <span className="font-mono text-sm">
              {replayT.toFixed(1)}s / {projectionSim.durationS.toFixed(1)}s
            </span>
          </div>
        </div>
      )}

      {/* 全班清空二次确认弹窗 */}
      {showClearAllModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-black text-[#9A3412]">确认清空全班编辑区？</h3>
            <p className="mt-2 text-sm text-[#475569]">
              清空前系统会自动为每个座位保存一份作品快照（可在过程记录与投屏栏中追溯找回），然后恢复为单元初始积木。
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowClearAllModal(false)} className="yq-btn-secondary cursor-pointer">
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowClearAllModal(false);
                  void sendControl('clear_all', { confirmed: true });
                }}
                className="yq-btn-danger cursor-pointer"
              >
                确认自动快照并清空
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 临时调座与缺勤弹窗 */}
      {showTempSeatModal && activeSession && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-lg rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[#0F172A]">本节课临时缺勤标记</h3>
              <button type="button" onClick={() => setShowTempSeatModal(false)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <p className="mt-1 text-xs text-[#475569]">仅影响本节课的作品归档与看板显示，不改动班级固定座次表。</p>
            <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto">
              {(tempSeatStudents.length > 0 ? tempSeatStudents : students).map((st) => {
                const isAbs = activeSession.absent_nos.includes(st.student_no);
                return (
                  <label key={st.student_no} className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm hover:border-[#0E3386]/40 cursor-pointer">
                    <span><strong>{st.name}</strong> <span className="font-mono text-xs text-[#616E7C]">{st.student_no}</span></span>
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <input
                        type="checkbox"
                        checked={isAbs}
                        onChange={(e) => void sendControl('toggle_absent', { student_no: st.student_no, absent: e.target.checked })}
                        className="h-4 w-4 accent-[#0E3386]"
                      />
                      缺勤
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 新建班级弹窗 */}
      {newClassModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-black text-[#0F172A]">新建班级</h3>
            <div className="mt-3 space-y-3">
              <input value={newClassName} onChange={(e) => setNewClassName(e.target.value)} placeholder="班级名称（如 四年级（1）班）" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-sm outline-none focus:border-[#0E3386] focus:bg-white" />
              <Select value={newClassGrade} onValueChange={setNewClassGrade}>
                <SelectTrigger className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {['三年级', '四年级', '五年级', '六年级', '初一', '初二', '高一', '高二'].map((g) => (
                    <SelectItem key={g} value={g}>{g}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setNewClassModal(false)} className="yq-btn-secondary cursor-pointer">取消</button>
              <button
                type="button"
                onClick={async () => {
                  if (!newClassName.trim()) return;
                  const r = await apiRequest<{ class_id: string }>('/api/v1/classes', {
                    method: 'POST',
                    role: 'teacher',
                    body: { name: newClassName.trim(), grade: newClassGrade },
                  });
                  setNewClassModal(false);
                  setNewClassName('');
                  await loadClasses();
                  setSelectedClassId(r.class_id);
                  notify('班级已创建');
                }}
                className="yq-btn-primary cursor-pointer"
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 备课添加单元选择器 */}
      {showAddUnitPicker && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in flex max-h-[80vh] w-full max-w-2xl flex-col rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="text-lg font-black text-[#0F172A]">选择已开通单元加入备课</h3>
              <button type="button" onClick={() => setShowAddUnitPicker(false)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-3 grid gap-2.5 overflow-y-auto sm:grid-cols-2">
              {prepCatalogPool.filter((u) => u.authorized).map((u) => (
                <button
                  key={u.unit_id}
                  type="button"
                  onClick={() => addUnitToPrep(u)}
                  className="yq-panel yq-panel-hover p-3 text-left hover:border-[#0E3386] cursor-pointer"
                >
                  <div className="font-bold text-[#0F172A]">{u.title}</div>
                  <div className="text-xs text-[#475569]">{u.scene_name} · {getRobotSpec(u.model_id).shortName} · 第 {u.levels.default} 档</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 复制课堂计划到其他班 */}
      {showCopyModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in w-full max-w-sm rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-black text-[#0F172A]">复制课堂计划到其他班</h3>
            <Select value={copyTargetClassId} onValueChange={setCopyTargetClassId}>
              <SelectTrigger className="mt-3 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {normalClasses.map((c) => <SelectItem key={c.class_id} value={c.class_id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCopyModal(false)} className="yq-btn-secondary cursor-pointer">取消</button>
              <button
                type="button"
                onClick={async () => {
                  await apiRequest(`/api/v1/lesson-plans/${editingPlanId}/copy`, {
                    method: 'POST',
                    role: 'teacher',
                    body: { target_class_id: copyTargetClassId },
                  });
                  setShowCopyModal(false);
                  notify('已复制到目标班级');
                }}
                className="yq-btn-primary cursor-pointer"
              >
                复制
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 选择班级开课弹窗 */}
      {showStartClassModal && (() => {
        const classPlans = modalPlans.filter((p) => p.class_id === startClassId);
        const listForPicker = classPlans.length > 0 ? classPlans : modalPlans;
        return (
          <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
            <div
              role="dialog"
              aria-modal="true"
              aria-label="开课设置"
              className="yq-scale-in w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl"
            >
              <h3 className="text-lg font-black text-[#0F172A]">开课设置</h3>
              <div className="mt-3 space-y-3">
                <div>
                  <label className="text-xs font-bold text-[#475569]">选择班级</label>
                  <Select
                    value={startClassId}
                    onValueChange={(nextCid) => {
                      setStartClassId(nextCid);
                      const matched = modalPlans.filter((p) => p.class_id === nextCid);
                      setStartPlanId((matched[0] ?? modalPlans[0])?.plan_id ?? '');
                    }}
                  >
                    <SelectTrigger className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {classes.filter((c) => !c.archived).map((c) => <SelectItem key={c.class_id} value={c.class_id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs font-bold text-[#475569]">
                    选择课堂计划{classPlans.length === 0 && modalPlans.length > 0 ? '（本班暂无专属计划，显示全部可用计划）' : ''}
                  </label>
                  <Select value={startPlanId} onValueChange={setStartPlanId}>
                    <SelectTrigger className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {listForPicker.length === 0 && <SelectItem value="">暂无可用课堂计划，请先在「备课」中创建</SelectItem>}
                      {listForPicker.map((p) => <SelectItem key={p.plan_id} value={p.plan_id}>{p.title}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={() => setShowStartClassModal(false)} className="yq-btn-secondary cursor-pointer">取消</button>
                <button
                  type="button"
                  disabled={!startClassId || !startPlanId}
                  onClick={async () => {
                    try {
                      const r = await apiRequest<{ class_code: string }>('/api/v1/sessions/start', {
                        method: 'POST',
                        role: 'teacher',
                        body: { class_id: startClassId, plan_id: startPlanId },
                      });
                      setShowStartClassModal(false);
                      await loadActiveSession();
                      notify(`开课成功！班级码：${r.class_code}`);
                    } catch (err) {
                      if (!handleTeacherAuthErr(err)) notify(err instanceof Error ? err.message : '开课失败', 'warn');
                    }
                  }}
                  className="yq-btn-primary disabled:opacity-40 cursor-pointer"
                >
                  立即开课
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* PRD V2.3 TE-21：新课标 & 广东“2+1”一键学期套餐弹窗 */}
      {showSemesterModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in flex max-h-[86vh] w-full max-w-3xl flex-col rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h3 className="text-lg font-black text-[#0F172A]">导入整学期教学计划</h3>
                <p className="mt-0.5 text-xs text-[#475569]">目标班级：{currentClass?.name ?? selectedClassId} · 导入后生成 10 节课时计划，可导出教学大纲</p>
              </div>
              <button type="button" onClick={() => setShowSemesterModal(false)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {semesterTemplates.map((tpl) => {
                const active = selectedTemplateId === tpl.template_id;
                return (
                  <button
                    key={tpl.template_id}
                    type="button"
                    onClick={() => setSelectedTemplateId(tpl.template_id)}
                    className={`rounded-2xl border-2 p-3.5 text-left transition cursor-pointer ${
                      active ? 'border-[#0E3386] bg-[#EAEFFA]/60' : 'border-[#E2E8F0] bg-white hover:border-[#0E3386]/40'
                    }`}
                  >
                    <div className="text-xs font-bold text-[#EA5B18]">{tpl.grade_band} · {tpl.total_lessons} 课时</div>
                    <div className="mt-1 text-sm font-black text-[#0F172A]">{tpl.title}</div>
                    <div className="mt-1 text-[11px] leading-relaxed text-[#475569]">{tpl.description}</div>
                  </button>
                );
              })}
            </div>
            {(() => {
              const cur = semesterTemplates.find((t) => t.template_id === selectedTemplateId);
              if (!cur) return null;
              return (
                <div className="mt-4 flex-1 overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                  <div className="mb-2 font-bold text-[#0E3386]">对标政策：{cur.policy_alignment}</div>
                  <div className="divide-y divide-[#E2E8F0]">
                    {cur.lessons.map((l) => (
                      <div key={l.lesson_no} className="flex items-center justify-between gap-2 py-1.5">
                        <span className="font-bold text-[#0F172A]">{l.title}</span>
                        <span className="shrink-0 text-[#475569]">
                          {l.focus_point}
                          {l.enable_python_view ? ' · Python 对照' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-4">
              <div className="flex gap-2">
                <a
                  href={buildDownloadUrl(`/api/v1/exports/syllabus?template_id=${selectedTemplateId}&class_id=${selectedClassId}&format=html`, 'teacher')}
                  target="_blank"
                  rel="noreferrer"
                  className="yq-btn-secondary inline-flex items-center gap-1 text-xs font-bold"
                >
                  <Printer className="h-3.5 w-3.5" />
                  打印 PDF 大纲
                </a>
                <a
                  href={buildDownloadUrl(`/api/v1/exports/syllabus?template_id=${selectedTemplateId}&class_id=${selectedClassId}&format=doc`, 'teacher')}
                  className="yq-btn-secondary inline-flex items-center gap-1 text-xs font-bold"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出 Word (.doc) 大纲
                </a>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowSemesterModal(false)} className="yq-btn-secondary cursor-pointer">
                  取消
                </button>
                <button
                  type="button"
                  disabled={importingSemester}
                  onClick={async () => {
                    setImportingSemester(true);
                    try {
                      const r = await apiRequest<{ imported_count: number; template: { title: string } }>('/api/v1/lesson-plans/import-semester', {
                        method: 'POST',
                        role: 'teacher',
                        body: { class_id: selectedClassId, template_id: selectedTemplateId },
                      });
                      const list = await loadPlans(selectedClassId);
                      if (list[0]) {
                        setEditingPlanId(list[0].plan_id);
                        setPlanTitle(list[0].title);
                        setPlanUnits(list[0].units);
                      }
                      setShowSemesterModal(false);
                      notify(`已一键导入「${r.template.title}」（共 ${r.imported_count} 课时）`);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : '导入学期计划失败', 'warn');
                    } finally {
                      setImportingSemester(false);
                    }
                  }}
                  className="yq-btn-primary cursor-pointer"
                >
                  {importingSemester ? '正在导入…' : '一键导入 10 课时到本班'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 教室投屏 4 页授课课件模态框（支持全屏、闭环聚焦讲授、课堂投票预测与揭晓） */}
      {lectureModal && lectureModal.unit.lesson && (() => {
        const { unit, slideIndex, revealedPredict, revealedQuiz, spotlightLoop = null, classPickedPredict = null } = lectureModal;
        const lesson = unit.lesson;
        if (!lesson) return null;
        const slideTitles = ['① 情境导入', '② 看·想·动原理', '③ 任务与先预测', '④ 复盘与安全思辨'];
        const toggleFullscreen = () => {
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else {
            void document.documentElement.requestFullscreen?.().catch(() => {});
          }
        };
        return (
          <div className="yq-fade-in fixed inset-0 z-50 flex flex-col bg-[#0B1220] text-slate-100">
            {/* 顶部控制条 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0F172A] px-6 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="rounded-lg bg-[#EA5B18] px-2.5 py-1 text-xs font-black text-white">
                  授课课件
                </span>
                <h2 className="truncate text-lg font-black text-white">
                  {unit.title}
                </h2>
                <span className="hidden rounded-md bg-white/10 px-2.5 py-0.5 text-xs font-bold text-blue-200 md:inline">
                  {lesson.module_name} · {lesson.tier_label}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {slideTitles.map((st, idx) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setLectureModal((cur) => (cur ? { ...cur, slideIndex: idx } : null))}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer ${
                      slideIndex === idx
                        ? 'bg-white text-[#0F172A]'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {st}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title="切换全屏投影"
                  className="ml-1 inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-bold text-slate-200 hover:bg-white/20 cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">全屏</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                    setLectureModal(null);
                  }}
                  className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                  aria-label="关闭授课课件"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* 幻灯片主体 */}
            <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-10">
              <div className="mx-auto flex h-full max-w-6xl flex-col justify-center">
                {/* 第 1 页：情境导入 */}
                {slideIndex === 0 && (
                  <div className="grid items-center gap-8 lg:grid-cols-12">
                    <div className="space-y-4 lg:col-span-5">
                      <div className="overflow-hidden rounded-3xl border border-white/15 bg-white p-2 shadow-xl">
                        <div className="aspect-[340/216] w-full overflow-hidden rounded-2xl">
                          <SceneIllustration
                            sceneId={unit.scene_id}
                            modelId={unit.model_id}
                            anchors={unit.anchors}
                          />
                        </div>
                      </div>
                      <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                        <div className="text-xs font-extrabold text-blue-300">现实生活中的同款机器人</div>
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {lesson.real_world.cases.map((c, i) => (
                            <span key={i} className="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold text-white">
                              {c}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-6 lg:col-span-7">
                      <div className="inline-flex items-center gap-2 rounded-full bg-blue-500/20 px-4 py-1 text-sm font-bold text-blue-200">
                        核心主线：{lesson.theme_line}
                      </div>
                      <h3 className="text-3xl font-black leading-tight text-white sm:text-4xl">
                        {lesson.story.title}
                      </h3>
                      <p className="text-lg leading-relaxed text-slate-200 sm:text-xl">
                        {lesson.story.scene_hook}
                      </p>
                      <div className="rounded-2xl border-l-4 border-l-[#EA5B18] bg-[#EA5B18]/15 p-5">
                        <div className="text-xs font-extrabold text-amber-300">课堂导入提问</div>
                        <p className="mt-1.5 text-xl font-black text-white sm:text-2xl">
                          {lesson.story.question}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* 第 2 页：看·想·动原理课（点击任意阶段可聚光高亮分步讲解） */}
                {slideIndex === 1 && (
                  <div className="space-y-6">
                    <div>
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-blue-300">
                          本课机器人的「看 · 想 · 动 · 反馈」闭环
                        </span>
                        <span className="text-xs font-semibold text-slate-400">
                          {spotlightLoop !== null ? '再次点击恢复全部高亮' : '点击任意阶段聚光分步讲解'}
                        </span>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {[
                          { label: '看 · 感知', text: lesson.loop_breakdown.see, icon: Eye, ring: 'border-sky-400/50 bg-sky-500/15 text-sky-200' },
                          { label: '想 · 决策', text: lesson.loop_breakdown.think, icon: Cpu, ring: 'border-violet-400/50 bg-violet-500/15 text-violet-200' },
                          { label: '动 · 执行', text: lesson.loop_breakdown.act, icon: Zap, ring: 'border-orange-400/50 bg-orange-500/15 text-orange-200' },
                          { label: '再看 · 反馈', text: lesson.loop_breakdown.feedback, icon: RotateCcw, ring: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' },
                        ].map((node, idx) => {
                          const NIcon = node.icon;
                          const dimmed = spotlightLoop !== null && spotlightLoop !== idx;
                          const focused = spotlightLoop === idx;
                          return (
                            <button
                              key={node.label}
                              type="button"
                              onClick={() =>
                                setLectureModal((cur) =>
                                  cur ? { ...cur, spotlightLoop: cur.spotlightLoop === idx ? null : idx } : null,
                                )
                              }
                              className={`rounded-2xl border p-5 text-left transition cursor-pointer ${node.ring} ${
                                dimmed ? 'opacity-35 scale-[0.98]' : focused ? 'ring-2 ring-white scale-[1.02]' : 'hover:scale-[1.01]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-sm font-black">
                                <span className="flex items-center gap-2">
                                  <NIcon className="h-4.5 w-4.5" />
                                  {node.label}
                                </span>
                                <span className="font-mono text-xs opacity-60">0{idx + 1}</span>
                              </div>
                              <p className="mt-2.5 text-base leading-relaxed font-semibold text-white">
                                {node.text}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="mb-3 text-sm font-extrabold text-amber-300">本课核心原理卡片</div>
                      <div className={`grid gap-4 ${lesson.concepts.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
                        {lesson.concepts.map((c, idx) => (
                          <div key={idx} className="flex flex-col justify-between rounded-2xl border border-white/15 bg-white/8 p-5">
                            <div>
                              <h4 className="text-xl font-black text-white">{c.title}</h4>
                              <p className="mt-2.5 text-base leading-relaxed text-slate-200">{c.explain}</p>
                              {c.analogy && (
                                <p className="mt-3 rounded-xl bg-white/10 px-3.5 py-2 text-sm font-semibold text-blue-100">
                                  生活类比：{c.analogy}
                                </p>
                              )}
                            </div>
                            {c.subject_link && (
                              <div className="mt-4 border-t border-white/10 pt-2.5 text-xs font-bold text-amber-300">
                                课标衔接：{c.subject_link}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 第 3 页：今日任务与全班预测 */}
                {slideIndex === 2 && (
                  <div className="space-y-6">
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-2xl border border-blue-400/35 bg-blue-500/15 p-5">
                        <div className="text-xs font-extrabold text-blue-200">今日实训目标</div>
                        <p className="mt-2 text-2xl font-black leading-snug text-white">{unit.summary}</p>
                      </div>
                      <div className="rounded-2xl border border-orange-400/40 bg-orange-500/15 p-5">
                        <div className="text-xs font-extrabold text-amber-300">必须遵守的安全规则</div>
                        <p className="mt-2 text-xl font-bold leading-snug text-white">{unit.safety}</p>
                      </div>
                    </div>

                    <div className="rounded-3xl border border-white/15 bg-white/8 p-6">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-2 rounded-full bg-[#EA5B18] px-3.5 py-1 text-xs font-black text-white">
                          <Lightbulb className="h-3.5 w-3.5" />
                          实验前预测
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setLectureModal((cur) => (cur ? { ...cur, revealedPredict: !cur.revealedPredict } : null))
                          }
                          className="rounded-xl bg-white px-4 py-1.5 text-sm font-extrabold text-[#0F172A] transition hover:bg-blue-100 cursor-pointer"
                        >
                          {revealedPredict ? '隐藏解析' : '揭晓解析'}
                        </button>
                      </div>
                      <h4 className="mt-4 text-2xl font-black text-white">
                        {lesson.predict_prompt.question}
                      </h4>
                      <div className="mt-4 grid gap-3 sm:grid-cols-3">
                        {lesson.predict_prompt.options.map((opt, idx) => {
                          const isAns = idx === lesson.predict_prompt.answer_index;
                          const isPicked = classPickedPredict === idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                setLectureModal((cur) =>
                                  cur ? { ...cur, classPickedPredict: cur.classPickedPredict === idx ? null : idx } : null,
                                )
                              }
                              className={`rounded-2xl border-2 px-4 py-3.5 text-left text-base font-bold transition cursor-pointer ${
                                revealedPredict && isAns
                                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                                  : isPicked
                                    ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                                    : 'border-white/15 bg-white/5 text-slate-100 hover:border-white/35'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span>
                                  <span className="mr-2 font-mono text-amber-300">{String.fromCharCode(65 + idx)}.</span>
                                  {opt}
                                </span>
                                {isPicked && !revealedPredict && (
                                  <span className="shrink-0 rounded bg-amber-400/30 px-2 py-0.5 text-[11px] font-black text-amber-200">
                                    已选
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      {revealedPredict && (
                        <div className="mt-4 rounded-2xl border border-emerald-400/40 bg-emerald-500/15 px-5 py-3.5 text-base font-semibold text-emerald-100">
                          原理解析：{lesson.predict_prompt.hint}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 第 4 页：课后复盘快答与安全伦理思辨 */}
                {slideIndex === 3 && (
                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="space-y-4 lg:col-span-7">
                      <div className="text-sm font-extrabold text-blue-300">课堂巩固测验（点击揭晓答案）</div>
                      {lesson.quiz.map((q, qIdx) => {
                        const shown = Boolean(revealedQuiz[qIdx]);
                        return (
                          <div key={qIdx} className="rounded-2xl border border-white/15 bg-white/8 p-5">
                            <div className="flex items-start justify-between gap-3">
                              <h4 className="text-lg font-black text-white">
                                {qIdx + 1}. {q.question}
                              </h4>
                              <button
                                type="button"
                                onClick={() =>
                                  setLectureModal((cur) =>
                                    cur
                                      ? { ...cur, revealedQuiz: { ...cur.revealedQuiz, [qIdx]: !shown } }
                                      : null,
                                  )
                                }
                                className="shrink-0 rounded-lg bg-white px-3 py-1 text-xs font-extrabold text-[#0F172A] hover:bg-blue-100 cursor-pointer"
                              >
                                {shown ? '隐藏' : '揭晓答案'}
                              </button>
                            </div>
                            <div className="mt-3 grid gap-2 sm:grid-cols-3">
                              {q.options.map((opt, oIdx) => (
                                <div
                                  key={oIdx}
                                  className={`rounded-xl border px-3 py-2 text-sm font-bold ${
                                    shown && oIdx === q.answer_index
                                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                                      : 'border-white/10 bg-white/5 text-slate-200'
                                  }`}
                                >
                                  {String.fromCharCode(65 + oIdx)}. {opt}
                                </div>
                              ))}
                            </div>
                            {shown && (
                              <p className="mt-3 rounded-xl bg-emerald-500/15 px-3.5 py-2 text-sm font-semibold text-emerald-100">
                                解析：{q.explanation}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-4 lg:col-span-5">
                      <div className="rounded-2xl border border-emerald-400/40 bg-emerald-500/15 p-5">
                        <div className="flex items-center gap-2 text-sm font-black text-emerald-200">
                          <Award className="h-5 w-5" />
                          本课素养徽章 · {lesson.badge.name}
                        </div>
                        <p className="mt-2 text-sm font-semibold text-white">{lesson.badge.tagline}</p>
                      </div>

                      <div className="rounded-2xl border border-orange-400/40 bg-orange-500/15 p-5">
                        <div className="text-xs font-extrabold text-amber-300">课堂伦理与生活思考</div>
                        <p className="mt-2 text-base font-bold leading-relaxed text-white">{lesson.reflection}</p>
                        <p className="mt-2.5 text-sm text-orange-100/90">安全边界：{lesson.real_world.safety_ethics}</p>
                      </div>

                      <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                        <div className="mb-2 text-xs font-extrabold text-slate-300">本课 45 分钟教学节奏</div>
                        <div className="space-y-1.5 text-xs">
                          {lesson.classroom_pacing.map((st, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-2 text-slate-200">
                              <span className="font-bold">{st.phase}</span>
                              <span className="font-mono text-blue-300">{st.minutes}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 底部翻页栏 */}
            <div className="flex items-center justify-between gap-4 border-t border-white/10 bg-[#0F172A] px-6 py-3.5">
              <button
                type="button"
                disabled={slideIndex === 0}
                onClick={() =>
                  setLectureModal((cur) => (cur ? { ...cur, slideIndex: Math.max(0, cur.slideIndex - 1) } : null))
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/20 disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                上一页
              </button>
              <span className="text-xs font-semibold text-slate-400">
                第 {slideIndex + 1} / 4 页 · 支持键盘 ← → 翻页 · Esc 退出
              </span>
              {slideIndex < 3 ? (
                <button
                  type="button"
                  onClick={() =>
                    setLectureModal((cur) => (cur ? { ...cur, slideIndex: Math.min(3, cur.slideIndex + 1) } : null))
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-5 py-2 text-sm font-extrabold text-white transition hover:bg-[#D44D0F] cursor-pointer"
                >
                  下一页
                  <ChevronRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setLectureModal(null)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#236B46] px-5 py-2 text-sm font-extrabold text-white transition hover:bg-[#1D5C3B] cursor-pointer"
                >
                  结束讲解，回到课堂
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* 教案 / 课件弹窗 */}
      {docModal && (
        <div className="yq-fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-xs">
          <div className="yq-scale-in flex max-h-[80vh] w-full max-w-xl flex-col rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="text-lg font-black text-[#0F172A]">{docModal.title}</h3>
              <button type="button" onClick={() => setDocModal(null)} className="rounded-lg p-1 text-[#475569] hover:bg-[#EFF3F8] cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <pre className="mt-4 flex-1 overflow-y-auto whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#0F172A]">
              {docModal.content}
            </pre>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([docModal.content], { type: 'text/markdown;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${docModal.title}.md`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="yq-btn-secondary inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                导出文件
              </button>
              <button type="button" onClick={() => setDocModal(null)} className="yq-btn-primary cursor-pointer">
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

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
