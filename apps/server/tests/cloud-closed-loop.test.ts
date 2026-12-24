import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createArenaServer, type ServerBundle } from '../src/app.js';
import { signCanonical, signLicensePayload } from '../src/crypto.js';

function makeHqKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

describe('Commercial Cloud Closed-Loop (HQ ⇄ School Host ⇄ Student)', () => {
  const TEST_SERIAL = 'YQSRV-LOOP-0042';
  const DEVICE_SECRET = 'sec_loop_test_99887766';
  const hqKeys = makeHqKeyPair();
  let mockHqServer: http.Server;
  let mockHqUrl = '';
  let hqOnline = true;
  let hqLocked = false;
  let hqLockReason: string | null = null;
  let hqAnnouncement: string | null = null;
  let hqPendingCommands: Array<{ command_id: string; command_type: string; payload: Record<string, unknown> }> = [];
  let hqSignedTeacherRoster: Record<string, unknown> | null = null;
  let heartbeatCount = 0;
  const hqAcked: Array<{ command_id: string; status: string; message: string; hmacVerified: boolean }> = [];
  const seenNonces = new Set<string>();
  let lastHeartbeatHmacOk = false;

  let tmpDir: string;
  let srv: ServerBundle;
  let adminToken = '';
  let teacherToken = '';

  const verifyHmac = (
    method: string,
    apiPath: string,
    headers: http.IncomingHttpHeaders,
    serial: string,
    rawBody: string,
  ): boolean => {
    const ts = String(headers['x-yq-timestamp'] ?? '');
    const nonce = String(headers['x-yq-nonce'] ?? '');
    const sig = String(headers['x-yq-signature'] ?? '');
    const bodySha = String(headers['x-yq-body-sha256'] ?? '').toLowerCase();
    if (!ts || !nonce || !sig || !bodySha) return false;
    const expectedBodySha = crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
    if (bodySha !== expectedBodySha) return false;
    if (seenNonces.has(nonce)) return false;
    const canonical = `${method.toUpperCase()}\n${apiPath}\n${ts}\n${nonce}\n${serial.toUpperCase()}\n${bodySha}`;
    const expected = crypto.createHmac('sha256', DEVICE_SECRET).update(canonical, 'utf8').digest('hex');
    if (sig !== expected) return false;
    seenNonces.add(nonce);
    return true;
  };

  beforeAll(async () => {
    mockHqServer = http.createServer((req, res) => {
      if (!hqOnline) {
        req.socket.destroy();
        return;
      }
      let rawBody = '';
      req.on('data', (c) => (rawBody += c));
      req.on('end', () => {
        const url = req.url ?? '';
        const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
        res.setHeader('Content-Type', 'application/json');

        if (url === '/master/api/v1/online/heartbeat' && req.method === 'POST') {
          const serial = String(body.server_serial ?? '');
          const hmacOk = verifyHmac('POST', '/api/v1/online/heartbeat', req.headers, serial, rawBody);
          if (!hmacOk) {
            res.statusCode = 401;
            res.end(JSON.stringify({ ok: false, registered: true, message: 'HMAC 设备认证失败' }));
            return;
          }
          lastHeartbeatHmacOk = true;
          heartbeatCount += 1;
          const cmds = hqPendingCommands;
          hqPendingCommands = [];
          res.end(
            JSON.stringify({
              ok: true,
              registered: true,
              device_auth_verified: true,
              synced_at: new Date().toISOString(),
              hq_public_key_pem: hqKeys.publicKeyPem,
              org_status: hqLocked ? 'suspended' : 'active',
              org_suspended: hqLocked,
              cloud_policy: {
                locked: hqLocked,
                lock_reason: hqLockReason,
                announcement: hqAnnouncement,
                synced_at: new Date().toISOString(),
              },
              pending_commands: cmds,
              signed_teacher_roster: hqSignedTeacherRoster,
              license_eval: { effective_status: 'active' },
            }),
          );
          return;
        }

        const ackMatch = /^\/master\/api\/v1\/online\/commands\/([^/]+)\/ack$/.exec(url);
        if (ackMatch && req.method === 'POST') {
          const cmdId = decodeURIComponent(ackMatch[1]);
          const serial = String(body.server_serial ?? '');
          const hmacOk = verifyHmac('POST', `/api/v1/online/commands/${cmdId}/ack`, req.headers, serial, rawBody);
          hqAcked.push({
            command_id: cmdId,
            status: String(body.status ?? ''),
            message: String(body.message ?? ''),
            hmacVerified: hmacOk,
          });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false }));
      });
    });

    await new Promise<void>((resolve) => mockHqServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockHqServer.address() as { port: number };
    mockHqUrl = `http://127.0.0.1:${addr.port}/master/api/v1`;

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yq-closed-loop-'));
    srv = await createArenaServer({ dataDir: tmpDir, serverSerial: TEST_SERIAL });

    const aLogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    adminToken = aLogin.json().token;

    const tLogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'teacher', password: 'teacher123' },
    });
    teacherToken = tLogin.json().token;
  });

  afterAll(async () => {
    await srv.app.close().catch(() => {});
    try {
      srv.db.db.close();
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => mockHqServer.close(() => resolve()));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore transient Windows handle release
    }
  });

  it('1. persists encrypted HMAC secret, rejects plaintext leaks, and verifies signed HQ heartbeat', async () => {
    const putRes = await srv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        hq_api_url: mockHqUrl,
        hq_sync_enabled: true,
        hq_device_secret: DEVICE_SECRET,
        sync_now: true,
      },
    });
    expect(putRes.statusCode).toBe(200);
    const body = putRes.json();
    expect(body.hq_sync_enabled).toBe(true);
    expect(body.has_device_secret).toBe(true);
    expect(body.has_hq_public_key).toBe(true);
    expect(JSON.stringify(body)).not.toContain(DEVICE_SECRET);
    expect(body.sync_result.hq_connected).toBe(true);
    expect(body.sync_result.registered).toBe(true);
    expect(lastHeartbeatHmacOk).toBe(true);

    // Ensure SQLite row never stores plaintext secret
    const row = srv.db.db
      .prepare('SELECT hq_device_secret_enc FROM server_config WHERE id = 1')
      .get() as { hq_device_secret_enc: string };
    expect(row.hq_device_secret_enc).toBeTruthy();
    expect(row.hq_device_secret_enc).not.toContain(DEVICE_SECRET);
  });

  it('2. auto-verifies & activates PUSH_LICENSE signed by HQ and rejects tampered/wrong-serial license', async () => {
    const validLic = signLicensePayload(
      {
        license_id: 'LIC-HQ-PUSH-060',
        school_name: '云控实测高级中学',
        venue_name: '具身智能虚拟实验室',
        server_serial: TEST_SERIAL,
        tier: 'maker_classroom',
        tier_label: '科创教室 60 席版',
        modes: ['guided'],
        student_seats: 60,
        teacher_accounts: 8,
        packs: [
          { pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' },
          { pack_id: 'PACK-SCN-PARK-1.0', version: '1.0.0', name: '公园巡检场景课程包' },
        ],
        service_start_date: '2026-01-01',
        service_end_date: '2028-12-31',
        issued_at: '2026-12-21',
        license_type: 'perpetual',
        sku: 'EDU-H1',
      },
      hqKeys.privateKeyPem,
    );

    const wrongSerialLic = signLicensePayload(
      {
        license_id: 'LIC-WRONG-SERIAL',
        school_name: '错误学校',
        venue_name: '错误教室',
        server_serial: 'YQSRV-OTHER-9999',
        tier: 'maker_classroom',
        tier_label: '错误授权',
        modes: ['guided'],
        student_seats: 90,
        teacher_accounts: 10,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' }],
        service_start_date: '2026-01-01',
        service_end_date: '2028-12-31',
        issued_at: '2026-12-21',
      },
      hqKeys.privateKeyPem,
    );

    hqPendingCommands = [
      {
        command_id: 'CMD-LIC-OK',
        command_type: 'PUSH_LICENSE',
        payload: { license_id: 'LIC-HQ-PUSH-060', student_seats: 60, signed_license_json: JSON.stringify(validLic) },
      },
      {
        command_id: 'CMD-LIC-BAD',
        command_type: 'PUSH_LICENSE',
        payload: { license_id: 'LIC-WRONG-SERIAL', signed_license_json: JSON.stringify(wrongSerialLic) },
      },
    ];

    const syncRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/license/sync-online',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().license_updated).toBe(true);
    expect(srv.db.getSeatCapacity()).toBe(60);
    expect(srv.db.getCurrentLicense()?.payload.license_id).toBe('LIC-HQ-PUSH-060');
    expect(srv.db.getConfig().school_name).toBe('云控实测高级中学');

    const okAck = hqAcked.find((a) => a.command_id === 'CMD-LIC-OK');
    const badAck = hqAcked.find((a) => a.command_id === 'CMD-LIC-BAD');
    expect(okAck?.status).toBe('acked');
    expect(okAck?.hmacVerified).toBe(true);
    expect(badAck?.status).toBe('failed');
    expect(badAck?.hmacVerified).toBe(true);
  });

  it('3. verifies offline license file signed by pinned HQ key via /api/v1/admin/license/import', async () => {
    const offlineLic = signLicensePayload(
      {
        license_id: 'LIC-HQ-OFFLINE-075',
        school_name: '云控离线兜底中学',
        venue_name: '一号机房',
        server_serial: TEST_SERIAL,
        tier: 'maker_classroom',
        tier_label: '离线导入 75 席',
        modes: ['guided'],
        student_seats: 75,
        teacher_accounts: 6,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' }],
        service_start_date: '2026-01-01',
        service_end_date: '2028-12-31',
        issued_at: '2026-12-21',
      },
      hqKeys.privateKeyPem,
    );

    const impRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: offlineLic,
    });
    expect(impRes.statusCode).toBe(200);
    expect(srv.db.getSeatCapacity()).toBe(75);
    expect(srv.db.getCurrentLicense()?.payload.license_id).toBe('LIC-HQ-OFFLINE-075');
  });

  it('4. enforces SET_LOCKDOWN immediately (pause active class, block start & student join), persists across restart, then releases with announcement', async () => {
    hqPendingCommands = [
      {
        command_id: 'CMD-LOCK-1',
        command_type: 'SET_LOCKDOWN',
        payload: { reason: '合同服务期核验中，暂缓开课' },
      },
    ];
    hqLocked = true;
    hqLockReason = '合同服务期核验中，暂缓开课';

    const lockSync = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/license/sync-online',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(lockSync.statusCode).toBe(200);
    expect(lockSync.json().cloud_policy.locked).toBe(true);

    // Active demo session must be paused immediately
    const activeSes = srv.db.db
      .prepare("SELECT paused FROM sessions WHERE status = 'active' LIMIT 1")
      .get() as { paused: number } | undefined;
    if (activeSes) {
      expect(activeSes.paused).toBe(1);
    }

    // Starting a new class or student joining must both be rejected with E410
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_1' },
    });
    expect(startRes.statusCode).toBe(403);
    expect(startRes.json().code).toBe('E410');

    const joinRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 1, class_code: '2027' },
    });
    expect(joinRes.statusCode).toBe(403);
    expect(joinRes.json().code).toBe('E410');

    // Restart server while HQ is OFFLINE — lockdown state must persist!
    hqOnline = false;
    await srv.app.close();
    try {
      srv.db.db.close();
    } catch {
      // ignore
    }
    srv = await createArenaServer({ dataDir: tmpDir, serverSerial: TEST_SERIAL });
    const discAfterRestart = await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' });
    expect(discAfterRestart.json().cloud_policy.locked).toBe(true);
    expect(discAfterRestart.json().cloud_policy.lock_reason).toContain('合同服务期核验');

    // Re-login after restart (keep seat capacity 75 intact)
    expect(srv.db.getSeatCapacity()).toBe(75);
    const aLogin2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    adminToken = aLogin2.json().token;

    // Graceful offline fallback keeps cached license active
    const offlineSync = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/license/sync-online',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(offlineSync.json().hq_connected).toBe(false);
    expect(srv.db.getSeatCapacity()).toBe(75);

    // Bring HQ back online and release lockdown + push announcement
    hqOnline = true;
    hqLocked = false;
    hqLockReason = null;
    hqAnnouncement = '本周五 18:00 系统维护升级';
    hqPendingCommands = [
      { command_id: 'CMD-UNLOCK-1', command_type: 'RELEASE_LOCKDOWN', payload: {} },
      { command_id: 'CMD-ANN-1', command_type: 'PUSH_ANNOUNCEMENT', payload: { message: '本周五 18:00 系统维护升级' } },
    ];
    const relSync = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/license/sync-online',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(relSync.json().cloud_policy.locked).toBe(false);
    expect(relSync.json().cloud_policy.announcement).toBe('本周五 18:00 系统维护升级');

    // Disable sync (pure offline mode)
    const offRes = await srv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { hq_sync_enabled: false, sync_now: false },
    });
    expect(offRes.statusCode).toBe(200);
    expect(offRes.json().hq_sync_enabled).toBe(false);
    const pureOffSync = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/license/sync-online',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(pureOffSync.json().hq_connected).toBe(false);
    expect(pureOffSync.json().message).toContain('纯离线模式');
  });

  it('5. triggers on-demand HQ sync on teacher login miss (new teacher, immediate password reset, cooldown, admin skip, offline fallback)', async () => {
    const makePbkdf2Hash = (password: string, saltStr: string) => {
      const salt = Buffer.from(saltStr, 'utf8');
      const dk = crypto.pbkdf2Sync(password, salt, 120_000, 32, 'sha256');
      return `pbkdf2$120000$${salt.toString('base64')}$${dk.toString('base64')}`;
    };
    const signRoster = (passwordHash: string) => {
      const payload = {
        org_id: 'org_loop_test',
        server_serial: TEST_SERIAL,
        synced_at: new Date().toISOString(),
        teachers: [
          {
            uid: 't_instant_1',
            username: 'instant_teacher',
            display_name: '即时同步教师',
            password_hash: passwordHash,
            active: true,
          },
        ],
      };
      return {
        format: 'yq-teacher-roster-v1',
        payload,
        signature: signCanonical(payload, hqKeys.privateKeyPem),
      };
    };

    // Re-enable HQ sync without triggering an immediate manual sync
    const reEnable = await srv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { hq_sync_enabled: true, sync_now: false },
    });
    expect(reEnable.statusCode).toBe(200);
    hqOnline = true;

    const hbBefore = heartbeatCount;

    // 1. Admin wrong password must never trigger HQ sync
    const adminWrong = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'wrong', role: 'admin' },
    });
    expect(adminWrong.statusCode).toBe(401);
    expect(heartbeatCount).toBe(hbBefore);

    // 2. Brand-new HQ teacher logs in on first try without waiting for heartbeat interval
    hqSignedTeacherRoster = signRoster(makePbkdf2Hash('pass_v1', 'salt_node_v1_1234'));
    const loginV1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'instant_teacher', password: 'pass_v1', role: 'teacher' },
    });
    expect(loginV1.statusCode).toBe(200);
    expect(heartbeatCount).toBe(hbBefore + 1);

    // 3. Immediate password rotation on HQ succeeds on first login attempt with zero login_failed audits
    hqSignedTeacherRoster = signRoster(makePbkdf2Hash('pass_v2', 'salt_node_v2_5678'));
    const loginV2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'instant_teacher', password: 'pass_v2', role: 'teacher' },
    });
    expect(loginV2.statusCode).toBe(200);
    expect(heartbeatCount).toBe(hbBefore + 2);
    const failRow = srv.db.db
      .prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE actor = 'instant_teacher' AND action = 'login_failed'")
      .get() as { cnt: number };
    expect(failRow.cnt).toBe(0);

    // 4. Two rapid wrong passwords trigger HQ sync only once (3s cooldown)
    const wrong1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'instant_teacher', password: 'wrong_1', role: 'teacher' },
    });
    expect(wrong1.statusCode).toBe(401);
    expect(heartbeatCount).toBe(hbBefore + 3);

    const wrong2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'instant_teacher', password: 'wrong_2', role: 'teacher' },
    });
    expect(wrong2.statusCode).toBe(401);
    expect(heartbeatCount).toBe(hbBefore + 3);

    // 5. Offline fallback: cached valid teacher still logs in immediately; wrong password fails cleanly
    hqOnline = false;
    const cachedOk = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'instant_teacher', password: 'pass_v2', role: 'teacher' },
    });
    expect(cachedOk.statusCode).toBe(200);

    const offlineWrong = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'instant_teacher', password: 'wrong_offline', role: 'teacher' },
    });
    expect(offlineWrong.statusCode).toBe(401);
  });
});
