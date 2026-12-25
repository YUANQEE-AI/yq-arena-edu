import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '@yq-edu/shared';
import { createArenaServer, resolveTrustProxyConfig, type ServerBundle } from '../apps/server/src/app.js';
import {
  assertPublicResolvedHost,
  buildDeviceAuthHeaders,
  getAllowedHqHosts,
  hqHttpTransport,
  isAllowedOfficialHqHost,
  isPrivateOrLoopbackHost,
  validateHqApiUrl,
} from '../apps/server/src/cloud-control.js';
import { signCanonical, signLicensePayload } from '../apps/server/src/crypto.js';
import { getFallbackHardwareFingerprint } from '../apps/server/src/machine-id.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

function connectWs(
  url: string,
  opts?: { headers?: Record<string, string> },
): Promise<{
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  closed: Promise<{ code: number; reason: string }>;
  waitForEvent: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = opts?.headers ? new WebSocket(url, { headers: opts.headers } as unknown as string[]) : new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<{
      predicate: (msg: Record<string, unknown>) => boolean;
      resolve: (msg: Record<string, unknown>) => void;
    }> = [];
    let resolveClosed!: (v: { code: number; reason: string }) => void;
    const closed = new Promise<{ code: number; reason: string }>((r) => {
      resolveClosed = r;
    });

    ws.addEventListener('close', (ev) => {
      resolveClosed({ code: ev.code, reason: ev.reason });
    });

    ws.addEventListener('message', (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
        messages.push(parsed);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].predicate(parsed)) {
            const w = waiters.splice(i, 1)[0];
            w.resolve(parsed);
          }
        }
      } catch {
        // ignore
      }
    });

    const waitForEvent = (
      predicate: (msg: Record<string, unknown>) => boolean,
      timeoutMs = 3000,
    ): Promise<Record<string, unknown>> => {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS event')), timeoutMs);
        waiters.push({
          predicate,
          resolve: (m) => {
            clearTimeout(timer);
            res(m);
          },
        });
      });
    };

    const openTimer = setTimeout(() => reject(new Error('WS open timeout')), 4000);
    ws.addEventListener('open', () => {
      clearTimeout(openTimer);
      resolve({
        ws,
        messages,
        closed,
        waitForEvent,
        close: () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
        },
      });
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(openTimer);
      reject(err);
    });
  });
}

function expectWsRejected(url: string, headers?: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = headers ? new WebSocket(url, { headers } as unknown as string[]) : new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('Expected WS rejection but timed out'));
    }, 4000);
    ws.addEventListener('close', (ev) => {
      clearTimeout(timer);
      resolve(ev.code);
    });
  });
}

describe('Wave 4 Security Hardening, Cross-Layer Contracts & Deployment Hygiene', () => {
  let tmpDir: string;
  let srv: ServerBundle;
  let wsBaseUrl: string;
  let adminToken: string;
  let teacherToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-wave4-sec-');
    srv = await createArenaServer({ dataDir: tmpDir, freshInstall: false });
    const addr = await srv.app.listen({ host: '127.0.0.1', port: 0 });
    wsBaseUrl = addr.replace(/^http/i, 'ws');

    adminToken = (
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'admin', password: 'admin123', role: 'admin' },
      })
    ).json().token;

    teacherToken = (
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
      })
    ).json().token;
  });

  afterAll(async () => {
    await srv.app.close().catch(() => {});
    try {
      srv.db.db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('P0-3 & P1-8 & P2-2: enforces official HQ host allowlist, SSRF CIDR/IPv6/DNS/redirect blocks, X-YQ-Body-SHA256, signed cloud_policy unlock & anti-replay, and cloud-config lock guard', async () => {
    // 1. Official HQ host allowlist & YQ_ALLOWED_HQ_HOSTS extension
    const prevAllowed = process.env.YQ_ALLOWED_HQ_HOSTS;
    const prevInsecure = process.env.YQ_ALLOW_INSECURE_HQ_URL;
    delete process.env.YQ_ALLOWED_HQ_HOSTS;
    delete process.env.YQ_ALLOW_INSECURE_HQ_URL;
    try {
      expect(getAllowedHqHosts()).toEqual(['edu.arena.yuanqee.cn']);
      expect(isAllowedOfficialHqHost('https://edu.arena.yuanqee.cn/master/api/v1')).toBe(true);
      expect(isAllowedOfficialHqHost('https://attacker-hq.example.com/master/api/v1')).toBe(false);
      expect(validateHqApiUrl('https://edu.arena.yuanqee.cn/master/api/v1', true).ok).toBe(true);
      expect(validateHqApiUrl('https://attacker-hq.example.com/master/api/v1', true).ok).toBe(false);

      process.env.YQ_ALLOWED_HQ_HOSTS = 'hq.city-edu.cn, mirror.yuanqee.cn';
      expect(isAllowedOfficialHqHost('hq.city-edu.cn')).toBe(true);
      expect(validateHqApiUrl('https://hq.city-edu.cn/master/api/v1', true).ok).toBe(true);
      expect(validateHqApiUrl('https://attacker-hq.example.com/master/api/v1', true).ok).toBe(false);
    } finally {
      if (prevAllowed === undefined) delete process.env.YQ_ALLOWED_HQ_HOSTS;
      else process.env.YQ_ALLOWED_HQ_HOSTS = prevAllowed;
      if (prevInsecure === undefined) delete process.env.YQ_ALLOW_INSECURE_HQ_URL;
      else process.env.YQ_ALLOW_INSECURE_HQ_URL = prevInsecure;
    }

    // 2. P1-8 expanded IPv4/IPv6 SSRF ranges
    for (const priv of [
      '0.0.0.1',
      '100.64.0.1',
      '100.127.255.254',
      '198.18.0.1',
      '198.19.255.254',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      '::7f00:1',
      '::127.0.0.1',
      '::ffff:0:7f00:1',
      '::ffff:0:127.0.0.1',
      '64:ff9b::7f00:1',
      '64:ff9b::10.0.0.1',
      'fec0::1',
      'ff02::1',
    ]) {
      expect(isPrivateOrLoopbackHost(priv), `Expected private/blocked for ${priv}`).toBe(true);
    }
    expect(isPrivateOrLoopbackHost('203.0.113.10')).toBe(false);
    expect(isPrivateOrLoopbackHost('2001:4860:4860::8888')).toBe(false);

    // 3. P1-8 DNS resolution guard rejects DNS rebinding to private/reserved IPs
    const rebindBlocked = await assertPublicResolvedHost(
      'https://edu.arena.yuanqee.cn/master/api/v1',
      true,
      async () => [
        { address: '203.0.113.10', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ],
    );
    expect(rebindBlocked.ok).toBe(false);

    const publicOk = await assertPublicResolvedHost(
      'https://edu.arena.yuanqee.cn/master/api/v1',
      true,
      async () => [{ address: '203.0.113.10', family: 4 }],
    );
    expect(publicOk.ok).toBe(true);

    // 4. P2-2 HMAC X-YQ-Body-SHA256 6-line canonical signature
    const sampleBody = canonicalJson({ server_serial: 'YQSRV-TEST-0001', points: 5 });
    const headers = buildDeviceAuthHeaders('POST', '/api/v1/online/meter-consume', 'YQSRV-TEST-0001', 'sec_key_123', sampleBody);
    const expectedSha = crypto.createHash('sha256').update(sampleBody, 'utf8').digest('hex');
    expect(headers['X-YQ-Body-SHA256']).toBe(expectedSha);
    const expectedCanonical = `POST\n/api/v1/online/meter-consume\n${headers['X-YQ-Timestamp']}\n${headers['X-YQ-Nonce']}\nYQSRV-TEST-0001\n${expectedSha}`;
    const expectedSig = crypto.createHmac('sha256', 'sec_key_123').update(expectedCanonical, 'utf8').digest('hex');
    expect(headers['X-YQ-Signature']).toBe(expectedSig);

    // 5. Production signed cloud_policy unlock verification + anti-replay + cloud-config lock block + redirect:'error'
    const vendorKeys = makeEd25519KeyPair();
    const hqKeys = makeEd25519KeyPair();
    const prodDir = makeTmpDir('yq-wave4-prod-cloud-');
    const prodSrv = await createArenaServer({
      dataDir: prodDir,
      productionMode: true,
      vendorPublicKeyPem: vendorKeys.publicKeyPem,
      serverSerial: 'YQSRV-W4-0001',
    });

    const otpMatch = /一次性初始密码[：:]\s*([A-Z0-9-]+)/i.exec(
      fs.readFileSync(prodSrv.db.firstRunPasswordFile, 'utf8'),
    );
    const prodLic = signLicensePayload(
      {
        license_id: 'LIC-W4-PROD',
        school_name: '波次四测试学校',
        venue_name: '信息室',
        server_serial: 'YQSRV-W4-0001',
        tier: 'maker_classroom',
        tier_label: '正式版',
        modes: ['guided'],
        student_seats: 45,
        teacher_accounts: 3,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
        service_start_date: '2026-01-01',
        service_end_date: '2028-12-31',
        issued_at: '2026-12-24T00:00:00Z',
      },
      vendorKeys.privateKeyPem,
    );
    const wiz = await prodSrv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/setup-wizard',
      payload: {
        initial_password: otpMatch![1],
        new_admin_password: 'StrongProdPassword#4',
        school_name: '波次四测试学校',
        venue_name: '信息室',
        license_json: prodLic,
      },
    });
    expect(wiz.statusCode).toBe(200);
    const prodAdminTok = wiz.json().token as string;

    // Reject non-official HTTPS host in productionMode
    const badHostRes = await prodSrv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${prodAdminTok}` },
      payload: { hq_api_url: 'https://evil-hq.example.com/master/api/v1', hq_sync_enabled: true },
    });
    expect(badHostRes.statusCode).toBe(400);

    // Configure official HQ host
    const okHostRes = await prodSrv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${prodAdminTok}` },
      payload: { hq_api_url: 'https://edu.arena.yuanqee.cn/master/api/v1', hq_sync_enabled: true },
    });
    expect(okHostRes.statusCode).toBe(200);

    const dnsSpy = vi
      .spyOn(dns, 'lookup')
      .mockResolvedValue([{ address: '203.0.113.20', family: 4 }] as never);

    let nextHqResponse: Record<string, unknown> = {};
    let lastFetchRedirectMode: string | undefined;
    let lastPinnedAddresses: Array<{ address: string; family: number }> | undefined;
    const fetchSpy = vi.spyOn(hqHttpTransport, 'request').mockImplementation(async (_url, init) => {
      lastFetchRedirectMode = init?.redirect;
      lastPinnedAddresses = init?.pinnedAddresses;
      const text = JSON.stringify(nextHqResponse);
      return {
        ok: true,
        status: 200,
        text,
        json: () => JSON.parse(text),
      };
    });

    try {
      const t1 = '2026-12-24T01:00:00.000Z';
      const t2 = '2026-12-24T02:00:00.000Z';
      const t3 = '2026-12-24T03:00:00.000Z';

      // Step 1: Initial heartbeat at T1 pins hq_public_key_pem from official HTTPS host & delivers signed unlocked policy
      const policyT1 = { server_serial: 'YQSRV-W4-0001', locked: false, lock_reason: null, announcement: null, synced_at: t1 };
      const policyT1Sig = signCanonical(policyT1, hqKeys.privateKeyPem);
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t1,
        hq_public_key_pem: hqKeys.publicKeyPem,
        cloud_policy: policyT1,
        cloud_policy_sig: policyT1Sig,
        pending_commands: [],
      };
      const sync1 = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(sync1.statusCode).toBe(200);
      expect(lastFetchRedirectMode).toBe('error');
      expect(lastPinnedAddresses).toEqual([{ address: '203.0.113.20', family: 4 }]);
      expect(prodSrv.db.getPinnedHqPublicKeyPem()).toBe(hqKeys.publicKeyPem.trim());

      // Step 2: Lockdown at T2
      const policyT2 = { server_serial: 'YQSRV-W4-0001', locked: true, lock_reason: '欠费停服', announcement: null, synced_at: t2 };
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t2,
        cloud_policy: policyT2,
        cloud_policy_sig: signCanonical(policyT2, hqKeys.privateKeyPem),
        pending_commands: [],
      };
      const sync2 = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(sync2.json().cloud_policy.locked).toBe(true);

      // Step 3: While cloud_locked = 1, admin CANNOT change hq_api_url or disable sync (403 E410)
      const tryChangeUrl = await prodSrv.app.inject({
        method: 'PUT',
        url: '/api/v1/admin/cloud-config',
        headers: { authorization: `Bearer ${prodAdminTok}` },
        payload: { hq_api_url: '' },
      });
      expect(tryChangeUrl.statusCode).toBe(403);
      expect(tryChangeUrl.json().code).toBe('E410');

      const tryDisableSync = await prodSrv.app.inject({
        method: 'PUT',
        url: '/api/v1/admin/cloud-config',
        headers: { authorization: `Bearer ${prodAdminTok}` },
        payload: { hq_sync_enabled: false },
      });
      expect(tryDisableSync.statusCode).toBe(403);
      expect(tryDisableSync.json().code).toBe('E410');

      // Step 4: Unsigned unlock attempt + unsigned RELEASE_LOCKDOWN MUST be refused
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t3,
        cloud_policy: { server_serial: 'YQSRV-W4-0001', locked: false, lock_reason: null, announcement: null, synced_at: t3 },
        pending_commands: [{ command_id: 'CMD-FORGED-UNLOCK', command_type: 'RELEASE_LOCKDOWN', payload: {} }],
      };
      const syncUnsigned = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(syncUnsigned.json().cloud_policy.locked).toBe(true);
      expect(syncUnsigned.json().executed_commands[0].status).toBe('failed');

      // Step 5: Replaying older validly signed T1 unlocked policy MUST be refused (T1 < T2)
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t1,
        cloud_policy: policyT1,
        cloud_policy_sig: policyT1Sig,
        pending_commands: [{ command_id: 'CMD-REPLAY-UNLOCK', command_type: 'RELEASE_LOCKDOWN', payload: {} }],
      };
      const syncReplay = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(syncReplay.json().cloud_policy.locked).toBe(true);

      // Step 6: Wrong server_serial signed policy MUST be refused
      const wrongSerialPolicy = { server_serial: 'YQSRV-OTHER-9999', locked: false, lock_reason: null, announcement: null, synced_at: t3 };
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t3,
        cloud_policy: wrongSerialPolicy,
        cloud_policy_sig: signCanonical(wrongSerialPolicy, hqKeys.privateKeyPem),
        pending_commands: [],
      };
      const syncWrongSerial = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(syncWrongSerial.json().cloud_policy.locked).toBe(true);

      // Step 7: Fresh T3 signed policy with matching server_serial + RELEASE_LOCKDOWN MUST succeed
      const policyT3 = { server_serial: 'YQSRV-W4-0001', locked: false, lock_reason: null, announcement: null, synced_at: t3 };
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t3,
        cloud_policy: policyT3,
        cloud_policy_sig: signCanonical(policyT3, hqKeys.privateKeyPem),
        pending_commands: [{ command_id: 'CMD-VALID-UNLOCK', command_type: 'RELEASE_LOCKDOWN', payload: {} }],
      };
      const syncValid = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(syncValid.json().cloud_policy.locked).toBe(false);
      expect(syncValid.json().executed_commands[0].status).toBe('acked');
    } finally {
      dnsSpy.mockRestore();
      fetchSpy.mockRestore();
      await prodSrv.app.close().catch(() => {});
      try {
        prodSrv.db.db.close();
      } catch {
        // ignore
      }
      fs.rmSync(prodDir, { recursive: true, force: true });
    }
  });

  it('P0-4 & P2-3: closes /seats/identify seat_no oracle, redacts MAC/IP, blocks MAC-only join bypass, makes /client/version read-only, and enforces server-side high-entropy device_token', async () => {
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    expect(startRes.statusCode).toBe(200);
    const { session_id: sessionId, class_code: classCode } = startRes.json();

    // 1. /seats/identify ignores unauthenticated body.seat_no (no oracle leak!)
    const oracleAttempt = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { seat_no: 7 },
    });
    expect(oracleAttempt.statusCode).toBe(200);
    expect(oracleAttempt.json().registered).toBe(false);
    expect(oracleAttempt.json().seat_no).toBeNull();
    expect(oracleAttempt.json().mac_address).toBeUndefined();
    expect(oracleAttempt.json().ip_address).toBeUndefined();
    expect(oracleAttempt.json().active_session).toBeUndefined();

    // 2. Even when matched by IP/MAC, /seats/identify omits mac_address and ip_address
    const byIp = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { ip_address: '192.168.10.107' },
    });
    expect(byIp.statusCode).toBe(200);
    expect(byIp.json().registered).toBe(true);
    expect(byIp.json().seat_no).toBe(7);
    expect(byIp.json().mac_address).toBeUndefined();
    expect(byIp.json().ip_address).toBeUndefined();

    // 3. Caller-supplied body.mac_address MUST NOT satisfy isRegisteredPcForSeat in /student/join
    const macBypass = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, mac_address: '00:1A:2B:07:01:07', force_reclaim: true },
    });
    expect(macBypass.statusCode).toBe(403);
    expect(macBypass.json().code).toBe('E103');

    // 4. Server-issued high-entropy device_token from /seats/claim DOES authorize seat without class_code
    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/lab-claim-mode',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true },
    });
    const claimRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/claim',
      payload: { seat_no: 7, device_token: 'weak_attacker_token' },
    });
    expect(claimRes.statusCode).toBe(200);
    const serverDeviceToken = claimRes.json().device_token as string;
    expect(serverDeviceToken).toMatch(/^dev_[0-9a-f]{48}$/);
    expect(serverDeviceToken).not.toBe('weak_attacker_token');
    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/lab-claim-mode',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: false },
    });

    const joinWithDevTok = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, device_token: serverDeviceToken },
    });
    expect(joinWithDevTok.statusCode).toBe(200);
    expect(joinWithDevTok.json().seat_no).toBe(7);

    // 5. GET /api/v1/client/version is strictly read-only (does not mutate seat_registry)
    const beforeVer = (
      srv.db.db.prepare('SELECT client_version FROM seat_registry WHERE seat_no = 7').get() as { client_version: string }
    ).client_version;
    const verProbe = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/client/version?seat_no=7&version=9.9.9-spoofed',
    });
    expect(verProbe.statusCode).toBe(200);
    const afterVer = (
      srv.db.db.prepare('SELECT client_version FROM seat_registry WHERE seat_no = 7').get() as { client_version: string }
    ).client_version;
    expect(afterVer).toBe(beforeVer);

    // MAC-only /seats/identify also does NOT mutate seat_registry.client_version
    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { mac_address: '00:1A:2B:07:01:07', client_version: '8.8.8-spoofed' },
    });
    const afterMacVer = (
      srv.db.db.prepare('SELECT client_version FROM seat_registry WHERE seat_no = 7').get() as { client_version: string }
    ).client_version;
    expect(afterMacVer).toBe(beforeVer);

    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });
    void classCode;
  });

  it('P0-6 & P1-5: Fail-Closed claim_token on unclaimed/ended seats, 24h post-session catch-up grace, seat bounds, live-only checks, and rate-limited conflict help', async () => {
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    const { session_id: sessionId, class_code: classCode } = startRes.json();

    // 1. Unclaimed seat #3 MUST be Fail-Closed (403) on /works, /runs, /quiz, /help, and WS (1008)
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/works',
          payload: { session_id: sessionId, seat_no: 3, unit_id: 'BASE-XQ-03', program: { blocks: [] }, params: {}, submit: true },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/runs',
          payload: {
            session_id: sessionId,
            seat_no: 3,
            unit_id: 'BASE-XQ-03',
            program: { blocks: [] },
            params: {},
            seed: 1,
            duration_s: 10,
            outcome: 'completed',
            error_code: 'E200',
            auto_score: 100,
            collision_pos: null,
          },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/quiz',
          payload: { session_id: sessionId, seat_no: 3, unit_id: 'BASE-XQ-03', answers: { '0': 0 } },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          payload: { session_id: sessionId, seat_no: 3, active: true },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      await expectWsRejected(`${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=3`),
    ).toBe(1008);

    // 2. Out-of-range seat_no (> seatCapacity or <= 0) rejected with 400 E105
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/works',
          payload: { session_id: sessionId, seat_no: 99, unit_id: 'BASE-XQ-03', program: { blocks: [] }, params: {} },
        })
      ).statusCode,
    ).toBe(400);

    // 3. Join seat 7 legitimately
    const j7 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode },
    });
    expect(j7.statusCode).toBe(200);
    const claimTok7 = j7.json().claim_token as string;
    const unitId = j7.json().task.unit_id as string;

    // 4. P1-5 Conflict help: raising with conflict_alert: true works once without claim_token, rate-limits repeats (429), and NEVER clears (active: false -> 403)
    const conflictHelp1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 7, active: true, conflict_alert: true },
    });
    expect(conflictHelp1.statusCode).toBe(200);

    const conflictHelpRepeat = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 7, active: true, conflict_alert: true },
    });
    expect(conflictHelpRepeat.statusCode).toBe(429);

    const conflictClearBlocked = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 7, active: false, conflict_alert: true },
    });
    expect(conflictClearBlocked.statusCode).toBe(403);

    // 5. End session: live-only endpoints (/help, /quiz) reject ended session (400),
    //    unauthenticated /works rejected (403), legitimate claim_token /works succeeds within 24h grace!
    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });

    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          payload: { session_id: sessionId, seat_no: 7, claim_token: claimTok7, active: true },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/quiz',
          payload: { session_id: sessionId, seat_no: 7, claim_token: claimTok7, unit_id: unitId, answers: { '0': 0 } },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/works',
          payload: { session_id: sessionId, seat_no: 7, unit_id: unitId, program: j7.json().initial_program, params: {} },
        })
      ).statusCode,
    ).toBe(403);

    const graceCatchup = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/works',
      payload: {
        session_id: sessionId,
        seat_no: 7,
        claim_token: claimTok7,
        unit_id: unitId,
        program: j7.json().initial_program,
        params: { speed: 0.6 },
        saved_at: new Date(Date.now() + 2000).toISOString(),
        submit: true,
      },
    });
    expect(graceCatchup.statusCode).toBe(200);

    // Backdate ended_at > 24h ago -> claim grace expires and rejects even with old claim_token!
    const oldEndedAt = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    srv.db.db.prepare('UPDATE sessions SET ended_at = ? WHERE session_id = ?').run(oldEndedAt, sessionId);
    const expiredGrace = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/works',
      payload: {
        session_id: sessionId,
        seat_no: 7,
        claim_token: claimTok7,
        unit_id: unitId,
        program: j7.json().initial_program,
        params: { speed: 0.7 },
        saved_at: new Date(Date.now() + 5000).toISOString(),
      },
    });
    expect(expiredGrace.statusCode).toBe(403);
  });

  it('P0-7 & P1-13: strips class_code from student WS session_started, blocks role=agent spoofing & bad Origin, enforces SV-11, and proactively closes WS on revoke/reclaim/restore', async () => {
    // 1. Disallowed WS Origin rejected with 1008; allowed LAN Origin accepted
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=student`, { Origin: 'https://evil.example.com' })).toBe(1008);
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=student`, { Origin: 'null' })).toBe(1008);
    const allowedOriginWs = await connectWs(`${wsBaseUrl}/ws?role=student`, { Origin: 'http://192.168.10.20:8780' });
    allowedOriginWs.close();

    // 2. SV-11: Admin rejected on /ws?role=showcase, /api/v1/showcase/live, /api/v1/sessions/:id/replay
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=showcase&token=${encodeURIComponent(adminToken)}`)).toBe(1008);
    expect(
      (
        await srv.app.inject({
          method: 'GET',
          url: '/api/v1/showcase/live',
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).statusCode,
    ).toBe(403);

    // 3. Student waiting-screen WS receives session_started WITHOUT class_code; Teacher WS receives WITH class_code
    const studentWaitWs = await connectWs(`${wsBaseUrl}/ws?role=student`);
    const teacherWs = await connectWs(`${wsBaseUrl}/ws?role=teacher&token=${encodeURIComponent(teacherToken)}`);
    try {
      const startRes = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/sessions/start',
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
      });
      const { session_id: sessionId, class_code: classCode } = startRes.json();

      const stuEv = await studentWaitWs.waitForEvent((m) => m.event === 'session_started');
      expect(stuEv.session_id).toBe(sessionId);
      expect(stuEv.class_code).toBeUndefined();

      const tchEv = await teacherWs.waitForEvent((m) => m.event === 'session_started');
      expect(tchEv.session_id).toBe(sessionId);
      expect(tchEv.class_code).toBe(classCode);

      // 4. role=agent out-of-range seat rejected (1008), and role=agent sending student frames (register/guard_state/running_state/focus_state) closed (1008)!
      expect(await expectWsRejected(`${wsBaseUrl}/ws?role=agent&seat_no=999`)).toBe(1008);

      for (const frame of [
        { type: 'register', session_id: sessionId, seat_no: 7, os_guard_active: true },
        { type: 'guard_state', os_guard_active: true, client_platform: 'desktop' },
        { type: 'running_state', running: true },
        { type: 'focus_state', focused: false },
      ]) {
        const agentWs = await connectWs(`${wsBaseUrl}/ws?role=agent&seat_no=7`);
        agentWs.ws.send(JSON.stringify(frame));
        const agentClosed = await agentWs.closed;
        expect(agentClosed.code, `Expected 1008 for agent frame ${frame.type}`).toBe(1008);
      }

      // Admin also blocked on /replay while teacher succeeds
      expect(
        (
          await srv.app.inject({
            method: 'GET',
            url: `/api/v1/sessions/${sessionId}/replay?seat_no=7`,
            headers: { authorization: `Bearer ${adminToken}` },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await srv.app.inject({
            method: 'GET',
            url: `/api/v1/sessions/${sessionId}/replay?seat_no=7`,
            headers: { authorization: `Bearer ${teacherToken}` },
          })
        ).statusCode,
      ).toBe(200);

      // 5. Proactive WS closing on student force_reclaim
      const j1 = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 7, class_code: classCode },
      });
      const tok1 = j1.json().claim_token as string;
      const occupantWs = await connectWs(
        `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=${encodeURIComponent(tok1)}`,
      );
      const reclaim = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 7, class_code: classCode, force_reclaim: true },
      });
      expect(reclaim.statusCode).toBe(200);
      const occupantClosed = await occupantWs.closed;
      expect(occupantClosed.code).toBe(1008);

      // 6. Proactive WS closing on teacher password change + fresh token returned (P1-3)
      const chg = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { old_password: 'teacher123', new_password: 'teacherW4New' },
      });
      expect(chg.statusCode).toBe(200);
      const freshTeacherTok = chg.json().token as string;
      expect(freshTeacherTok).toBeTruthy();
      const teacherClosed = await teacherWs.closed;
      expect(teacherClosed.code).toBe(1008);

      // Restore original password using returned fresh token
      const chgBack = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        headers: { authorization: `Bearer ${freshTeacherTok}` },
        payload: { old_password: 'teacherW4New', new_password: 'teacher123' },
      });
      expect(chgBack.statusCode).toBe(200);
      teacherToken = chgBack.json().token as string;

      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'end' },
      });
    } finally {
      studentWaitWs.close();
      teacherWs.close();
    }
  });

  it('P1-11, P1-13 & P2-4: trustProxy rightmost-untrusted XFF, subscription clock rollback E408, auto-backup retention isolation, and cloudControl.reloadFromDb() + WS close on restore', async () => {
    // 1. trustProxy config respects YQ_TRUST_PROXY & YQ_TRUSTED_PROXIES
    const prevTp = process.env.YQ_TRUST_PROXY;
    const prevProxies = process.env.YQ_TRUSTED_PROXIES;
    try {
      delete process.env.YQ_TRUST_PROXY;
      expect(resolveTrustProxyConfig()).toBe(false);
      process.env.YQ_TRUST_PROXY = '1';
      delete process.env.YQ_TRUSTED_PROXIES;
      expect(resolveTrustProxyConfig()).toEqual(['127.0.0.1', '::1']);

      const tpDir = makeTmpDir('yq-wave4-trustproxy-');
      const tpSrv = await createArenaServer({ dataDir: tpDir, freshInstall: false });
      try {
        // Spoofed leftmost XFF via trusted proxy 127.0.0.1 must resolve to rightmost untrusted hop (10.0.0.55), NOT 192.168.10.107!
        const res = await tpSrv.app.inject({
          method: 'POST',
          url: '/api/v1/seats/identify',
          remoteAddress: '127.0.0.1',
          headers: { 'x-forwarded-for': '192.168.10.107, 10.0.0.55' },
          payload: {},
        });
        expect(res.statusCode).toBe(200);
        expect(res.json().client_ip).toBe('10.0.0.55');
        expect(res.json().registered).toBe(false);
      } finally {
        await tpSrv.app.close().catch(() => {});
        tpSrv.db.db.close();
        fs.rmSync(tpDir, { recursive: true, force: true });
      }
    } finally {
      if (prevTp === undefined) delete process.env.YQ_TRUST_PROXY;
      else process.env.YQ_TRUST_PROXY = prevTp;
      if (prevProxies === undefined) delete process.env.YQ_TRUSTED_PROXIES;
      else process.env.YQ_TRUSTED_PROXIES = prevProxies;
    }

    // 2. Subscription license enforces monotonic clock rollback detection (E408) on /sessions/start
    const subDir = makeTmpDir('yq-wave4-sub-clock-');
    const subSrv = await createArenaServer({ dataDir: subDir, freshInstall: false });
    try {
      const sAdmin = (
        await subSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token;
      const sTeacher = (
        await subSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
        })
      ).json().token;

      await subSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${sAdmin}` },
        payload: { sample_filename: 'license_edu_s1_subscription_active.yqlic.json' },
      });

      // Advance monotonic high-water timestamp by +2 hours, then attempt /sessions/start at present time (clock rolled back)
      const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
      subSrv.db.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(futureIso);

      const startRollback = await subSrv.app.inject({
        method: 'POST',
        url: '/api/v1/sessions/start',
        headers: { authorization: `Bearer ${sTeacher}` },
        payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
      });
      expect(startRollback.statusCode).toBe(403);
      expect(startRollback.json().code).toBe('E408');
    } finally {
      await subSrv.app.close().catch(() => {});
      subSrv.db.db.close();
      fs.rmSync(subDir, { recursive: true, force: true });
    }

    // 3. Separate auto-backup retention from manual bursts + cloudControl.reloadFromDb() & WS close on restore
    const bakDir = makeTmpDir('yq-wave4-bak-');
    const bakSrv = await createArenaServer({ dataDir: bakDir, freshInstall: false });
    const bakAddr = await bakSrv.app.listen({ host: '127.0.0.1', port: 0 });
    const bakWsUrl = bakAddr.replace(/^http/i, 'ws');
    try {
      const bAdmin = (
        await bakSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token;

      // Create 25 manual backups: auto backup created during seed MUST survive!
      const autoBefore = bakSrv.db.db.prepare("SELECT filename FROM backups WHERE kind = 'auto'").all() as Array<{ filename: string }>;
      expect(autoBefore.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < 22; i++) {
        bakSrv.db.createEncryptedBackup('manual');
      }
      const autoAfter = bakSrv.db.db.prepare("SELECT filename FROM backups WHERE kind = 'auto'").all() as Array<{ filename: string }>;
      const manualAfter = bakSrv.db.db.prepare("SELECT filename FROM backups WHERE kind = 'manual'").all() as Array<{ filename: string }>;
      expect(autoAfter.length).toBe(autoBefore.length);
      expect(fs.existsSync(path.join(bakSrv.db.backupDir, autoBefore[0].filename))).toBe(true);
      expect(manualAfter.length).toBe(20);

      // Snapshot locked=true in backup, unlock in DB, then restore locked backup -> cloudControl.reloadFromDb() reloads locked=true AND closes live WS!
      bakSrv.db.savePersistedCloudPolicy({
        registered: true,
        locked: true,
        lock_reason: '备份时处于锁定状态',
        announcement: null,
        synced_at: new Date().toISOString(),
        last_command_ack: null,
      });
      const lockedBak = bakSrv.db.createEncryptedBackup('manual');
      bakSrv.db.savePersistedCloudPolicy({
        registered: true,
        locked: false,
        lock_reason: null,
        announcement: null,
        synced_at: new Date().toISOString(),
        last_command_ack: null,
      });

      const liveAdminWs = await connectWs(`${bakWsUrl}/ws?role=admin&token=${encodeURIComponent(bAdmin)}`);
      const restoreRes = await bakSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${bAdmin}` },
        payload: { filename: lockedBak.filename },
      });
      expect(restoreRes.statusCode).toBe(200);
      expect((await liveAdminWs.closed).code).toBe(1008);

      const discAfterRestore = (await bakSrv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
      expect(discAfterRestore.cloud_policy.locked).toBe(true);
      expect(discAfterRestore.cloud_policy.lock_reason).toBe('备份时处于锁定状态');
    } finally {
      await bakSrv.app.close().catch(() => {});
      bakSrv.db.db.close();
      fs.rmSync(bakDir, { recursive: true, force: true });
    }
  });

  it('P2-1, P2-2, P2-5 & P3: redacts quiz/predict answers for unauthenticated callers, blocks expired demo unit fetch & locked demo-kit, validates batch-ip/temp_seat/telemetry cap, Docker seed & Windows deploy scripts', async () => {
    // 1. P2-2 Quiz & predict_prompt answer redaction for unauthenticated GET /resources/units/:unitId
    const unauthUnit = (await srv.app.inject({ method: 'GET', url: '/api/v1/resources/units/BASE-XQ-03' })).json();
    expect(unauthUnit.ok).toBe(true);
    expect(unauthUnit.task.meta.lesson.predict_prompt.answer_index).toBeUndefined();
    for (const q of unauthUnit.task.meta.lesson.quiz) {
      expect(q.answer_index).toBeUndefined();
      expect(q.explanation).toBeUndefined();
    }
    const staffUnit = (
      await srv.app.inject({
        method: 'GET',
        url: '/api/v1/resources/units/BASE-XQ-03',
        headers: { authorization: `Bearer ${teacherToken}` },
      })
    ).json();
    expect(typeof staffUnit.task.meta.lesson.predict_prompt.answer_index).toBe('number');
    expect(typeof staffUnit.task.meta.lesson.quiz[0].answer_index).toBe('number');
    expect(staffUnit.task.meta.lesson.quiz[0].explanation).toBeTruthy();

    // 2. P2-1 Expired demo license blocked with 403 E405 on /resources/units/:unitId
    const expDemoDir = makeTmpDir('yq-wave4-expdemo-');
    const expDemoSrv = await createArenaServer({ dataDir: expDemoDir, freshInstall: false });
    try {
      const priv = expDemoSrv.db.getVendorPrivateKeyPem()!;
      const expiredDemoLic = signLicensePayload(
        {
          license_id: 'DEMOKIT-EXPIRED-W4',
          school_name: '过期演示盒',
          venue_name: '展厅',
          server_serial: expDemoSrv.db.getConfig().server_serial,
          tier: 'maker_classroom',
          tier_label: '演示盒已过期',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: [
            { pack_id: 'PACK-BASE-1.0', version: '2.0.0' },
            { pack_id: 'PACK-SCN-PARK-1.0', version: '2.0.0' },
          ],
          service_start_date: '2025-01-01',
          service_end_date: '2025-04-01',
          issued_at: '2025-01-01T00:00:00Z',
          license_type: 'demo',
          sku: 'DEMO-KIT',
          expire_at: '2025-04-01',
        },
        priv,
      );
      expDemoSrv.db.applyVerifiedLicense(expiredDemoLic);
      const unitBlocked = await expDemoSrv.app.inject({ method: 'GET', url: '/api/v1/resources/units/PARK-01' });
      expect(unitBlocked.statusCode).toBe(403);
      expect(unitBlocked.json().code).toBe('E405');
    } finally {
      await expDemoSrv.app.close().catch(() => {});
      expDemoSrv.db.db.close();
      fs.rmSync(expDemoDir, { recursive: true, force: true });
    }

    // 3. P2-1 E410 check on /demo-kit/* and active student endpoints (/runs, /works, /quiz, /help)
    const lockDir = makeTmpDir('yq-wave4-e410-');
    const lockSrv = await createArenaServer({ dataDir: lockDir, freshInstall: false });
    try {
      lockSrv.db.savePersistedCloudPolicy({
        registered: true,
        locked: true,
        lock_reason: '暂停测试',
        announcement: null,
        synced_at: new Date().toISOString(),
        last_command_ack: null,
      });
      await lockSrv.app.close();
      lockSrv.db.db.close();

      const lockSrv2 = await createArenaServer({ dataDir: lockDir, freshInstall: false });
      try {
        for (const reqSpec of [
          { method: 'GET' as const, url: '/api/v1/demo-kit/units' },
          { method: 'GET' as const, url: '/api/v1/demo-kit/units/BASE-XQ-03' },
          { method: 'POST' as const, url: '/api/v1/student/runs', payload: { session_id: 'ses_live_01', seat_no: 7 } },
          { method: 'POST' as const, url: '/api/v1/student/works', payload: { session_id: 'ses_live_01', seat_no: 7 } },
          { method: 'POST' as const, url: '/api/v1/student/quiz', payload: { session_id: 'ses_live_01', seat_no: 7, unit_id: 'BASE-XQ-03' } },
          { method: 'POST' as const, url: '/api/v1/student/help', payload: { session_id: 'ses_live_01', seat_no: 7, active: true } },
        ]) {
          const r = await lockSrv2.app.inject(reqSpec);
          expect(r.statusCode, `Expected 403 E410 on ${reqSpec.url}`).toBe(403);
          expect(r.json().code).toBe('E410');
        }
      } finally {
        await lockSrv2.app.close().catch(() => {});
        lockSrv2.db.db.close();
      }
    } finally {
      fs.rmSync(lockDir, { recursive: true, force: true });
    }

    // 4. P3 batch-ip octet validation (> 255 rejected), temp_seat bounds check, and telemetry row cap
    const badBatchIp = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/seats/batch-ip',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ip_prefix: '192.999.10.', start_host: 1, count: 10 },
    });
    expect(badBatchIp.statusCode).toBe(400);

    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    const sid = startRes.json().session_id as string;
    const badTempSeat = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sid}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'temp_seat', seat_no: 999, student_nos: ['20230201'] },
    });
    expect(badTempSeat.statusCode).toBe(400);
    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sid}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });

    // Telemetry row cap (test with YQ_MAX_TELEMETRY_ROWS=12) + per-IP rate limit (429 after 60/min)
    const prevTelCap = process.env.YQ_MAX_TELEMETRY_ROWS;
    process.env.YQ_MAX_TELEMETRY_ROWS = '12';
    try {
      for (let i = 0; i < 60; i++) {
        const tr = await srv.app.inject({
          method: 'POST',
          url: '/api/v1/telemetry',
          payload: { seat_no: 1, event_type: 'fps_sample', value_num: 60 },
        });
        expect(tr.statusCode).toBe(200);
      }
      const rateLimited = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/telemetry',
        payload: { seat_no: 1, event_type: 'fps_sample', value_num: 60 },
      });
      expect(rateLimited.statusCode).toBe(429);
      const telCnt = (srv.db.db.prepare('SELECT COUNT(*) as c FROM telemetry_events').get() as { c: number }).c;
      expect(telCnt).toBeLessThanOrEqual(12);
    } finally {
      if (prevTelCap === undefined) delete process.env.YQ_MAX_TELEMETRY_ROWS;
      else process.env.YQ_MAX_TELEMETRY_ROWS = prevTelCap;
    }

    // JSON rows roster import inside db.writeTransaction
    const rosterJsonRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/classes/cls_3_2/roster/import',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        rows: [
          { student_no: '20298801', name: '事务测试同学A' },
          { student_no: '20298802', name: '事务测试同学B' },
        ],
      },
    });
    expect(rosterJsonRes.statusCode).toBe(200);
    expect(rosterJsonRes.json().imported_count).toBe(2);

    // 5. P2-5 Docker .machine_seed stability & Dockerfile hygiene
    const seedDir = makeTmpDir('yq-wave4-docker-seed-');
    try {
      const fp1 = getFallbackHardwareFingerprint(seedDir, true);
      const fp2 = getFallbackHardwareFingerprint(seedDir, true);
      expect(fp1.startsWith('seed:')).toBe(true);
      expect(fp1).toBe(fp2);
      expect(fs.existsSync(path.join(seedDir, '.machine_seed'))).toBe(true);
    } finally {
      fs.rmSync(seedDir, { recursive: true, force: true });
    }

    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    const prodDepsStage = dockerfile.split('AS prod-deps')[1]?.split('FROM node:')[0] ?? '';
    expect(prodDepsStage).toContain('apps/client/package.json');
    expect(prodDepsStage).toContain('apps/tools/package.json');
    expect(prodDepsStage).toContain('--filter "@yq-edu/server..."');

    // 6. P1-18 Windows deploy script Unicode ScheduledTaskAction & XML quoting/escaping
    const applyPs1 = fs.readFileSync(path.join(ROOT, 'deploy/windows/apply-lab-policy.ps1'), 'utf8');
    expect(applyPs1).not.toContain('Encoding]::ASCII');
    expect(applyPs1).not.toContain('start-watchdog-agent.cmd');
    expect(applyPs1).toContain('New-ScheduledTaskAction -Execute $resolvedClient -Argument $cmdArgs');
    expect(applyPs1).toContain('SecurityElement]::Escape');
    expect(applyPs1).toContain('[string]$TargetUser');

    const kioskXml = fs.readFileSync(path.join(ROOT, 'deploy/windows/kiosk-shell-launcher.xml'), 'utf8');
    expect(kioskXml).toContain('&quot;__YQ_CLIENT_EXE__&quot;');
  });

  it('Public Demo Autofill: emits demo_quick_login ONLY when YQ_PUBLIC_DEMO_AUTOFILL=1 in demo mode, and NEVER in productionMode or by default', async () => {
    const prevFlag = process.env.YQ_PUBLIC_DEMO_AUTOFILL;
    delete process.env.YQ_PUBLIC_DEMO_AUTOFILL;
    try {
      // 1. Default demo server without opt-in flag MUST NOT expose demo_quick_login
      const discOff = (await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
      expect(discOff.demo_quick_login).toBeUndefined();

      // 2. Demo server WITH opt-in flag exposes demo_quick_login for teacher/admin/student
      process.env.YQ_PUBLIC_DEMO_AUTOFILL = '1';
      const discOn = (await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
      expect(discOn.demo_quick_login?.enabled).toBe(true);
      expect(discOn.demo_quick_login?.teacher?.username).toBe('teacher');
      expect(discOn.demo_quick_login?.teacher?.password).toBe('teacher123');
      expect(discOn.demo_quick_login?.admin?.username).toBe('admin');
      expect(discOn.demo_quick_login?.admin?.password).toBe('admin123');
      expect(discOn.demo_quick_login?.student_seat_no).toBe(7);

      // 3. Production server MUST NEVER expose demo_quick_login even if YQ_PUBLIC_DEMO_AUTOFILL=1
      const prodDir = makeTmpDir('yq-demo-autofill-prod-');
      const prodSrv = await createArenaServer({ dataDir: prodDir, productionMode: true });
      try {
        const prodDisc = (await prodSrv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
        expect(prodDisc.runtime_mode).toBe('production');
        expect(prodDisc.demo_quick_login).toBeUndefined();
      } finally {
        await prodSrv.app.close().catch(() => {});
        try {
          prodSrv.db.db.close();
        } catch {
          // ignore
        }
        fs.rmSync(prodDir, { recursive: true, force: true });
      }
    } finally {
      if (prevFlag === undefined) delete process.env.YQ_PUBLIC_DEMO_AUTOFILL;
      else process.env.YQ_PUBLIC_DEMO_AUTOFILL = prevFlag;
    }
  });
});
