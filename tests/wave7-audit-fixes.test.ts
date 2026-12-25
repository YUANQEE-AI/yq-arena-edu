import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ALL_UNITS,
  canSwitchUnitToScene,
  getSceneDefinition,
  getUnitBundle,
} from '@yq-edu/curriculum';
import {
  LicensePayloadSchema,
  MAX_STUDENT_SEATS,
  programToPython,
  type Program,
} from '@yq-edu/shared';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { detectObstacleAhead } from '../packages/sim-engine/src/collision.js';
import { createArenaServer, type ServerBundle } from '../apps/server/src/app.js';
import { signCanonical, signLicensePayload } from '../apps/server/src/crypto.js';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeEd25519KeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

describe('Wave 7 Audit Fixes — Shared, Curriculum, Sim-Engine & Node Server', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterAll(async () => {
    for (const fn of cleanups.reverse()) {
      try {
        await fn();
      } catch {
        // ignore cleanup errors
      }
    }
  });

  it('P0-1: LicensePayloadSchema accepts legacy maker_room -> maker_classroom and unifies seat ceiling to 200', () => {
    expect(MAX_STUDENT_SEATS).toBe(200);
    const parsed = LicensePayloadSchema.parse({
      license_id: 'YQEDU-2026-W701',
      school_name: '测试小学',
      venue_name: '科创教室 1',
      server_serial: 'YQSRV-W700-0001',
      tier: 'maker_room',
      tier_label: '科创教室',
      modes: ['guided'],
      student_seats: 200,
      teacher_accounts: 50,
      packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
      service_start_date: '2026-12-01',
      service_end_date: '2027-12-01',
      locale: 'zh-Hant',
      issued_at: '2026-12-25T00:00:00Z',
    });
    expect(parsed.tier).toBe('maker_classroom');
    expect(parsed.student_seats).toBe(200);
    expect(parsed.teacher_accounts).toBe(50);
    expect(parsed.locale).toBe('zh-TW');
  });

  it('P1-10: SCN-CAMPUS-CUSTOM-01 runs all compatible curriculum units with ZERO collisions', () => {
    const customScene = getSceneDefinition('SCN-CAMPUS-CUSTOM-01');
    expect(customScene.colliders[0].position[2]).toBeGreaterThan(3);

    let testedCount = 0;
    for (const bundle of ALL_UNITS) {
      const origScene = getSceneDefinition(bundle.task.scene.scene_id);
      if (origScene.mode !== customScene.mode) continue;
      const reqIds = new Set<string>(['start']);
      for (const a of bundle.task.goal.anchors ?? []) reqIds.add(a);
      for (const a of bundle.task.goal.photo_at ?? []) reqIds.add(a);
      for (const a of bundle.task.goal.recognize_at ?? []) reqIds.add(a);
      for (const a of bundle.task.goal.read_meter_at ?? []) reqIds.add(a);
      const compat = canSwitchUnitToScene([...reqIds], 'SCN-CAMPUS-CUSTOM-01');
      if (!compat.compatible) continue;

      const taskCopy = structuredClone(bundle.task);
      taskCopy.scene.scene_id = 'SCN-CAMPUS-CUSTOM-01';
      const backend = new LightweightKinematicBackend();
      backend.loadScene(customScene, taskCopy.scene.anchors);
      const sim = backend.executeProgram(taskCopy, bundle.referenceProgram);
      expect(sim.outcome, `${bundle.task.unit_id} failed on SCN-CAMPUS-CUSTOM-01`).toBe('completed');
      expect(sim.hadCollision, `${bundle.task.unit_id} collided on SCN-CAMPUS-CUSTOM-01`).toBe(false);
      testedCount++;
    }
    expect(testedCount).toBeGreaterThanOrEqual(30);
  });

  it('P1-11: detectObstacleAhead probeRadius exceeds entity collision radius (0.48 > 0.46)', () => {
    const scene = getSceneDefinition('SCN-XIAOQU-01');
    const obs = scene.colliders[0];
    const bodyLen = 0.7;
    const bodyWid = 0.6;
    // Place robot facing +X (yaw = PI/2, since forward is (sin(yaw), cos(yaw))) directly left of obstacle
    // with lateral offset inside [0.42*wid, 0.46*wid] — missed by legacy 0.42 probe, caught by 0.48 probe
    const lateralOffset = obs.size[2] / 2 + bodyWid * 0.45;
    const hit = detectObstacleAhead(
      obs.position[0] - obs.size[0] / 2 - bodyLen / 2 - 0.35,
      obs.position[2] + lateralOffset,
      Math.PI / 2,
      bodyLen,
      bodyWid,
      0.8,
      [obs],
      0,
    );
    expect(hit).not.toBeNull();
  });

  it('P1-12: kinematic-backend respects inline block params when globalParams does not override them (matching Python)', () => {
    const bundle = getUnitBundle('BASE-XQ-01')!;
    const scene = getSceneDefinition(bundle.task.scene.scene_id);
    const makeSpeedProg = (spd: number): Program => ({
      ...bundle.referenceProgram,
      blocks: bundle.referenceProgram.blocks.map((b) =>
        b.type === 'goto' ? { ...b, params: { ...(b.params ?? {}), speed: spd } } : b,
      ),
    });
    const slowProg = makeSpeedProg(0.4);
    const fastProg = makeSpeedProg(0.9);

    const py = programToPython(slowProg, {});
    expect(py).toContain('0.4');

    const bSlow = new LightweightKinematicBackend();
    bSlow.loadScene(scene, bundle.task.scene.anchors);
    const simSlow = bSlow.executeProgram(bundle.task, slowProg, { paramOverrides: {} });

    const bFast = new LightweightKinematicBackend();
    bFast.loadScene(scene, bundle.task.scene.anchors);
    const simFast = bFast.executeProgram(bundle.task, fastProg, { paramOverrides: {} });

    expect(simSlow.outcome).toBe('completed');
    expect(simFast.outcome).toBe('completed');
    expect(simSlow.durationS).toBeGreaterThan(simFast.durationS);
  });

  it('P1-14 & P2-17: BASE-CC-02 has no L3 conditional text, DUCK-03/07 goals match referenceProgram, and L1/L2 expansion blocks are level-safe', () => {
    const cc02 = getUnitBundle('BASE-CC-02')!;
    const cc02Json = JSON.stringify(cc02.task.meta.lesson);
    expect(cc02Json).not.toContain('如果…就…');
    expect(cc02Json).not.toContain('如果……就……');

    const duck03 = getUnitBundle('DUCK-03')!;
    expect(duck03.task.goal.photo_at).toEqual(['p2']);
    expect(duck03.referenceProgram.blocks.some((b) => b.type === 'photo')).toBe(true);

    const duck07 = getUnitBundle('DUCK-07')!;
    expect(duck07.task.blocks.whitelist).toContain('recognize_sign');
    expect(duck07.task.goal.recognize_at).toEqual(['sign_safe']);
    expect(duck07.referenceProgram.blocks.some((b) => b.type === 'recognize_sign')).toBe(true);

    const kt03 = getUnitBundle('BASE-KT-03')!;
    expect(kt03.task.meta.summary).toContain('三个收纳盒');

    for (const bundle of ALL_UNITS) {
      if (bundle.task.levels.default === 1) {
        expect(
          bundle.task.blocks.whitelist.filter((t) => ['if_do', 'if_else', 'repeat_times', 'set_weights'].includes(t)),
          `${bundle.task.unit_id} (L1) should not expose L3/L4 blocks`,
        ).toEqual([]);
      }
    }
  });

  it('P1-5, P1-9, P2-3, P2-4, P2-7: Node server hardening (grace refund submitted-work block, 430-checkin guards, unbounded statement, atomic teacher PATCH, pre-join device_token help)', async () => {
    const dir = makeTmpDir('yq-w7-node-');
    const kp = makeEd25519KeyPair();
    const serial = 'YQSRV-W7-NODE';
    const srv: ServerBundle = await createArenaServer({
      dataDir: dir,
      productionMode: false,
      vendorPublicKeyPem: kp.publicKeyPem,
      serverSerial: serial,
    });
    const base = await srv.app.listen({ host: '127.0.0.1', port: 0 });
    cleanups.push(async () => {
      await srv.app.close();
      srv.db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const login = async (username: string, password: string, role: string) => {
      const r = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, role }),
      });
      const j = (await r.json()) as { token: string };
      return j.token;
    };
    const adminTok = await login('admin', 'admin123', 'admin');
    const teacherTok = await login('teacher', 'teacher123', 'teacher');

    // 1. P2-4: 430-checkin rejects non-metered license (403)
    const badCheckin = await fetch(`${base}/api/v1/metering/430-checkin`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teacherTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ class_id: 'cls_demo_1', student_nos: ['2026001'] }),
    });
    expect(badCheckin.status).toBe(403);

    // 2. Install EDU-Y1 metered license (with legacy maker_room alias to verify P0-1 E2E and teacher_accounts=5)
    const meteredLic = signLicensePayload(
      {
        license_id: 'LIC-W7-Y1',
        school_name: '波次7研学校',
        venue_name: '研学大厅',
        server_serial: serial,
        tier: 'maker_room',
        tier_label: '科创教室',
        license_type: 'metered',
        sku: 'EDU-Y1',
        meter_enabled: true,
        modes: ['guided'],
        student_seats: 45,
        teacher_accounts: 5,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
        service_start_date: '2026-01-01',
        service_end_date: '2028-01-01',
        country_code: 'CN',
        locale: 'zh-CN',
        issued_at: new Date().toISOString(),
      },
      kp.privateKeyPem,
    );
    const importLicRes = await fetch(`${base}/api/v1/admin/license/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(meteredLic),
    });
    expect(importLicRes.status).toBe(200);

    // 3. P2-7: PATCH /api/v1/admin/teachers validates reset_password BEFORE mutating active (atomic!)
    const createdTeacher = await fetch(`${base}/api/v1/admin/teachers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'w7_t1', display_name: '波次7教师', password: 'password123' }),
    });
    expect(createdTeacher.status).toBe(200);
    const { uid } = (await createdTeacher.json()) as { uid: string };
    const badPatch = await fetch(`${base}/api/v1/admin/teachers/${uid}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false, reset_password: '123' }),
    });
    expect(badPatch.status).toBe(400);
    const teacherRow = srv.db.db.prepare('SELECT active FROM users WHERE uid = ?').get(uid) as { active: number };
    expect(teacherRow.active).toBe(1);

    // Recharge via signed vendor voucher
    const vPayload = {
      voucher_id: 'YQVCH-W7-01',
      server_serial: serial,
      points: 250,
      tier_label: 'W7点卡',
      issued_at: new Date().toISOString(),
    };
    const vRes = await fetch(`${base}/api/v1/admin/vouchers/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format: 'yq-voucher-v1',
        payload: vPayload,
        signature: signCanonical(vPayload, kp.privateKeyPem),
      }),
    });
    expect(vRes.status).toBe(200);

    // 4. P1-5: Study-tour seat that already submitted work MUST NOT receive 10-min grace refund
    const batchRes = await fetch(`${base}/api/v1/classes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teacherTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'W7研学班', is_batch: true, billing_mode: 'study_tour' }),
    });
    const { class_id: batchId } = (await batchRes.json()) as { class_id: string };
    const planRes = await fetch(`${base}/api/v1/lesson-plans`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teacherTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        class_id: batchId,
        title: 'W7研学课',
        units: [{ unit_id: 'BASE-XQ-01', level: 1, allowed_blocks: [], open_params: [] }],
      }),
    });
    const { plan_id: planId } = (await planRes.json()) as { plan_id: string };
    const startRes = await fetch(`${base}/api/v1/sessions/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teacherTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ class_id: batchId, plan_id: planId, billing_mode: 'study_tour' }),
    });
    expect(startRes.status).toBe(200);
    const { session_id: sessionId, class_code: classCode } = (await startRes.json()) as {
      session_id: string;
      class_code: string;
    };

    const joinRes = await fetch(`${base}/api/v1/student/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seat_no: 3, class_code: classCode }),
    });
    const joinText = await joinRes.text();
    expect(joinRes.status, joinText).toBe(200);
    const { claim_token: claimTok } = JSON.parse(joinText) as { claim_token: string };

    const submitRes = await fetch(`${base}/api/v1/student/works`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-YQ-Claim-Token': claimTok },
      body: JSON.stringify({
        session_id: sessionId,
        seat_no: 3,
        unit_id: 'BASE-XQ-01',
        program: { unit_id: 'BASE-XQ-01', level: 1, blocks: [] },
        params: {},
        submit: true,
      }),
    });
    expect(submitRes.status).toBe(200);

    const leaveRes = await fetch(`${base}/api/v1/student/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-YQ-Claim-Token': claimTok },
      body: JSON.stringify({ session_id: sessionId, seat_no: 3 }),
    });
    const leaveJson = (await leaveRes.json()) as { grace_refunded: boolean };
    expect(leaveJson.grace_refunded).toBe(false);

    // 5. P1-9: Pre-join conflict_alert help succeeds with registered browser device_token
    await fetch(`${base}/api/v1/admin/lab-claim-mode`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    const claimSeatRes = await fetch(`${base}/api/v1/seats/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seat_no: 8 }),
    });
    const { device_token: devTok } = (await claimSeatRes.json()) as { device_token: string };
    const helpRes = await fetch(`${base}/api/v1/student/help`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        seat_no: 8,
        active: true,
        conflict_alert: true,
        device_token: devTok,
      }),
    });
    expect(helpRes.status).toBe(200);

    // 6. P2-3 & P2-11: Pseudonymized student_key in meter_ledger + unbounded metering-statement export (>200 entries)
    const batchStudents = Array.from({ length: 205 }, (_, i) => `20269${String(i + 1).padStart(3, '0')}`);
    for (let k = 1; k <= 4; k++) {
      srv.db.recordAfterSchoolLessons(batchId, `club_bulk_${k}`, batchStudents);
    }
    // Check 4 lessons for same student triggers 1 deduction with pseudonymized key (never raw student_no!)
    for (let k = 1; k <= 4; k++) {
      srv.db.recordAfterSchoolLessons(batchId, `club_ded_${k}`, ['20268888']);
    }
    const ledgerRows = srv.db.getAllMeterLedgerEntries();
    expect(ledgerRows.length).toBeGreaterThan(205);
    expect(ledgerRows.some((r) => String(r.student_key ?? '').startsWith('stu_'))).toBe(true);
    expect(ledgerRows.some((r) => String(r.student_key ?? '') === '20268888')).toBe(false);
    expect(ledgerRows.some((r) => String(r.detail ?? '').includes('20268888'))).toBe(false);

    // P2-4: Archived class rejected on 430-checkin
    await fetch(`${base}/api/v1/classes/${batchId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${teacherTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });
    const archivedCheckin = await fetch(`${base}/api/v1/metering/430-checkin`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teacherTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ class_id: batchId, student_nos: ['2026001'] }),
    });
    expect(archivedCheckin.status).toBe(400);
  });
});
