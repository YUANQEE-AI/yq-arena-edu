import type {
  DifficultyLevel,
  LicenseType,
  Program,
  RunRecord,
  TaskDescription,
} from '@yq-edu/shared';
import type { SceneDefinition } from '@yq-edu/sim-engine';
import type { TrainedReplayData } from '@yq-edu/curriculum';

export type StudentScreen = 'start' | 'code_entry' | 'task_card' | 'workspace' | 'replay' | 'submitted';

export interface DemoQuickUnit {
  unit_id: string;
  title: string;
  pack_id: string;
  scene_id: string;
  scene_name: string;
  model_id: string;
  level: DifficultyLevel;
  summary: string;
}

export interface JoinResponse {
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
    revision_note?: string | null;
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

export interface SeatIdentifyResp {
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

export type BrainStage = 'see' | 'think' | 'act';

export interface CapturedPhoto {
  label: string;
  t: number;
  url: string | null;
}

export interface StudentToast {
  text: string;
  tone: 'info' | 'ok' | 'warn';
}
