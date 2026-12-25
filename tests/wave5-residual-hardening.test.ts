import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createArenaServer,
  isAllowedCorsOrigin,
  isSameOriginWs,
  type ServerBundle,
} from '../apps/server/src/app.js';
import {
  assertPublicResolvedHost,
  hqHttpTransport,
  isPrivateOrLoopbackHost,
  pinnedHttpRequest,
} from '../apps/server/src/cloud-control.js';
import { signCanonical, signLicensePayload } from '../apps/server/src/crypto.js';
import {
  getFallbackHardwareFingerprint,
  isRunningInContainer,
} from '../apps/server/src/machine-id.js';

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
  waitForEvent: (
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = opts?.headers
      ? new WebSocket(url, { headers: opts.headers } as unknown as string[])
      : new WebSocket(url);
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

describe('Wave 5 Residual Security Hardening (Node Server, CI, Docker & Windows Deploy)', () => {
  let tmpDir: string;
  let srv: ServerBundle;
  let wsBaseUrl: string;
  let adminToken: string;
  let teacherToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-wave5-sec-');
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

  it('P0-1: allows same-origin WebSocket upgrades (including default ports & trusted X-Forwarded-Host) and IPv6 ULA/link-local origins while blocking CSWSH', async () => {
    // 1. Unit checks for isSameOriginWs
    expect(
      isSameOriginWs('https://edu.arena.yuanqee.cn', { headers: { host: 'edu.arena.yuanqee.cn' } }, false),
    ).toBe(true);
    expect(
      isSameOriginWs('https://edu.arena.yuanqee.cn', { headers: { host: 'edu.arena.yuanqee.cn:443' } }, false),
    ).toBe(true);
    expect(
      isSameOriginWs('http://lab01.school.edu.cn', { headers: { host: 'LAB01.SCHOOL.EDU.CN:80' } }, false),
    ).toBe(true);
    expect(
      isSameOriginWs('https://lab01.school.edu.cn', { headers: { host: 'lab01.school.edu.cn:80' } }, false),
    ).toBe(false);
    expect(
      isSameOriginWs('http://lab01.school.edu.cn:8780', { headers: { host: 'lab01.school.edu.cn:8781' } }, false),
    ).toBe(false);
    expect(
      isSameOriginWs(
        'https://edu.arena.yuanqee.cn',
        { headers: { host: '127.0.0.1:8780', 'x-forwarded-host': 'spoofed.local, edu.arena.yuanqee.cn' } },
        false,
      ),
    ).toBe(false);
    expect(
      isSameOriginWs(
        'https://edu.arena.yuanqee.cn',
        { headers: { host: '127.0.0.1:8780', 'x-forwarded-host': 'spoofed.local, edu.arena.yuanqee.cn' } },
        true,
      ),
    ).toBe(true);
    expect(
      isSameOriginWs('https://edu.arena.yuanqee.cn', { headers: { host: 'evil.com/edu.arena.yuanqee.cn' } }, false),
    ).toBe(false);
    expect(
      isSameOriginWs('javascript:alert(1)', { headers: { host: 'edu.arena.yuanqee.cn' } }, false),
    ).toBe(false);

    // 2. IPv6 ULA (fc00::/7) and link-local (fe80::/10) allowed in isAllowedCorsOrigin; public IPv6 rejected
    expect(isAllowedCorsOrigin('http://[fc00::1]:8780')).toBe(true);
    expect(isAllowedCorsOrigin('http://[fd12:3456:789a::42]:8780')).toBe(true);
    expect(isAllowedCorsOrigin('http://[fe80::1]:8780')).toBe(true);
    expect(isAllowedCorsOrigin('http://[2001:db8::1]:8780')).toBe(false);

    // 3. Live WS test: without YQ_TRUST_PROXY=1, spoofed X-Forwarded-Host is rejected; with YQ_TRUST_PROXY=1, same-origin X-Forwarded-Host succeeds!
    expect(
      await expectWsRejected(`${wsBaseUrl}/ws?role=student`, {
        Origin: 'https://edu.arena.yuanqee.cn',
        'X-Forwarded-Host': 'edu.arena.yuanqee.cn',
      }),
    ).toBe(1008);

    const prevTp = process.env.YQ_TRUST_PROXY;
    process.env.YQ_TRUST_PROXY = '1';
    const tpDir = makeTmpDir('yq-wave5-ws-tp-');
    const tpSrv = await createArenaServer({ dataDir: tpDir, freshInstall: false });
    try {
      const tpAddr = await tpSrv.app.listen({ host: '127.0.0.1', port: 0 });
      const tpWsUrl = tpAddr.replace(/^http/i, 'ws');
      const okPublicDomainWs = await connectWs(`${tpWsUrl}/ws?role=student`, {
        Origin: 'https://edu.arena.yuanqee.cn',
        'X-Forwarded-Host': 'edu.arena.yuanqee.cn',
      });
      okPublicDomainWs.close();

      expect(
        await expectWsRejected(`${tpWsUrl}/ws?role=student`, {
          Origin: 'https://evil-attacker.example.com',
          'X-Forwarded-Host': 'edu.arena.yuanqee.cn',
        }),
      ).toBe(1008);
    } finally {
      if (prevTp === undefined) delete process.env.YQ_TRUST_PROXY;
      else process.env.YQ_TRUST_PROXY = prevTp;
      await tpSrv.app.close().catch(() => {});
      tpSrv.db.db.close();
      fs.rmSync(tpDir, { recursive: true, force: true });
    }
  });

  it('P0-3 & P1-15: blocks backup restore under cloud lockdown (E410), preserves monotonic cloud/key state, and rolls back .meter_guard.json on failed cross-key restore', async () => {
    const dirA = makeTmpDir('yq-wave5-bak-a-');
    const dirB = makeTmpDir('yq-wave5-bak-b-');
    const srvA = await createArenaServer({ dataDir: dirA, freshInstall: false });
    const srvB = await createArenaServer({ dataDir: dirB, freshInstall: false });
    try {
      const aAdmin = (
        await srvA.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token;

      // 1. Create clean backup BEFORE pinning HQ public key or advancing policy timestamp
      const earlyBak = srvA.db.createEncryptedBackup('manual');

      // Pin HQ public key, set HQ URL, advance cloud_last_signed_policy_at, and lock
      const hqKeys = makeEd25519KeyPair();
      const tNew = '2026-12-24T12:00:00.000Z';
      srvA.db.updateCloudConfig({
        hq_api_url: 'https://edu.arena.yuanqee.cn/master/api/v1',
        hq_sync_enabled: true,
        hq_public_key_pem: hqKeys.publicKeyPem,
      });
      srvA.db.savePersistedCloudPolicy({
        registered: true,
        locked: true,
        lock_reason: '总部远控停服',
        announcement: null,
        synced_at: tNew,
        last_signed_policy_at: tNew,
        last_command_ack: null,
      });
      // Restart or trigger reload so cloudControl sees locked=true
      srvA.db.db.prepare('UPDATE server_config SET cloud_locked = 1 WHERE id = 1').run();

      // Direct restore MUST refuse with E410
      expect(() => srvA.db.restoreFromEncryptedBackup(fs.readFileSync(earlyBak.filePath))).toThrow(/E410/);

      // HTTP endpoint MUST refuse with 403 E410
      const httpLockedRestore = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${aAdmin}` },
        payload: { filename: earlyBak.filename },
      });
      expect(httpLockedRestore.statusCode).toBe(403);
      expect(httpLockedRestore.json().code).toBe('E410');

      // 2. When unlocked, restoring early backup MUST preserve pinned hq_public_key_pem, hq_api_url, and monotonic cloud_last_signed_policy_at
      srvA.db.savePersistedCloudPolicy({
        registered: true,
        locked: false,
        lock_reason: null,
        announcement: null,
        synced_at: tNew,
        last_signed_policy_at: tNew,
        last_command_ack: null,
      });
      const okRestore = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${aAdmin}` },
        payload: { filename: earlyBak.filename },
      });
      expect(okRestore.statusCode).toBe(200);
      expect(srvA.db.getPinnedHqPublicKeyPem()).toBe(hqKeys.publicKeyPem.trim());
      expect(srvA.db.getPersistedCloudPolicy().last_signed_policy_at).toBe(tNew);
      expect(srvA.db.getCloudConfig().hq_api_url).toBe('https://edu.arena.yuanqee.cn/master/api/v1');

      // 3. P1-15: Cross-key restore failure after writeMeterGuardFile MUST roll back .meter_guard.json cleanly
      await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${aAdmin}` },
        payload: { sample_filename: 'license_edu_s1_subscription_active.yqlic.json' },
      });
      expect(srvA.db.checkAndTouchMonotonicClock().ok).toBe(true);
      expect(fs.existsSync(srvA.db.meterGuardPath)).toBe(true);
      const originalGuardContent = fs.readFileSync(srvA.db.meterGuardPath, 'utf8');

      // Prepare backup from srvB (different master_key_hex) with a future monotonic clock (+2 hours) so checkAndTouchMonotonicClock fails AFTER writeMeterGuardFile!
      const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
      srvB.db.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(futureIso);
      const keyB = srvB.db.getConfig().master_key_hex;
      const bakB = srvB.db.createEncryptedBackup('manual');

      expect(() =>
        srvA.db.restoreFromEncryptedBackup(fs.readFileSync(bakB.filePath), keyB),
      ).toThrow(/E408/);

      // .meter_guard.json MUST be restored to exact pre-restore bytes, and srvA live DB MUST NOT be locked with E408!
      expect(fs.readFileSync(srvA.db.meterGuardPath, 'utf8')).toBe(originalGuardContent);
      expect(srvA.db.checkAndTouchMonotonicClock().ok).toBe(true);
    } finally {
      await srvA.app.close().catch(() => {});
      await srvB.app.close().catch(() => {});
      try {
        srvA.db.db.close();
      } catch {
        // ignore
      }
      try {
        srvB.db.db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
    }
  });

  it('P1-5: returns 400 INVALID_CURRENT_PASSWORD on wrong old_password (change-password) and wrong post-setup initial_password (setup-wizard) while preserving 401/423 on pre-setup OTP', async () => {
    // 1. change-password wrong old_password -> 400 INVALID_CURRENT_PASSWORD (never 401!)
    const wrongOld = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { old_password: 'definitely_wrong', new_password: 'newValidPassword1' },
    });
    expect(wrongOld.statusCode).toBe(400);
    expect(wrongOld.json().code).toBe('INVALID_CURRENT_PASSWORD');

    // 2. Post-setup setup-wizard with valid admin Bearer token & wrong initial_password -> 400 INVALID_CURRENT_PASSWORD
    const wrongPostSetup = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/setup-wizard',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        initial_password: 'wrong_admin_pass',
        school_name: '测试学校',
        venue_name: '教室 1',
      },
    });
    expect(wrongPostSetup.statusCode).toBe(400);
    expect(wrongPostSetup.json().code).toBe('INVALID_CURRENT_PASSWORD');
    // Reset failed_attempts counter for admin so subsequent tests stay clean
    srv.db.db.prepare("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE role = 'admin'").run();

    // 3. Pre-setup fresh install wrong OTP -> still 401 E107 (not 400)
    const freshDir = makeTmpDir('yq-wave5-fresh-otp-');
    const freshSrv = await createArenaServer({ dataDir: freshDir, freshInstall: true });
    try {
      const wrongPreOtp = await freshSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: 'WRONG-OTP-1',
          school_name: '新学校',
          venue_name: '教室 1',
        },
      });
      expect(wrongPreOtp.statusCode).toBe(401);
      expect(wrongPreOtp.json().code).toBe('E107');
    } finally {
      await freshSrv.app.close().catch(() => {});
      freshSrv.db.db.close();
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  });

  it('P1-7: enforces one-time teacher-only showcase handoff tickets with revocation & bounded cap', async () => {
    // 1. Admin & unauthenticated rejected
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/showcase/handoff',
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/showcase/handoff',
        })
      ).statusCode,
    ).toBe(401);

    // 2. Teacher mints ticket -> exchange succeeds ONCE -> replay fails with 401 E107
    const mint = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/showcase/handoff',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(mint.statusCode).toBe(200);
    const { ticket, expires_in } = mint.json() as { ticket: string; expires_in: number };
    expect(ticket).toMatch(/^[0-9a-f]{64}$/);
    expect(expires_in).toBe(60);

    const ex1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/showcase/handoff/exchange',
      payload: { ticket },
    });
    expect(ex1.statusCode).toBe(200);
    expect(ex1.json().token).toBe(teacherToken);

    const ex2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/showcase/handoff/exchange',
      payload: { ticket },
    });
    expect(ex2.statusCode).toBe(401);
    expect(ex2.json().code).toBe('E107');

    // 3. Mint ticket, then revoke via password change -> exchange MUST fail with 401 E107
    const mintRevoke = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/showcase/handoff',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    const revokeTicket = mintRevoke.json().ticket as string;

    const chg = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { old_password: 'teacher123', new_password: 'teacherW5Pass' },
    });
    expect(chg.statusCode).toBe(200);
    const nextTeacherToken = chg.json().token as string;

    const exRevoked = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/showcase/handoff/exchange',
      payload: { ticket: revokeTicket },
    });
    expect(exRevoked.statusCode).toBe(401);
    expect(exRevoked.json().code).toBe('E107');

    // Restore teacher password for subsequent tests
    const chgBack = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${nextTeacherToken}` },
      payload: { old_password: 'teacherW5Pass', new_password: 'teacher123' },
    });
    expect(chgBack.statusCode).toBe(200);
    teacherToken = chgBack.json().token as string;

    // 4. Bounded capacity (256): mint 260 tickets -> first ticket evicted, latest ticket valid
    let firstTicket = '';
    let lastTicket = '';
    for (let i = 0; i < 260; i++) {
      const m = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/showcase/handoff',
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      const t = m.json().ticket as string;
      if (i === 0) firstTicket = t;
      lastTicket = t;
    }
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/showcase/handoff/exchange',
          payload: { ticket: firstTicket },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/showcase/handoff/exchange',
          payload: { ticket: lastTicket },
        })
      ).statusCode,
    ).toBe(200);
  });

  it('P1-12, P1-14, P2-7 & P2-17: DNS-pinned HTTP transport + redirect reject, cloud_policy_sig confusion guard, future synced_at DoS guard, and roster_requires_hmac state', async () => {
    // 1. P1-12 expanded private/reserved host checks
    for (const h of ['2002::1', '2002:7f00:0001::1', '100::1', 'gateway.lan', 'server.home.arpa']) {
      expect(isPrivateOrLoopbackHost(h), `Expected blocked for ${h}`).toBe(true);
    }

    // assertPublicResolvedHost returns validated addresses
    const resolved = await assertPublicResolvedHost(
      'https://edu.arena.yuanqee.cn/master/api/v1',
      true,
      async () => [{ address: '203.0.113.55', family: 4 }],
    );
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.addresses).toEqual([{ address: '203.0.113.55', family: 4 }]);
    }

    // P1-12 real local HTTP server verifies pinnedHttpRequest connects directly to pinned IP without OS DNS & blocks 3xx redirects
    let seenHostHeader = '';
    const localServer = http.createServer((req, res) => {
      seenHostHeader = String(req.headers.host ?? '');
      if (req.url === '/redirect') {
        res.statusCode = 302;
        res.setHeader('Location', 'http://169.254.169.254/latest/meta-data/');
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, pinned: true }));
    });
    await new Promise<void>((resolve) => localServer.listen(0, '127.0.0.1', () => resolve()));
    const localPort = (localServer.address() as { port: number }).port;
    try {
      const pinnedRes = await pinnedHttpRequest(`http://nonexistent.invalid.test:${localPort}/ping`, {
        method: 'GET',
        pinnedAddresses: [{ address: '127.0.0.1', family: 4 }],
        timeoutMs: 3000,
      });
      expect(pinnedRes.ok).toBe(true);
      expect(pinnedRes.json()).toEqual({ ok: true, pinned: true });
      expect(seenHostHeader).toBe(`nonexistent.invalid.test:${localPort}`);

      await expect(
        pinnedHttpRequest(`http://nonexistent.invalid.test:${localPort}/redirect`, {
          method: 'GET',
          pinnedAddresses: [{ address: '127.0.0.1', family: 4 }],
          redirect: 'error',
          timeoutMs: 3000,
        }),
      ).rejects.toThrow(/重定向/);
    } finally {
      await new Promise<void>((resolve) => localServer.close(() => resolve()));
    }

    // 2. P1-14, P2-7 & P2-17 in productionMode
    const vendorKeys = makeEd25519KeyPair();
    const hqKeys = makeEd25519KeyPair();
    const prodDir = makeTmpDir('yq-wave5-cloud-prod-');
    const prodSrv = await createArenaServer({
      dataDir: prodDir,
      productionMode: true,
      vendorPublicKeyPem: vendorKeys.publicKeyPem,
      serverSerial: 'YQSRV-W5-0001',
    });

    const otpMatch = /一次性初始密码[：:]\s*([A-Z0-9-]+)/i.exec(
      fs.readFileSync(prodSrv.db.firstRunPasswordFile, 'utf8'),
    );
    const prodLic = signLicensePayload(
      {
        license_id: 'LIC-W5-PROD',
        school_name: '波次五测试学校',
        venue_name: '信息室',
        server_serial: 'YQSRV-W5-0001',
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
        new_admin_password: 'StrongProdPassword#5',
        school_name: '波次五测试学校',
        venue_name: '信息室',
        license_json: prodLic,
      },
    });
    expect(wiz.statusCode).toBe(200);
    const prodAdminTok = wiz.json().token as string;

    await prodSrv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${prodAdminTok}` },
      payload: { hq_api_url: 'https://edu.arena.yuanqee.cn/master/api/v1', hq_sync_enabled: true },
    });

    const dnsSpy = vi
      .spyOn(dns, 'lookup')
      .mockResolvedValue([{ address: '203.0.113.55', family: 4 }] as never);
    let nextHqResponse: Record<string, unknown> = {};
    const transportSpy = vi.spyOn(hqHttpTransport, 'request').mockImplementation(async () => {
      const text = JSON.stringify(nextHqResponse);
      return { ok: true, status: 200, text, json: () => JSON.parse(text) };
    });

    try {
      // Pin HQ public key & trigger P2-17 roster_requires_hmac: true
      const t1 = new Date(Date.now() - 10_000).toISOString();
      const policyT1 = { server_serial: 'YQSRV-W5-0001', locked: true, lock_reason: '锁定测试', announcement: null, synced_at: t1 };
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: t1,
        hq_public_key_pem: hqKeys.publicKeyPem,
        cloud_policy: policyT1,
        cloud_policy_sig: signCanonical(policyT1, hqKeys.privateKeyPem),
        roster_requires_hmac: true,
        device_auth_verified: false,
        pending_commands: [],
      };
      const s1 = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(s1.json().cloud_policy.locked).toBe(true);
      expect(s1.json().cloud_policy.roster_requires_hmac).toBe(true);

      const cloudCfgRes = await prodSrv.app.inject({
        method: 'GET',
        url: '/api/v1/admin/cloud-config',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(cloudCfgRes.json().cloud_policy.roster_requires_hmac).toBe(true);

      // P1-14: Cross-message Ed25519 signature confusion attack — signed teacher_roster payload (has server_serial + synced_at, NO boolean locked!)
      const forgedRosterPayload = {
        org_id: 'org_x',
        server_serial: 'YQSRV-W5-0001',
        synced_at: new Date(Date.now() + 2000).toISOString(),
        teachers: [],
      };
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: forgedRosterPayload.synced_at,
        org_suspended: false,
        cloud_policy: forgedRosterPayload,
        cloud_policy_sig: signCanonical(forgedRosterPayload, hqKeys.privateKeyPem),
        pending_commands: [{ command_id: 'CMD-CONFUSE', command_type: 'RELEASE_LOCKDOWN', payload: {} }],
      };
      const sConfuse = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(sConfuse.json().cloud_policy.locked).toBe(true);
      expect(sConfuse.json().executed_commands[0].status).toBe('failed');

      // P2-7: Unsigned lockdown with forged future 2099 synced_at MUST NOT poison lastSignedPolicyAt!
      nextHqResponse = {
        ok: true,
        registered: true,
        synced_at: '2099-01-01T00:00:00.000Z',
        cloud_policy: {
          server_serial: 'YQSRV-W5-0001',
          locked: true,
          lock_reason: '伪造未来时间戳锁机',
          synced_at: '2099-01-01T00:00:00.000Z',
        },
        pending_commands: [{ command_id: 'CMD-FUTURE-DOS', command_type: 'SET_LOCKDOWN', payload: { reason: '伪造' } }],
      };
      await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      const persistedAfterFuture = prodSrv.db.getPersistedCloudPolicy().last_signed_policy_at;
      expect(persistedAfterFuture).toBeTruthy();
      expect(Date.parse(persistedAfterFuture!)).toBeLessThan(Date.parse('2090-01-01T00:00:00.000Z'));

      // Genuine HQ signed unlock at now + 5s MUST succeed AND device_auth_verified: true clears roster_requires_hmac!
      const tUnlock = new Date(Date.now() + 5000).toISOString();
      const policyUnlock = {
        server_serial: 'YQSRV-W5-0001',
        locked: false,
        lock_reason: null,
        announcement: null,
        synced_at: tUnlock,
      };
      nextHqResponse = {
        ok: true,
        registered: true,
        device_auth_verified: true,
        roster_requires_hmac: true,
        synced_at: tUnlock,
        cloud_policy: policyUnlock,
        cloud_policy_sig: signCanonical(policyUnlock, hqKeys.privateKeyPem),
        pending_commands: [{ command_id: 'CMD-GENUINE-UNLOCK', command_type: 'RELEASE_LOCKDOWN', payload: {} }],
      };
      const sUnlock = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(sUnlock.json().cloud_policy.locked).toBe(false);
      expect(sUnlock.json().cloud_policy.roster_requires_hmac).toBe(false);
      expect(sUnlock.json().executed_commands[0].status).toBe('acked');
    } finally {
      dnsSpy.mockRestore();
      transportSpy.mockRestore();
      await prodSrv.app.close().catch(() => {});
      prodSrv.db.db.close();
      fs.rmSync(prodDir, { recursive: true, force: true });
    }
  });

  it('P2-1, P2-14, P2-15 & P3: isolates waiting student WS, blocks empty-seat conflict_alert, checks monotonic clock on demo-kit/resources/dispatch_unit, detects K8s/existing seed, and hardens leave/stale-close/demo-school', async () => {
    // 1. P2-1: Waiting student WS only receives session_started & session_ended; cannot bind seat_no without session_id + valid claim_token
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    const { session_id: sessionId, class_code: classCode } = startRes.json();

    // Handshake with seat_no only (no session_id) or session_id only (no seat_no) rejected with 1008
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=student&seat_no=7`)).toBe(1008);
    expect(
      await expectWsRejected(`${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}`),
    ).toBe(1008);

    // Waiting student WS sending register frame with seat_no (without session_id + valid claim_token) closed with 1008
    const regProbe = await connectWs(`${wsBaseUrl}/ws?role=student`);
    regProbe.ws.send(JSON.stringify({ type: 'register', seat_no: 7 }));
    expect((await regProbe.closed).code).toBe(1008);

    // Waiting student WS MUST NOT receive pause_all / black_screen / dispatch_unit, while authenticated student WS DOES receive them
    const j7 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode },
    });
    expect(j7.statusCode).toBe(200);
    const claimTok7 = j7.json().claim_token as string;

    const waitWs = await connectWs(`${wsBaseUrl}/ws?role=student`);
    const seat7WsA = await connectWs(
      `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=${encodeURIComponent(claimTok7)}`,
    );
    try {
      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'pause' },
      });
      await seat7WsA.waitForEvent((m) => m.event === 'pause_all');
      expect(waitWs.messages.some((m) => m.event === 'pause_all')).toBe(false);

      // P3: Stale student WS close MUST NOT clear runningSeatsBySession while a newer live socket owns (sessionId, seatNo)
      const seat7WsB = await connectWs(
        `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=${encodeURIComponent(claimTok7)}`,
      );
      try {
        seat7WsB.ws.send(JSON.stringify({ type: 'running_state', running: true }));
        await new Promise((r) => setTimeout(r, 100));
        seat7WsA.close();
        await seat7WsA.closed;
        await new Promise((r) => setTimeout(r, 100));

        const activeDash = (
          await srv.app.inject({
            method: 'GET',
            url: '/api/v1/sessions/active',
            headers: { authorization: `Bearer ${teacherToken}` },
          })
        ).json();
        const seat7Row = (activeDash.seats as Array<{ seat_no: number; status: string }>).find(
          (s) => s.seat_no === 7,
        );
        expect(seat7Row?.status).toBe('running');
      } finally {
        seat7WsB.close();
      }
    } finally {
      waitWs.close();
      seat7WsA.close();
    }

    // 2. P2-14: conflict_alert: true on UNOCCUPIED seat #9 MUST be rejected (403 E102), while OCCUPIED seat #7 succeeds
    const emptyConflict = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 9, active: true, conflict_alert: true },
    });
    expect(emptyConflict.statusCode).toBe(403);
    expect(emptyConflict.json().code).toBe('E102');

    const occupiedConflict = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 7, active: true, conflict_alert: true },
    });
    expect(occupiedConflict.statusCode).toBe(200);

    // 3. P3: /student/leave handles non-string claim_token safely & accepts x-yq-claim-token header
    const badLeaveType = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/leave',
      payload: { session_id: sessionId, seat_no: 7, claim_token: 12345 },
    });
    expect(badLeaveType.statusCode).toBe(200);

    const headerLeave = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/leave',
      headers: { 'x-yq-claim-token': claimTok7 },
      payload: { session_id: sessionId, seat_no: 7 },
    });
    expect(headerLeave.statusCode).toBe(200);
    // After leaving via header token, seat 7 is no longer occupied -> conflict_alert must now be rejected!
    const afterLeaveConflict = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 7, active: true, conflict_alert: true },
    });
    expect(afterLeaveConflict.statusCode).toBe(403);

    // 4. P3: POST /api/v1/demo/school includes class_code ONLY for authenticated staff
    const anonSchool = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/demo/school',
      payload: { school_name: '金钟小学' },
    });
    expect(anonSchool.statusCode).toBe(200);
    expect(anonSchool.json().active_session?.class_code).toBeUndefined();

    const staffSchool = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/demo/school',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { school_name: '香洲区暨大未来小学' },
    });
    expect(staffSchool.statusCode).toBe(200);
    expect(staffSchool.json().active_session?.class_code).toBe(classCode);

    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });

    // 5. P2-14: Monotonic clock rollback -> 403 E408 on /demo-kit/units, /demo-kit/units/:unitId, /resources/units/:unitId, and dispatch_unit
    const clockDir = makeTmpDir('yq-wave5-clock-');
    const clockSrv = await createArenaServer({ dataDir: clockDir, freshInstall: false });
    try {
      const cAdmin = (
        await clockSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token;
      const cTeacher = (
        await clockSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
        })
      ).json().token;

      // Start session under valid demo license first
      await clockSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${cAdmin}` },
        payload: { sample_filename: 'license_demo_kit_90d.yqlic.json' },
      });
      const st = await clockSrv.app.inject({
        method: 'POST',
        url: '/api/v1/sessions/start',
        headers: { authorization: `Bearer ${cTeacher}` },
        payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
      });
      expect(st.statusCode).toBe(200);
      const demoSid = st.json().session_id as string;

      // Simulate clock rollback (+2h future high-water timestamp)
      const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
      clockSrv.db.db.prepare('UPDATE server_config SET last_monotonic_ts = ? WHERE id = 1').run(futureIso);

      const dkList = await clockSrv.app.inject({ method: 'GET', url: '/api/v1/demo-kit/units' });
      expect(dkList.statusCode).toBe(403);
      expect(dkList.json().code).toBe('E408');

      const dkOne = await clockSrv.app.inject({ method: 'GET', url: '/api/v1/demo-kit/units/BASE-XQ-03' });
      expect(dkOne.statusCode).toBe(403);
      expect(dkOne.json().code).toBe('E408');

      const resUnit = await clockSrv.app.inject({ method: 'GET', url: '/api/v1/resources/units/BASE-XQ-03' });
      expect(resUnit.statusCode).toBe(403);
      expect(resUnit.json().code).toBe('E408');

      const dispUnit = await clockSrv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${demoSid}/control`,
        headers: { authorization: `Bearer ${cTeacher}` },
        payload: { action: 'dispatch_unit', unit_index: 0 },
      });
      expect(dispUnit.statusCode).toBe(403);
      expect(dispUnit.json().code).toBe('E408');
    } finally {
      await clockSrv.app.close().catch(() => {});
      clockSrv.db.db.close();
      fs.rmSync(clockDir, { recursive: true, force: true });
    }

    // 6. P2-15: Container detection (KUBERNETES_SERVICE_HOST) & existing .machine_seed preference
    const prevK8s = process.env.KUBERNETES_SERVICE_HOST;
    const seedDir = makeTmpDir('yq-wave5-seed-');
    try {
      process.env.KUBERNETES_SERVICE_HOST = '10.96.0.1';
      expect(isRunningInContainer()).toBe(true);
      const fpCreated = getFallbackHardwareFingerprint(seedDir);
      expect(fpCreated.startsWith('seed:')).toBe(true);

      // Even when container env disappears (inContainer=false), existing .machine_seed is preferred!
      delete process.env.KUBERNETES_SERVICE_HOST;
      const fpReused = getFallbackHardwareFingerprint(seedDir, false);
      expect(fpReused).toBe(fpCreated);
    } finally {
      if (prevK8s === undefined) delete process.env.KUBERNETES_SERVICE_HOST;
      else process.env.KUBERNETES_SERVICE_HOST = prevK8s;
      fs.rmSync(seedDir, { recursive: true, force: true });
    }
  });

  it('P0-4 & P1-13: verifies CI workflow fixes, Dockerfile dependency closure, and Windows PowerShell deploy script hardening', () => {
    const ciYml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ciYml).not.toMatch(/^\s+entrypoint:\s*>-?\s*\n\s*redis-server/m);
    expect(ciYml).toContain('command: >-');
    expect(ciYml).toContain('redis-server --appendonly yes');
    expect(ciYml).toContain('bun run desktop:build-guard');
    expect(ciYml).toContain('bun run --filter @yq-edu/client build');
    expect(ciYml).toContain("import('./apps/server/dist/app.js')");

    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain('--filter "@yq-edu/server..."');

    const applyPs1 = fs.readFileSync(path.join(ROOT, 'deploy/windows/apply-lab-policy.ps1'), 'utf8');
    expect(applyPs1).toContain('New-ScheduledTaskPrincipal -GroupId "BUILTIN\\Users" -RunLevel Limited');
    expect(applyPs1).toContain('严禁回退写入管理员 HKCU');
    expect(applyPs1).toContain('for ($attempt = 1; $attempt -le 3; $attempt++)');
    expect(applyPs1).toContain('[System.GC]::WaitForPendingFinalizers()');
    expect(applyPs1).toContain('if ($LASTEXITCODE -eq 0)');
    // Ensure $tempHiveMountName is assigned only AFTER reg.exe load exits 0
    const loadIdx = applyPs1.indexOf('& reg.exe load $mountTarget $ntUserDat');
    const assignIdx = applyPs1.indexOf('$tempHiveMountName = $mountTarget');
    expect(loadIdx).toBeGreaterThan(-1);
    expect(assignIdx).toBeGreaterThan(loadIdx);

    const revertPs1 = fs.readFileSync(path.join(ROOT, 'deploy/windows/revert-lab-policy.ps1'), 'utf8');
    expect(revertPs1).toContain('严禁回退修改管理员 HKCU');
    expect(revertPs1).toContain('for ($attempt = 1; $attempt -le 3; $attempt++)');
    const revLoadIdx = revertPs1.indexOf('& reg.exe load $mountTarget $ntUserDat');
    const revAssignIdx = revertPs1.indexOf('$tempHiveMountName = $mountTarget');
    expect(revLoadIdx).toBeGreaterThan(-1);
    expect(revAssignIdx).toBeGreaterThan(revLoadIdx);
  });
});
