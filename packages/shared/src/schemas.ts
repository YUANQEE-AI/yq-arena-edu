import { z } from 'zod';

export const LevelSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type DifficultyLevel = z.infer<typeof LevelSchema>;

export const AnchorTypeSchema = z.enum([
  'start',
  'checkpoint',
  'obstacle',
  'shelf',
  'load',
  'unload',
  'target',
  'object',
  'meter',
  'sign',
]);

export const SceneAnchorSchema = z.object({
  id: z.string().min(1),
  type: AnchorTypeSchema,
  label: z.string().min(1),
  /** 可选覆盖坐标 [x, y, z]（米），默认取场景定义 */
  position: z.tuple([z.number(), z.number(), z.number()]).optional(),
  color: z.string().optional(),
  signText: z.string().optional(),
  meterValue: z.string().optional(),
  meterNormal: z.boolean().optional(),
  objectLabel: z.string().optional(),
  size: z.tuple([z.number(), z.number(), z.number()]).optional(),
  /** 动态障碍物（例如快递员经过后离开），用于测试停下等待继续走 */
  moving: z
    .object({
      axis: z.enum(['x', 'z']),
      amplitude: z.number(),
      periodS: z.number(),
      leaveAfterS: z.number().optional(),
    })
    .optional(),
});
export type SceneAnchor = z.infer<typeof SceneAnchorSchema>;

export const ScoringMetricSchema = z.object({
  name: z.string(),
  key: z.enum(['completed', 'time', 'no_collision']).optional(),
  type: z.enum(['binary', 'time_ratio']),
  weight: z.number().min(0).max(1),
  minWeight: z.number().min(0).max(1).optional(),
  maxWeight: z.number().min(0).max(1).optional(),
});
export type ScoringMetric = z.infer<typeof ScoringMetricSchema>;

export const RubricItemSchema = z.object({
  item: z.string(),
  weight: z.number().min(0).max(1),
});
export type RubricItem = z.infer<typeof RubricItemSchema>;

export const TaskParamSpecSchema = z.object({
  name: z.string(),
  label: z.string().optional(),
  block: z.string(),
  min: z.number(),
  max: z.number(),
  default: z.number(),
  step: z.number().positive(),
  unit: z.string(),
});
export type TaskParamSpec = z.infer<typeof TaskParamSpecSchema>;

export const GoalSpecSchema = z.object({
  type: z.enum([
    'visit_in_order',
    'sort_objects',
    'transport_cargo',
    'patrol_and_read',
    'interact_and_greet',
  ]),
  anchors: z.array(z.string()).default([]),
  photo_at: z.array(z.string()).default([]),
  recognize_at: z.array(z.string()).default([]),
  read_meter_at: z.array(z.string()).default([]),
  /** 机械臂分拣目标映射：objectAnchorId -> targetZoneAnchorId */
  placements: z.record(z.string(), z.string()).optional(),
  /** 搬运次数要求 */
  deliveries: z.number().int().min(1).optional(),
  /** 必须执行的机型动作 */
  required_actions: z.array(z.string()).optional(),
  /** 是否要求机械臂回到初始姿态 */
  require_reset_pose: z.boolean().optional(),
  /** 必须包含的积木类型（例如用于教学考察 repeat / guard） */
  require_guard: z.boolean().optional(),
});
export type GoalSpec = z.infer<typeof GoalSpecSchema>;

export const EmbodiedModuleIdSchema = z.enum([
  'embodiment',
  'perception',
  'control',
  'learning',
  'ethics',
]);
export type EmbodiedModuleId = z.infer<typeof EmbodiedModuleIdSchema>;

export const LessonConceptCardSchema = z.object({
  title: z.string().min(1),
  explain: z.string().min(1),
  analogy: z.string().optional(),
  subject_link: z.string().optional(),
});

export const LessonQuizItemSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2),
  answer_index: z.number().int().min(0),
  explanation: z.string().min(1),
});

export const LessonPacingStepSchema = z.object({
  phase: z.string().min(1),
  minutes: z.string().min(1),
  teacher_action: z.string().min(1),
  student_action: z.string().min(1),
});

export const LessonContentSchema = z.object({
  module_id: EmbodiedModuleIdSchema,
  module_name: z.string().min(1),
  tier_label: z.string().min(1),
  theme_line: z.string().min(1),
  story: z.object({
    title: z.string().min(1),
    scene_hook: z.string().min(1),
    question: z.string().min(1),
  }),
  loop_breakdown: z.object({
    see: z.string().min(1),
    think: z.string().min(1),
    act: z.string().min(1),
    feedback: z.string().min(1),
  }),
  concepts: z.array(LessonConceptCardSchema).min(2),
  predict_prompt: z.object({
    question: z.string().min(1),
    options: z.array(z.string().min(1)).min(2),
    answer_index: z.number().int().min(0),
    hint: z.string().min(1),
  }),
  failure_insights: z.record(
    z.object({
      title: z.string().min(1),
      body: z.string().min(1),
    }),
  ),
  real_world: z.object({
    cases: z.array(z.string().min(1)).min(1),
    safety_ethics: z.string().min(1),
  }),
  quiz: z.array(LessonQuizItemSchema).min(2),
  reflection: z.string().min(1),
  badge: z.object({
    name: z.string().min(1),
    tagline: z.string().min(1),
  }),
  classroom_pacing: z.array(LessonPacingStepSchema).min(3),
});
export type LessonContent = z.infer<typeof LessonContentSchema>;

/**
 * 表 9-1　统一任务描述 JSON（schema_version = "1.0"）
 * 一期用于引导模式，预留 views / training / robot_hw 供二期三期使用。
 */
export const TaskDescriptionSchema = z.object({
  schema_version: z.string().default('1.0'),
  unit_id: z.string().min(1),
  title: z.string().min(1),
  unit_type: z.enum(['sim', 'assembly']).default('sim'),
  pack_id: z.string().default('PACK-BASE-1.0'),
  mode: z.enum(['guided', 'experiment', 'pro']).default('guided'),
  levels: z.object({
    min: LevelSchema,
    max: LevelSchema,
    default: LevelSchema,
  }),
  meta: z.object({
    grades: z.string(),
    duration_min: z.number().int().positive(),
    domain: z.string(),
    objectives: z.array(z.string()).min(1),
    safety: z.string().min(1),
    summary: z.string().optional(),
    steps: z.array(z.string()).optional(),
    curriculum_standard: z.string().optional(),
    curriculum_standards: z.array(z.string()).optional(),
    gd_2plus1_grade: z.string().optional(),
    competition_tags: z.array(z.string()).optional(),
    lesson: LessonContentSchema.optional(),
    copyright: z.string().optional(),
  }),
  scene: z.object({
    scene_id: z.string(),
    version: z.string(),
    anchors: z.array(SceneAnchorSchema),
  }),
  robot: z.object({
    model_id: z.enum(['QUAD-GO2', 'ARM-SO101', 'BIPED-MICRODUCK', 'WHEEL-FHL']),
    skills: z.array(z.string()),
    start_yaw_deg: z.number().optional(),
  }),
  goal: GoalSpecSchema,
  constraints: z.object({
    time_limit_s: z.number().positive().default(120),
    safety_distance_m: z.number().positive().default(0.5),
    collision_allowed: z.boolean().default(false),
  }),
  scoring: z.object({
    visible_from_level: LevelSchema.default(4),
    metrics: z.array(ScoringMetricSchema).min(1),
  }),
  rubric: z.array(RubricItemSchema).min(1),
  blocks: z.object({
    whitelist: z.array(z.string()).min(1),
    locked: z.array(z.string()).default([]),
  }),
  params: z.array(TaskParamSpecSchema).default([]),
  perception: z.object({
    misdetect_rate: z.number().min(0).max(1).default(0),
  }),
  replay: z.object({
    trajectory: z.string().nullable(),
    reference_duration_s: z.number().optional(),
    reference_photos: z.number().optional(),
  }),
  assets: z.object({
    task_card: z.string(),
    task_card_pdf: z.string(),
    tts_audio: z.string().nullable(),
    teacher_guide: z.string(),
    slides: z.string(),
  }),
  seed: z.number().int(),
  // 二期、三期预留字段
  views: z
    .object({
      flowchart: z.unknown().nullable().default(null),
      code: z.unknown().nullable().default(null),
    })
    .default({ flowchart: null, code: null }),
  training: z.unknown().nullable().default(null),
  robot_hw: z.unknown().nullable().default(null),
});
export type TaskDescription = z.infer<typeof TaskDescriptionSchema>;

/**
 * 表 9-2　程序格式（积木树）
 */
export interface BlockNode {
  id?: string;
  type: string;
  params?: Record<string, string | number | boolean>;
  children?: BlockNode[];
  elseChildren?: BlockNode[];
}

export const BlockNodeSchema: z.ZodType<BlockNode> = z.lazy(() =>
  z.object({
    id: z.string().optional(),
    type: z.string().min(1),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    children: z.array(BlockNodeSchema).optional(),
    elseChildren: z.array(BlockNodeSchema).optional(),
  }),
);

export const ProgramSchema = z.object({
  program_version: z.string().default('1.0'),
  unit_id: z.string().min(1),
  view: z.enum(['blocks', 'flowchart', 'code']).default('blocks'),
  blocks: z.array(BlockNodeSchema),
});
export type Program = z.infer<typeof ProgramSchema>;

export type RunOutcome = 'completed' | 'incomplete' | 'collision' | 'timeout' | 'aborted';
export type WorkStatus = 'not_started' | 'editing' | 'running' | 'completed' | 'submitted' | 'returned' | 'pending_sync';

export interface SimEvent {
  t: number;
  type:
    | 'block_start'
    | 'block_end'
    | 'reach_anchor'
    | 'photo'
    | 'recognize'
    | 'read_meter'
    | 'pick'
    | 'place'
    | 'load_cargo'
    | 'unload_cargo'
    | 'obstacle_wait'
    | 'obstacle_clear'
    | 'collision'
    | 'error'
    | 'action'
    | 'finish';
  blockId?: string;
  blockType?: string;
  anchorId?: string;
  label?: string;
  code?: string;
  detail?: string;
  position?: [number, number, number];
  /** 拍照时记录的相机姿态，渲染端可据此生成真实截图 */
  cameraPose?: { pos: [number, number, number]; lookAt: [number, number, number] };
}

export interface TrajectoryFrame {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  carrying: boolean;
  blockIndex: number;
  blockId?: string;
  gaitPhase: number;
  /** 机械臂末端坐标（局部）及夹爪状态 */
  armEnd?: [number, number, number];
  armAngles?: [number, number, number, number];
  heldObjectId?: string | null;
  objectPositions?: Record<string, [number, number, number]>;
  actionAnim?: string | null;
  waitingObstacle?: boolean;
  /** 动态障碍物位置快照 */
  obstacleOffsets?: Record<string, [number, number, number]>;
}

export interface RunRecord {
  run_id: string;
  session_id: string;
  seat_no: number;
  student_nos: string[];
  unit_id: string;
  program: Program;
  params: Record<string, number>;
  weights?: Record<string, number>;
  seed: number;
  started_at: string;
  duration_s: number;
  outcome: RunOutcome;
  error_code: string;
  auto_score: number;
  collision_pos: [number, number, number] | null;
  photos_count: number;
  events: SimEvent[];
  speed_multiplier?: number;
  load_time_ms?: number;
  avg_fps?: number;
}

export interface WorkRecord {
  work_id: string;
  session_id: string;
  seat_no: number;
  student_nos: string[];
  unit_id: string;
  program: Program;
  params: Record<string, number>;
  weights?: Record<string, number>;
  saved_at: string;
  status: 'editing' | 'submitted' | 'returned' | 'pending_sync';
  auto_submitted?: boolean;
  /** A newer, pre-end draft was accepted during the one-time offline catch-up. */
  synced_after_end?: boolean;
  revision_note?: string | null;
  snapshot_reason?: string;
}

export type WorkSummary = Pick<WorkRecord, 'work_id' | 'session_id' | 'seat_no' | 'unit_id' | 'saved_at' | 'status' | 'auto_submitted' | 'synced_after_end'>;

export interface HelpRecord {
  help_id: string;
  session_id: string;
  seat_no: number;
  student_nos: string[];
  created_at: string;
  status: 'open' | 'resolved';
  resolved_at: string | null;
}

/**
 * PRD V2.0 表 3-1 统一离线授权文件格式（硬件绑定加密授权，兼容 v1 / v2）
 */
export const LicenseTypeSchema = z.enum(['perpetual', 'subscription', 'metered', 'demo']);
export type LicenseType = z.infer<typeof LicenseTypeSchema>;

export const MeterBillingModeSchema = z.enum(['study_tour', 'afterschool_430']);
export type MeterBillingMode = z.infer<typeof MeterBillingModeSchema>;

export const LicensePayloadSchema = z.object({
  license_id: z.string().min(1),
  school_name: z.string().min(1),
  venue_name: z.string().min(1),
  server_serial: z.string().min(1),
  tier: z
    .enum(['maker_classroom', 'maker_room', 'vocational_lab', 'university_lab'])
    .transform((v) => (v === 'maker_room' ? 'maker_classroom' : v)),
  tier_label: z.string(),
  modes: z.array(z.enum(['guided', 'experiment', 'pro'])),
  /** PRD V2.0 默认 45 席标准整班，跨教室扩容支持 60/90/120/200 */
  student_seats: z.number().int().min(1).max(200).default(45),
  teacher_accounts: z.number().int().min(1).max(50),
  packs: z.array(
    z.object({
      pack_id: z.string(),
      version: z.string(),
      name: z.string().optional(),
    }),
  ),
  service_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  service_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  issued_at: z.string(),
  /** V2.0 商业化四大授权模式 */
  license_type: LicenseTypeSchema.optional().default('perpetual'),
  /** 商务 SKU 标识（EDU-H1 / EDU-S1 / EDU-Y1 / DEMO-KIT 等） */
  sku: z.string().optional(),
  /** subscription 与 demo 模式必填到期日（ISO YYYY-MM-DD 或完整时间戳） */
  expire_at: z.string().nullable().optional().default(null),
  /** demo 模式强制防隐藏斜向水印文案 */
  watermark_text: z.string().nullable().optional().default(null),
  /** metered 研学/430 模式启用离线点数池 */
  meter_enabled: z.boolean().optional().default(false),
  /** 海外出海预留：ISO 国家/地区代码与默认界面语言 */
  country_code: z.string().min(2).max(8).optional().default('CN'),
  locale: z
    .string()
    .optional()
    .transform((raw): 'zh-CN' | 'zh-TW' | 'pt-PT' | 'en-US' => {
      const s = (raw ?? '').trim().toLowerCase();
      if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo' || s === 'zh-hant') return 'zh-TW';
      if (s === 'pt-pt' || s === 'pt-br' || s === 'pt') return 'pt-PT';
      if (s === 'en-us' || s === 'en-gb' || s === 'en') return 'en-US';
      return 'zh-CN';
    }),
  /** 兼容表 3-1 别名字段（可选） */
  enabled_packs: z.array(z.string()).optional(),
  service_until: z.string().optional(),
});
export type LicensePayload = z.infer<typeof LicensePayloadSchema>;

export const SignedLicenseFileSchema = z.object({
  format: z.enum(['yq-license-v1', 'yq-license-v2']),
  payload: LicensePayloadSchema,
  signature: z.string().min(16),
});
export type SignedLicenseFile = z.infer<typeof SignedLicenseFileSchema>;

/**
 * PRD V2.0 3.2 防重放离线点卡充值包（500 / 1,000 / 3,000 点）
 */
export const VoucherPayloadSchema = z.object({
  voucher_id: z.string().min(4),
  server_serial: z.string().min(1),
  points: z.number().int().positive().max(100000),
  tier_label: z.string().default('标准离线充值包'),
  issued_at: z.string(),
});
export type VoucherPayload = z.infer<typeof VoucherPayloadSchema>;

export const SignedVoucherFileSchema = z.object({
  format: z.literal('yq-voucher-v1'),
  payload: VoucherPayloadSchema,
  signature: z.string().min(16),
});
export type SignedVoucherFile = z.infer<typeof SignedVoucherFileSchema>;

export const CoursePackManifestSchema = z.object({
  pack_id: z.string(),
  name: z.string(),
  type: z.enum(['base', 'scene', 'robot', 'competition', 'campus_custom']),
  description: z.string(),
  tiers: z.array(z.string()),
  modes: z.array(z.string()),
  version: z.string(),
  min_runtime_version: z.string(),
  published_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scene_ids: z.array(z.string()).default([]),
  robot_ids: z.array(z.string()).default([]),
  unit_count: z.number().int().min(0),
});
export type CoursePackManifest = z.infer<typeof CoursePackManifestSchema>;

export const SignedCoursePackSchema = z.object({
  format: z.literal('yq-course-pack-v1'),
  manifest: CoursePackManifestSchema,
  units: z.array(TaskDescriptionSchema).optional(),
  signature: z.string().min(16),
});
export type SignedCoursePack = z.infer<typeof SignedCoursePackSchema>;

export const UpdatePackPayloadSchema = z.object({
  update_id: z.string(),
  name: z.string(),
  version: z.string(),
  curriculum_version_label: z.string(),
  min_server_version: z.string(),
  client_version: z.string(),
  published_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  changelog: z.array(z.string()),
  simulate_failure: z.boolean().optional(),
});
export type UpdatePackPayload = z.infer<typeof UpdatePackPayloadSchema>;

export const SignedUpdatePackSchema = z.object({
  format: z.literal('yq-update-pack-v1'),
  payload: UpdatePackPayloadSchema,
  signature: z.string().min(16),
});
export type SignedUpdatePack = z.infer<typeof SignedUpdatePackSchema>;

export interface LessonPlanUnitConfig {
  unit_id: string;
  level: DifficultyLevel;
  allowed_blocks: string[];
  open_params: Array<{
    name: string;
    block: string;
    min: number;
    max: number;
    default: number;
    step: number;
    unit: string;
    label?: string;
  }>;
  enable_python_view?: boolean;
  /** P1 校园专属场景切换（CL-09） */
  override_scene_id?: string | null;
  /** 第四档允许学生调整的评分权重范围 */
  weight_ranges?: Record<string, { min: number; max: number; default: number }>;
}

export interface LessonPlan {
  plan_id: string;
  class_id: string;
  title: string;
  units: LessonPlanUnitConfig[];
  created_by: string;
  prep_duration_s: number;
  created_at: string;
  updated_at: string;
}

export type RubricGrade = 'excellent' | 'good' | 'keep_going';

export interface EvaluationRecord {
  eval_id: string;
  student_no: string;
  class_id: string;
  unit_id: string;
  rubric_scores: Array<{ item: string; weight: number; grade: RubricGrade }>;
  overall_grade: RubricGrade;
  comment: string;
  teacher_name: string;
  updated_at: string;
}

/** IF-31 二期预留训练任务队列请求 */
export const TrainingJobRequestSchema = z.object({
  unit_id: z.string(),
  algorithm: z.enum(['ppo', 'sac', 'act', 'diffusion_policy']),
  dataset_id: z.string().optional(),
  max_steps: z.number().int().positive(),
  seed: z.number().int(),
});
export type TrainingJobRequest = z.infer<typeof TrainingJobRequestSchema>;

/** 课堂实时推送事件（IF-05） */
export type ClassroomPushEvent =
  | { event: 'session_started'; session_id: string; unit_id: string; unit_index: number; class_code: string }
  | { event: 'dispatch_unit'; session_id: string; unit_id: string; unit_index: number }
  | { event: 'unit_changed'; session_id: string; unit_id: string; unit_index: number }
  | { event: 'pause_all'; session_id: string; paused: boolean }
  | { event: 'focus_lock'; session_id: string; locked: boolean }
  | { event: 'seat_lock'; session_id: string; seat_no: number; locked: boolean }
  | { event: 'black_screen'; session_id: string; seat_no?: number; enabled: boolean; message?: string }
  | { event: 'input_lock'; session_id: string; seat_no?: number; locked: boolean }
  | { event: 'power_action'; session_id?: string; seat_no?: number; mode: 'reboot' | 'shutdown' | 'cancel'; delay_s: number }
  | { event: 'launch_client'; session_id?: string; seat_no?: number }
  | { event: 'force_recall'; session_id: string; seat_no?: number; ts: string }
  | { event: 'reset_all'; session_id: string; ts: string }
  | { event: 'clear_all'; session_id: string; ts: string }
  | { event: 'session_ended'; session_id: string; ts: string }
  | { event: 'work_returned'; session_id: string; seat_no: number; unit_id: string; revision_note?: string | null; ts?: string }
  | { event: 'help_resolved'; session_id: string; seat_no: number }
  | { event: 'seating_updated'; session_id: string; seat_no: number }
  | {
      event: 'session_state_sync';
      payload: {
        session_id: string;
        status: string;
        active_unit_index: number;
        active_unit_id?: string;
        work_status?: WorkRecord['status'] | null;
        work_saved_at?: string | null;
        revision_note?: string | null;
        help_active?: boolean;
        ended_at?: string | null;
        paused: boolean;
        focus_locked: boolean;
        seat_locked: boolean;
        black_screen: boolean;
        black_screen_message: string | null;
        input_locked: boolean;
      };
    }
  | {
      event: 'showcase_celebration';
      session_id: string;
      seat_no: number;
      display_names: string[];
      duration_s: number;
      auto_score?: number;
      run_id: string;
      unit_id: string;
      unit_title?: string;
      ts: string;
    }
  | {
      event: 'dashboard_refresh';
      session_id: string;
      seats: SeatDashboardItem[];
      help_queue: HelpRecord[];
      paused: boolean;
      focus_locked: boolean;
      locked_seats?: number[];
      black_screen?: boolean;
      black_screen_seats?: number[];
      input_locked?: boolean;
      input_locked_seats?: number[];
      unit_index: number;
      active_unit_id: string;
      status: string;
    };

export interface SeatDashboardItem {
  seat_no: number;
  mac_address: string | null;
  ip_address?: string | null;
  binding_source?: 'ip' | 'browser' | 'mac' | 'code' | null;
  student_nos: string[];
  display_names: string[];
  absent_nos: string[];
  online: boolean;
  status: WorkStatus;
  work_saved_at?: string | null;
  run_count: number;
  best_duration_s: number | null;
  best_outcome: RunOutcome | null;
  /** Best successful score, or best attempt when the seat has not passed yet. */
  best_auto_score?: number | null;
  last_run_id: string | null;
  help_active: boolean;
  help_since: string | null;
  pending_sync: boolean;
  client_version: string | null;
  version_mismatch: boolean;
  /** 单座精准锁定（教师单独冻结该机位） */
  seat_locked: boolean;
  /** 是否处于肃静黑屏状态（全班或单座黑屏） */
  black_screen?: boolean;
  /** 是否处于键鼠外设锁定状态 */
  input_locked?: boolean;
  /** 是否已激活 Windows 桌面底层系统护航（WH_KEYBOARD_LL + 守护） */
  os_guard_active?: boolean;
  /** 常驻后台机房守护代理是否在线（未打开学生端也可远程控机） */
  agent_online?: boolean;
  /** 终端类型：桌面客户端或纯浏览器 */
  client_platform?: 'desktop' | 'web' | null;
  /** 学生窗口当前是否处于专注前台（false 表示已切屏/切出窗口） */
  focused: boolean;
  /** 本节课累计切出/脱离窗口次数 */
  away_count: number;
}

/** A hand-in can contain an unfinished solution. A returned solution can still have a successful run. */
export function hasCompletedChallenge(seat: Pick<SeatDashboardItem, 'best_outcome'>): boolean {
  return seat.best_outcome === 'completed';
}

export function isParticipatingSeat(seat: SeatDashboardItem): boolean {
  return seat.display_names.length > 0 || seat.online || seat.run_count > 0 || seat.status !== 'not_started';
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return value === undefined ? 'null' : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',') + '}';
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * 第 9.1 节 自动得分公式：
 * 自动得分 = Σ(权重 × 指标得分) × 100
 * 完成与无碰撞的指标得分为 1 或 0，用时的指标得分为 max(0, 1 − 用时 ÷ 时间上限)。
 */
export function computeAutoScore(
  metrics: ScoringMetric[],
  outcome: RunOutcome,
  durationS: number,
  timeLimitS: number,
  hadCollision: boolean,
  customWeights?: Record<string, number>,
): number {
  const completed = outcome === 'completed' ? 1 : 0;
  const noCollision = hadCollision || outcome === 'collision' ? 0 : 1;
  const timeRatio = Math.max(0, 1 - durationS / Math.max(1, timeLimitS));

  let weightSum = 0;
  let total = 0;
  for (const m of metrics) {
    const key =
      m.key ??
      (m.type === 'time_ratio'
        ? 'time'
        : m.name.includes('碰撞')
          ? 'no_collision'
          : 'completed');
    const rawW =
      customWeights && typeof customWeights[m.name] === 'number' && Number.isFinite(customWeights[m.name])
        ? customWeights[m.name]
        : customWeights && typeof customWeights[key] === 'number' && Number.isFinite(customWeights[key])
          ? customWeights[key]
          : m.weight;
    const w = Math.max(0, Number.isFinite(rawW) ? rawW : 0);
    weightSum += w;
    const score = key === 'completed' ? completed : key === 'no_collision' ? noCollision : timeRatio;
    total += w * score;
  }
  if (weightSum <= 0) return 0;
  const normalized = Math.abs(weightSum - 1) > 0.001 ? total / weightSum : total;
  return Math.round(normalized * 1000) / 10;
}
