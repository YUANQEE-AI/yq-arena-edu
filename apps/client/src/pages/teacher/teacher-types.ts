import type {
  BlockCategory,
  DifficultyLevel,
  LessonContent,
  LessonPlanUnitConfig,
  MeterBillingMode,
  RubricGrade,
  RunRecord,
  TaskDescription,
  WorkRecord,
  WorkSummary,
} from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';

export type TeacherTab = 'classes' | 'library' | 'prep' | 'classroom' | 'portfolio' | 'batch' | 'lab_ops' | 'settings';

export interface ClassItem {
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

export interface StudentRow {
  student_no: string;
  name: string;
  class_id: string;
  status: string;
}

export interface CatalogUnit {
  unit_id: string;
  title: string;
  pack_id: string;
  pack_name: string;
  pack_type: string;
  authorized: boolean;
  scene_id: string;
  scene_name: string;
  model_id: string;
  goal_type?: string;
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

export interface PlanRow {
  plan_id: string;
  class_id: string;
  title: string;
  units: LessonPlanUnitConfig[];
  prep_duration_s: number;
  updated_at: string;
}

export interface ActiveSessionInfo {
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

export interface LastCollection {
  session_id: string;
  class_id: string;
  class_name: string;
  is_batch: boolean;
  plan_title: string | null;
  ended_at: string;
  assigned_seats: number[];
  units: Array<{ unit_id: string; title: string }>;
  works: Array<Omit<WorkSummary, 'session_id' | 'status'> & {
    student_nos: string[];
    unit_title: string;
    completed: boolean;
  }>;
}

export interface ReviewTarget {
  session_id: string;
  seat_no: number;
  unit_id: string;
  student_no?: string;
  run_id?: string;
  work_id?: string;
}

export interface ReplayPayload {
  seat_no: number;
  display_names: string[];
  task: TaskDescription;
  scene: SceneDefinition;
  runs: RunRecord[];
  selected_run: RunRecord | null;
  work: WorkRecord | null;
  snapshots: Array<{ snapshot_id: string; reason: string; created_at: string }>;
}

export interface PortfolioData {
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
    latest_work?: WorkSummary | null;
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
    session_id?: string;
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

export const CAT_ORDER: BlockCategory[] = [
  'task',
  'motion',
  'manipulation',
  'transport',
  'perception',
  'control',
  'robot_action',
];
