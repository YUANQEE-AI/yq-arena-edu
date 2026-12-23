import { openDB, type IDBPDatabase } from 'idb';
import type { Program } from '@yq-edu/shared';

/**
 * ST-12 / NF-04 / NF-07 / SV-09：学生机本地离线暂存（IndexedDB）
 * ⚠️ 隐私硬约束：本机缓存严格禁止保存学生姓名与学号！仅保存座位号、单元号、程序 AST 与参数。
 */

export interface CachedWorkDraft {
  key: string; // `${sessionId}:${seatNo}:${unitId}`
  session_id: string;
  seat_no: number;
  unit_id: string;
  program: Program;
  params: Record<string, number>;
  weights?: Record<string, number>;
  submit?: boolean;
  saved_at: string;
  synced: boolean;
}

export interface PendingRunUpload {
  run_id: string;
  session_id: string;
  seat_no: number;
  unit_id: string;
  program: Program;
  params: Record<string, number>;
  weights?: Record<string, number>;
  seed: number;
  started_at: string;
  duration_s: number;
  outcome: string;
  error_code: string;
  auto_score: number;
  collision_pos: [number, number, number] | null;
  photos_count: number;
  events: unknown[];
  speed_multiplier: number;
  load_time_ms?: number;
  avg_fps?: number;
}

const DB_NAME = 'yq_arena_edu_offline_v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('drafts')) {
          db.createObjectStore('drafts', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('pending_runs')) {
          db.createObjectStore('pending_runs', { keyPath: 'run_id' });
        }
        if (!db.objectStoreNames.contains('task_cards')) {
          db.createObjectStore('task_cards', { keyPath: 'unit_id' });
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export async function saveLocalDraft(draft: Omit<CachedWorkDraft, 'key'>): Promise<void> {
  const db = await getDb();
  const key = `${draft.session_id}:${draft.seat_no}:${draft.unit_id}`;
  // 只写入白名单无 PII 字段
  const sanitized: CachedWorkDraft = {
    key,
    session_id: draft.session_id,
    seat_no: draft.seat_no,
    unit_id: draft.unit_id,
    program: draft.program,
    params: draft.params,
    weights: draft.weights,
    submit: draft.submit,
    saved_at: draft.saved_at,
    synced: draft.synced,
  };
  await db.put('drafts', sanitized);
}

export async function getLocalDraft(sessionId: string, seatNo: number, unitId: string): Promise<CachedWorkDraft | undefined> {
  const db = await getDb();
  return db.get('drafts', `${sessionId}:${seatNo}:${unitId}`);
}

export async function getUnsyncedDrafts(): Promise<CachedWorkDraft[]> {
  const db = await getDb();
  const all = (await db.getAll('drafts')) as CachedWorkDraft[];
  return all.filter((d) => !d.synced);
}

export async function markDraftSynced(key: string, savedAt: string): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction('drafts', 'readwrite');
  const item = (await tx.store.get(key)) as CachedWorkDraft | undefined;
  const current = item && item.saved_at === savedAt && !item.synced;
  if (current) {
    await tx.store.put({ ...item, synced: true });
  }
  await tx.done;
  return Boolean(current);
}

export async function enqueuePendingRun(run: PendingRunUpload): Promise<void> {
  const db = await getDb();
  // NF-07 防御性白名单：剥离任何 student_nos / display_names / name 字段
  const sanitized: PendingRunUpload = {
    run_id: run.run_id,
    session_id: run.session_id,
    seat_no: run.seat_no,
    unit_id: run.unit_id,
    program: run.program,
    params: run.params,
    weights: run.weights,
    seed: run.seed,
    started_at: run.started_at,
    duration_s: run.duration_s,
    outcome: run.outcome,
    error_code: run.error_code,
    auto_score: run.auto_score,
    collision_pos: run.collision_pos,
    photos_count: run.photos_count,
    events: run.events,
    speed_multiplier: run.speed_multiplier,
    load_time_ms: run.load_time_ms,
    avg_fps: run.avg_fps,
  };
  await db.put('pending_runs', sanitized);
}

export async function getPendingRuns(): Promise<PendingRunUpload[]> {
  const db = await getDb();
  return (await db.getAll('pending_runs')) as PendingRunUpload[];
}

export async function removePendingRun(runId: string): Promise<void> {
  const db = await getDb();
  await db.delete('pending_runs', runId);
}

export async function cacheTaskCardOffline(unitId: string, payload: unknown): Promise<void> {
  const db = await getDb();
  await db.put('task_cards', { unit_id: unitId, payload, cached_at: new Date().toISOString() });
}
