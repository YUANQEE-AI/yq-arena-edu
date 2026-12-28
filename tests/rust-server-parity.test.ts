import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson } from '@yq-edu/shared';
import { classroomContract } from './classroom-contract';

const ROOT = path.resolve(__dirname, '..');
const RUST_BIN_NAME = process.platform === 'win32' ? 'yq-server.exe' : 'yq-server';
// Only debug builds support the disposable demo school. Release builds force production mode.
const RUST_BIN = path.join(ROOT, 'apps/desktop-tauri/target/debug', RUST_BIN_NAME);

const hasRustBin = fs.existsSync(RUST_BIN);

async function waitForListening(proc: ChildProcess, timeoutMs = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`yq-server timed out. Output:\n${buf}`)), timeoutMs);
    proc.stdout?.on('data', (chunk) => {
      buf += String(chunk);
      const m = /YQ_SERVER_LISTENING=(http:\/\/[^\s]+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.stderr?.on('data', (chunk) => {
      buf += String(chunk);
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`yq-server exited early (${code}):\n${buf}`));
    });
  });
}

function signEd25519(payload: unknown, privateKeyPem: string): string {
  const bytes = Buffer.from(canonicalJson(payload), 'utf8');
  return crypto.sign(null, bytes, privateKeyPem).toString('base64');
}

describe.skipIf(!hasRustBin)('Pure Rust yq-server cross-runtime parity E2E', () => {
  let tmpDir: string;
  let demoProc: ChildProcess;
  let demoBase: string;
  let teacherToken = '';
  let adminToken = '';
  let sessionId = '';
  let classCode = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yq-rust-parity-'));
    demoProc = spawn(RUST_BIN, [], {
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: '0',
        YQ_MODE: 'demo',
        YQ_DISABLE_UDP: '1',
        YQ_DISABLE_CLOUD_TIMER: '1',
        YQ_DATA_DIR: path.join(tmpDir, 'demo'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    demoBase = await waitForListening(demoProc);
  }, 20000);

  afterAll(async () => {
    if (demoProc && !demoProc.killed) {
      demoProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 250));
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore Windows temp cleanup timing
    }
  });

  it('serves discovery payload with X-App-Version header and CORS reflection', async () => {
    const res = await fetch(`${demoBase}/api/v1/discovery`, {
      headers: { Origin: 'http://tauri.localhost' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-app-version')).toBe('2.0.0');
    expect(res.headers.get('access-control-allow-origin')).toBe('http://tauri.localhost');
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.ok).toBe(true);
    expect(data.service).toBe('yq-arena-os-edu');
    expect(data.runtime_mode).toBe('demo');
    expect(data.setup_completed).toBe(true);
    expect(data.seat_capacity).toBe(45);
    const evilRes = await fetch(`${demoBase}/api/v1/discovery`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evilRes.status).toBe(200);
    expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();
    const evilData = (await evilRes.json()) as { active_session?: { class_code?: string } | null };
    if (evilData.active_session) {
      expect(evilData.active_session.class_code).toBeUndefined();
    }
  });

  it('authenticates teacher and admin using Node-compatible scrypt hashes', async () => {
    const tRes = await fetch(`${demoBase}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'teacher', password: 'teacher123', role: 'teacher' }),
    });
    expect(tRes.status).toBe(200);
    const tData = (await tRes.json()) as { ok: boolean; token: string };
    expect(tData.ok).toBe(true);
    teacherToken = tData.token;

    const aRes = await fetch(`${demoBase}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123', role: 'admin' }),
    });
    expect(aRes.status).toBe(200);
    const aData = (await aRes.json()) as { ok: boolean; token: string };
    expect(aData.ok).toBe(true);
    adminToken = aData.token;

    const badRes = await fetch(`${demoBase}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'teacher', password: 'wrong', role: 'teacher' }),
    });
    expect(badRes.status).toBe(401);
  });

  classroomContract(() => demoBase);

  it('runs full classroom lifecycle: session start, student join/run/work/quiz/help, WS push, teacher control, exports', async () => {
    const startRes = await fetch(`${demoBase}/api/v1/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
      body: JSON.stringify({ class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' }),
    });
    expect(startRes.status).toBe(200);
    const startData = (await startRes.json()) as { ok: boolean; session_id: string; class_code: string };
    expect(startData.ok).toBe(true);
    sessionId = startData.session_id;
    classCode = startData.class_code;

    const wsUrl = demoBase.replace('http://', 'ws://') + `/ws?role=teacher&token=${encodeURIComponent(teacherToken)}`;
    const ws = new WebSocket(wsUrl);
    const wsMessages: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS open timeout')), 4000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      ws.addEventListener('error', (e) => { clearTimeout(timer); reject(e); });
      ws.addEventListener('message', (ev) => {
        wsMessages.push(JSON.parse(String(ev.data)));
      });
    });

    const joinRes = await fetch(`${demoBase}/api/v1/student/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seat_no: 7, class_code: classCode, force_reclaim: true }),
    });
    expect(joinRes.status).toBe(200);
    const joinData = (await joinRes.json()) as { ok: boolean; claim_token: string; task: { unit_id: string } };
    expect(joinData.ok).toBe(true);

    const badRunRes = await fetch(`${demoBase}/api/v1/student/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        seat_no: 7,
        unit_id: joinData.task.unit_id,
        program: [],
        params: { speed: 0.5 },
        seed: 1003,
        duration_s: 32.5,
        outcome: 'completed',
        error_code: 'E200',
        auto_score: 96,
        collision_pos: null,
      }),
    });
    expect(badRunRes.status).toBe(403);

    const runRes = await fetch(`${demoBase}/api/v1/student/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        seat_no: 7,
        claim_token: joinData.claim_token,
        unit_id: joinData.task.unit_id,
        program: [],
        params: { speed: 0.5 },
        seed: 1003,
        duration_s: 32.5,
        outcome: 'completed',
        error_code: 'E200',
        auto_score: 96,
        collision_pos: null,
      }),
    });
    expect(runRes.status).toBe(200);

    const badWorkRes = await fetch(`${demoBase}/api/v1/student/works`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        seat_no: 7,
        claim_token: 'wrong-claim-token',
        unit_id: joinData.task.unit_id,
        program: [{ block: 'start_task' }],
        params: { speed: 0.5 },
        submit: true,
      }),
    });
    expect(badWorkRes.status).toBe(403);

    const workRes = await fetch(`${demoBase}/api/v1/student/works`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        seat_no: 7,
        claim_token: joinData.claim_token,
        unit_id: joinData.task.unit_id,
        program: [{ block: 'start_task' }],
        params: { speed: 0.5 },
        submit: true,
      }),
    });
    expect(workRes.status).toBe(200);

    // Unauthenticated resource unit omits teacher-only fields; authenticated teacher gets them
    const anonUnit = (await fetch(`${demoBase}/api/v1/resources/units/BASE-XQ-01`).then((r) => r.json())) as Record<string, unknown>;
    expect(anonUnit.ok).toBe(true);
    expect(anonUnit.reference_program).toBeUndefined();
    expect(anonUnit.teacher_guide_md).toBeUndefined();
    expect(anonUnit.slide_outline).toBeUndefined();

    const staffUnit = (await fetch(`${demoBase}/api/v1/resources/units/BASE-XQ-01`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    }).then((r) => r.json())) as Record<string, unknown>;
    expect(staffUnit.ok).toBe(true);
    expect(staffUnit.reference_program).toBeDefined();

    // Command injection rejected on lab-policy-kit
    const badKitRes = await fetch(
      `${demoBase}/api/v1/admin/lab-policy-kit?server_url=${encodeURIComponent('http://127.0.0.1:8780" & calc.exe')}`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    expect(badKitRes.status).toBe(400);

    const planList = await fetch(`${demoBase}/api/v1/lesson-plans?class_id=cls_3_2`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    }).then((response) => response.json()) as {
      plans: Array<{ plan_id: string; class_id: string; title: string; units: Array<{ unit_id: string }> }>;
    };
    const plan = planList.plans.find((item) => item.plan_id === 'plan_xq_lesson2')!;
    const editResponse = await fetch(`${demoBase}/api/v1/lesson-plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
      body: JSON.stringify({ ...plan, units: [...plan.units].reverse() }),
    });
    expect(editResponse.status).toBe(200);
    const replay = await fetch(`${demoBase}/api/v1/sessions/${sessionId}/replay?seat_no=7`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    }).then((response) => response.json());
    expect(replay.work).toMatchObject({ unit_id: joinData.task.unit_id, status: 'submitted' });

    await fetch(`${demoBase}/api/v1/sessions/${sessionId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
      body: JSON.stringify({ action: 'pause' }),
    });

    await new Promise((r) => setTimeout(r, 250));
    expect(wsMessages.some((m) => m.event === 'dashboard_refresh')).toBe(true);
    ws.close();

    // Exports
    const xlsxRes = await fetch(`${demoBase}/api/v1/exports/grades?class_id=cls_3_2&format=xlsx`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    expect(xlsxRes.status).toBe(200);
    const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(xlsxBytes[0]).toBe(0x50); // PK zip header
    expect(xlsxBytes[1]).toBe(0x4b);

    const tplRes = await fetch(`${demoBase}/api/v1/classes/cls_3_2/roster/template`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    expect(tplRes.status).toBe(200);
    const tplBuf = Buffer.from(await tplRes.arrayBuffer());
    const impRes = await fetch(`${demoBase}/api/v1/classes/cls_3_2/roster/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
      body: JSON.stringify({ base64: tplBuf.toString('base64') }),
    });
    expect(impRes.status).toBe(200);
    const impData = (await impRes.json()) as { imported_count: number };
    expect(impData.imported_count).toBe(2);

    const diagRes = await fetch(`${demoBase}/api/v1/admin/diagnostics`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(diagRes.status).toBe(200);
    const diagBytes = new Uint8Array(await diagRes.arrayBuffer());
    expect(diagBytes[0]).toBe(0x50);
    expect(diagBytes[1]).toBe(0x4b);

    // AES-256-GCM YQBK backup + restore
    const bakRes = await fetch(`${demoBase}/api/v1/admin/backups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(bakRes.status).toBe(200);
    const bakData = (await bakRes.json()) as { backup: { filename: string } };
    // P0-AUTH-3: Teacher cannot export master key or download backups, while read-only ops remain allowed
    const teacherKeyRes = await fetch(`${demoBase}/api/v1/admin/master-key/export`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherKeyRes.status).toBe(403);
    const teacherBakDl = await fetch(`${demoBase}/api/v1/admin/backups/${bakData.backup.filename}/download`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherBakDl.status).toBe(403);
    const teacherSeatsRes = await fetch(`${demoBase}/api/v1/admin/seats`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherSeatsRes.status).toBe(200);

    const bakDl = await fetch(`${demoBase}/api/v1/admin/backups/${bakData.backup.filename}/download`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(bakDl.status).toBe(200);
    const bakBytes = Buffer.from(await bakDl.arrayBuffer());
    expect(bakBytes.subarray(0, 4).toString('ascii')).toBe('YQBK');
  });

  it('verifies HQ cloud control PUSH_LICENSE and SET_LOCKDOWN (403 E410) closed loop', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const acks: Array<{ status: string; message: string }> = [];
    let phase = 1;

    const hqServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url?.endsWith('/online/commands/cmd-lic-1/ack') || req.url?.endsWith('/online/commands/cmd-lock-1/ack')) {
          acks.push(JSON.parse(body));
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.url?.endsWith('/online/heartbeat')) {
          if (phase === 1) {
            const payload = {
              license_id: 'RUST-CLOUD-001',
              school_name: 'Rust 云控测试学校',
              venue_name: '实训室 A',
              server_serial: 'YQSRV-24A7-0091',
              tier: 'maker_classroom',
              tier_label: '科创教室',
              modes: ['guided'],
              student_seats: 60,
              teacher_accounts: 3,
              packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
              service_start_date: '2026-01-01',
              service_end_date: '2028-12-31',
              issued_at: new Date().toISOString(),
              license_type: 'perpetual',
              sku: 'EDU-H1',
              country_code: 'CN',
              locale: 'zh-CN',
            };
            const signed = {
              format: 'yq-license-v2',
              payload,
              signature: signEd25519(payload, privPem),
            };
            res.end(
              JSON.stringify({
                ok: true,
                registered: true,
                hq_public_key_pem: pubPem,
                cloud_policy: { locked: false, lock_reason: null, announcement: '欢迎测试' },
                pending_commands: [
                  {
                    command_id: 'cmd-lic-1',
                    command_type: 'PUSH_LICENSE',
                    payload: { signed_license_json: signed },
                  },
                ],
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              ok: true,
              registered: true,
              cloud_policy: { locked: false, lock_reason: null, announcement: null },
              pending_commands: [
                {
                  command_id: 'cmd-lock-1',
                  command_type: 'SET_LOCKDOWN',
                  payload: { reason: '测试远程停课' },
                },
              ],
            }),
          );
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => hqServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = hqServer.address() as { port: number };
    const hqUrl = `http://127.0.0.1:${addr.port}/api/v1`;

    try {
      const cfgRes = await fetch(`${demoBase}/api/v1/admin/cloud-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          hq_api_url: hqUrl,
          hq_sync_enabled: true,
          hq_device_secret: 'rust-secret-123456',
          sync_now: true,
        }),
      });
      expect(cfgRes.status).toBe(200);
      const cfgData = (await cfgRes.json()) as {
        sync_result: { license_updated: boolean; hq_connected: boolean };
      };
      expect(cfgData.sync_result.hq_connected).toBe(true);
      expect(cfgData.sync_result.license_updated).toBe(true);
      expect(acks[0]?.status).toBe('acked');

      const discRes = await fetch(`${demoBase}/api/v1/discovery`);
      const discData = (await discRes.json()) as { seat_capacity: number; school_name: string };
      expect(discData.seat_capacity).toBe(60);
      expect(discData.school_name).toBe('Rust 云控测试学校');

      phase = 2;
      const sync2 = await fetch(`${demoBase}/api/v1/license/sync-online`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(sync2.status).toBe(200);
      expect(acks[1]?.status).toBe('acked');

      const blockedJoin = await fetch(`${demoBase}/api/v1/student/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seat_no: 1 }),
      });
      expect(blockedJoin.status).toBe(403);
      const bjData = (await blockedJoin.json()) as { code: string };
      expect(bjData.code).toBe('E410');

      const blockedResume = await fetch(`${demoBase}/api/v1/sessions/${sessionId}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
        body: JSON.stringify({ action: 'resume' }),
      });
      expect(blockedResume.status).toBe(403);
      const brData = (await blockedResume.json()) as { code: string };
      expect(brData.code).toBe('E410');

      const blockedDispatch = await fetch(`${demoBase}/api/v1/sessions/${sessionId}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
        body: JSON.stringify({ action: 'dispatch_unit', unit_index: 0 }),
      });
      expect(blockedDispatch.status).toBe(403);
      const bdData = (await blockedDispatch.json()) as { code: string };
      expect(bdData.code).toBe('E410');
    } finally {
      hqServer.close();
    }
  });
});
