import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createArenaServer, type ServerBundle } from '../apps/server/src/app';
import { classroomContract } from './classroom-contract';

describe('Node classroom', () => {
  let dir: string;
  let server: ServerBundle;
  let base: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'yq-classroom-cycle-'));
    server = await createArenaServer({ dataDir: dir });
    base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  });
  afterAll(async () => {
    await server?.app.close();
    server?.db.db.close();
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  classroomContract(() => base);

  it('upgrades an existing school database without changing saved work, including a second startup', () => {
    const db = server.db;
    const original = db.getSeatWork('ses_live_01', 7, 'BASE-XQ-03');
    expect(original?.program.blocks.length).toBeGreaterThan(0);
    // Recreate the previous schema in the temporary database created for this suite.
    db.db.exec('ALTER TABLE works DROP COLUMN revision_note; ALTER TABLE works DROP COLUMN synced_after_end;');
    db.initSchema();
    db.initSchema();
    expect(db.getSeatWork('ses_live_01', 7, 'BASE-XQ-03')).toEqual(original);
    expect(db.db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
  });

  it('leaves both work and help unchanged if a return fails before commit', async () => {
    const { app, db } = server;
    const login = await app.inject({
      method: 'POST', url: '/api/v1/auth/login', payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
    });
    const headers = { authorization: 'Bearer ' + login.json().token };
    const start = await app.inject({
      method: 'POST', url: '/api/v1/sessions/start', headers, payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    const { session_id, class_code } = start.json();
    const joined = (await app.inject({ method: 'POST', url: '/api/v1/student/join', payload: { class_code, seat_no: 7 } })).json();
    const seat = { session_id, seat_no: 7, unit_id: joined.task.unit_id, claim_token: joined.claim_token };
    await app.inject({ method: 'POST', url: '/api/v1/student/works', payload: { ...seat, program: joined.initial_program, params: {}, submit: true } });
    await app.inject({ method: 'POST', url: '/api/v1/student/help', payload: { ...seat, active: true } });
    db.db.exec("CREATE TRIGGER stop_return BEFORE UPDATE ON help_records BEGIN SELECT RAISE(ABORT, 'test'); END;");
    try {
      const result = await app.inject({
        method: 'POST', url: `/api/v1/sessions/${session_id}/works/7/return`, headers,
        payload: { unit_id: seat.unit_id, revision_note: '修改路线' },
      });
      expect(result.statusCode).toBe(500);
      expect(db.getSeatWork(session_id, 7, seat.unit_id)).toMatchObject({ status: 'submitted', revision_note: null });
      expect(db.db.prepare('SELECT status FROM help_records WHERE session_id = ? AND seat_no = 7').get(session_id)?.status).toBe('open');
    } finally {
      db.db.exec('DROP TRIGGER stop_return');
    }
  });
});
