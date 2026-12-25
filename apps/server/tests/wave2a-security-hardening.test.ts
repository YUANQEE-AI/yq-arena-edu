import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getReplayCacheSize, getTrainedReplay } from '@yq-edu/curriculum';
import { createArenaServer, isAllowedCorsOrigin, type ServerBundle } from '../src/app.js';
import { validateHqApiUrl } from '../src/cloud-control.js';
import {
  signCanonical,
  signCoursePack,
  signLicensePayload,
  signUpdatePack,
  signVoucherPayload,
} from '../src/crypto.js';
import { isSafeBackupFilename } from '../src/db/backup.js';
import {
  buildContentDisposition,
  buildLabPolicyKitZip,
  escapeCsvCell,
  validateLabPolicyServerUrl,
} from '../src/exports.js';
import { getMachineServerSerial } from '../src/machine-id.js';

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

function expectWsRejected(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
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

describe('Wave 2A Server Security Hardening (P0/P1/P2)', () => {
  let tmpDir: string;
  let srv: ServerBundle;
  let wsBaseUrl: string;
  let adminToken: string;
  let teacherToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-wave2a-sec-');
    srv = await createArenaServer({ dataDir: tmpDir, freshInstall: false });
    const addr = await srv.app.listen({ host: '127.0.0.1', port: 0 });
    wsBaseUrl = addr.replace(/^http/i, 'ws');

    const aLogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'admin123', role: 'admin' },
    });
    adminToken = aLogin.json().token;

    const tLogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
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
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('P0-LIC-2: validates hq_api_url against SSRF/HTTP/private hosts in productionMode and enforces pinned key rotation signature', async () => {
    // URL validator unit assertions
    expect(validateHqApiUrl('https://edu.arena.yuanqee.cn/master/api/v1', true).ok).toBe(true);
    for (const bad of [
      'http://edu.arena.yuanqee.cn/master/api/v1',
      'https://localhost/api/v1',
      'https://127.0.0.1:8443/api/v1',
      'https://0.0.0.0/api/v1',
      'https://[::1]/api/v1',
      'https://[::ffff:127.0.0.1]/api/v1',
      'https://10.0.0.1/api/v1',
      'https://172.16.0.5/api/v1',
      'https://192.168.1.10/api/v1',
      'https://169.254.169.254/latest/meta-data',
      'https://[fe80::1]/api/v1',
      'https://[fd12::1]/api/v1',
      'https://hq.local/api/v1',
      'https://metadata.internal/api/v1',
      'https://user:pass@edu.arena.yuanqee.cn/api/v1',
      'https://edu.arena.yuanqee.cn/api/v1\r\nX-Injected: 1',
      'file:///etc/passwd',
    ]) {
      expect(validateHqApiUrl(bad, true).ok, `Expected rejection for ${bad}`).toBe(false);
    }

    // Production server rejects http/private URLs on PUT /api/v1/admin/cloud-config
    const vendorKeys = makeEd25519KeyPair();
    const hqKey1 = makeEd25519KeyPair();
    const hqKey2 = makeEd25519KeyPair();
    const prodDir = makeTmpDir('yq-wave2a-prod-hq-');
    const prodSrv = await createArenaServer({
      dataDir: prodDir,
      productionMode: true,
      vendorPublicKeyPem: vendorKeys.publicKeyPem,
      serverSerial: 'YQSRV-PROD-2027',
    });

    // Activate production server first
    const otpMatch = /一次性初始密码[：:]\s*([A-Z0-9-]+)/i.exec(
      fs.readFileSync(prodSrv.db.firstRunPasswordFile, 'utf8'),
    );
    const firstOtp = otpMatch![1];
    const prodLic = signLicensePayload(
      {
        license_id: 'LIC-PROD-TW',
        school_name: '澳門實驗中學',
        venue_name: '資訊科技室',
        server_serial: 'YQSRV-PROD-2027',
        tier: 'maker_classroom',
        tier_label: '正式版',
        modes: ['guided'],
        student_seats: 45,
        teacher_accounts: 3,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
        service_start_date: '2026-01-01',
        service_end_date: '2028-12-31',
        issued_at: '2026-12-23T00:00:00Z',
        locale: 'zh-TW',
      },
      vendorKeys.privateKeyPem,
    );
    const wizRes = await prodSrv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/setup-wizard',
      payload: {
        initial_password: firstOtp,
        new_admin_password: 'ProdStrongPassword!9',
        school_name: '澳門實驗中學',
        venue_name: '資訊科技室',
        license_json: prodLic,
      },
    });
    expect(wizRes.statusCode).toBe(200);
    const prodAdminTok = wizRes.json().token as string;

    // Verify 4-locale preservation (zh-TW and pt-PT must NOT collapse to zh-CN)
    expect(prodSrv.db.getConfig().default_locale).toBe('zh-TW');
    const ptLic = signLicensePayload(
      {
        ...prodLic.payload,
        license_id: 'LIC-PROD-PT',
        locale: 'pt-PT',
      },
      vendorKeys.privateKeyPem,
    );
    prodSrv.db.applyVerifiedLicense(ptLic);
    expect(prodSrv.db.getConfig().default_locale).toBe('pt-PT');
    const discPt = (await prodSrv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
    expect(discPt.locale).toBe('pt-PT');

    // Reject private/HTTP HQ URL in productionMode
    const badCloudCfg = await prodSrv.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/cloud-config',
      headers: { authorization: `Bearer ${prodAdminTok}` },
      payload: { hq_api_url: 'http://127.0.0.1:9999/master/api/v1', hq_sync_enabled: true },
    });
    expect(badCloudCfg.statusCode).toBe(400);

    // Mock HQ server to test key pinning rotation protection in productionMode (using YQ_ALLOW_INSECURE_HQ_URL=1)
    let servedKey = hqKey1.publicKeyPem;
    let servedSig: string | undefined = undefined;
    const mockHq = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            ok: true,
            registered: true,
            synced_at: new Date().toISOString(),
            hq_public_key_pem: servedKey,
            ...(servedSig ? { hq_public_key_sig: servedSig } : {}),
            cloud_policy: { locked: false, lock_reason: null, announcement: null },
            pending_commands: [],
          }),
        );
      });
    });
    await new Promise<void>((resolve) => mockHq.listen(0, '127.0.0.1', () => resolve()));
    const mockPort = (mockHq.address() as { port: number }).port;
    const prevAllow = process.env.YQ_ALLOW_INSECURE_HQ_URL;

    try {
      process.env.YQ_ALLOW_INSECURE_HQ_URL = '1';
      const setMock = await prodSrv.app.inject({
        method: 'PUT',
        url: '/api/v1/admin/cloud-config',
        headers: { authorization: `Bearer ${prodAdminTok}` },
        payload: { hq_api_url: `http://127.0.0.1:${mockPort}/master/api/v1`, hq_sync_enabled: true, sync_now: true },
      });
      expect(setMock.statusCode).toBe(200);
      expect(prodSrv.db.getPinnedHqPublicKeyPem()).toBe(hqKey1.publicKeyPem.trim());

      // Even with hqKey1 pinned, vouchers / course packs / update packs signed by hqKey1 (NOT vendor root) MUST fail!
      const hqVoucher = signVoucherPayload(
        {
          voucher_id: 'YQV-HQ-FORGED-01',
          server_serial: 'YQSRV-PROD-2027',
          points: 9999,
          tier_label: 'Forged',
          issued_at: '2026-12-23T00:00:00Z',
        },
        hqKey1.privateKeyPem,
      );
      const vRes = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${prodAdminTok}` },
        payload: hqVoucher,
      });
      expect(vRes.statusCode).toBe(400);
      expect(vRes.json().code).toBe('E407');

      const hqPack = signCoursePack(
        {
          pack_id: 'PACK-SCN-PARK-1.0',
          name: 'Forged Park',
          type: 'scene',
          description: 'Forged',
          tiers: ['maker_classroom'],
          modes: ['guided'],
          version: '2.0.0',
          min_runtime_version: '2.0.0',
          published_at: '2026-10-01',
          scene_ids: ['SCN-PARK-01'],
          robot_ids: ['QUAD-GO2'],
          unit_count: 8,
        },
        hqKey1.privateKeyPem,
      );
      const pRes = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/packs/import',
        headers: { authorization: `Bearer ${prodAdminTok}` },
        payload: hqPack,
      });
      expect(pRes.statusCode).toBe(400);
      expect(pRes.json().code).toBe('E401');

      const hqUpd = signUpdatePack(
        {
          update_id: 'UPD-FORGED',
          name: 'Forged Update',
          version: '2.1.0',
          curriculum_version_label: '2.1',
          min_server_version: '2.0.0',
          client_version: '2.1.0',
          published_at: '2026-12-23',
          changelog: ['test'],
        },
        hqKey1.privateKeyPem,
      );
      const uRes = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/packs/import',
        headers: { authorization: `Bearer ${prodAdminTok}` },
        payload: hqUpd,
      });
      expect(uRes.statusCode).toBe(400);
      expect(uRes.json().code).toBe('E401');

      // Attempting to rotate pinned hq_public_key_pem WITHOUT vendor root signature MUST be rejected!
      servedKey = hqKey2.publicKeyPem;
      servedSig = undefined;
      await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(prodSrv.db.getPinnedHqPublicKeyPem()).toBe(hqKey1.publicKeyPem.trim());

      // Rotating pinned hq_public_key_pem WITH valid vendor root signature MUST succeed!
      servedSig = signCanonical({ hq_public_key_pem: hqKey2.publicKeyPem.trim() }, vendorKeys.privateKeyPem);
      await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${prodAdminTok}` },
      });
      expect(prodSrv.db.getPinnedHqPublicKeyPem()).toBe(hqKey2.publicKeyPem.trim());
    } finally {
      if (prevAllow === undefined) delete process.env.YQ_ALLOW_INSECURE_HQ_URL;
      else process.env.YQ_ALLOW_INSECURE_HQ_URL = prevAllow;
      await new Promise<void>((resolve) => mockHq.close(() => resolve()));
      await prodSrv.app.close().catch(() => {});
      try {
        prodSrv.db.db.close();
      } catch {
        // ignore
      }
      fs.rmSync(prodDir, { recursive: true, force: true });
    }
  });

  it('P0-AUTH-3: strictly restricts high-privilege endpoints to admin while keeping Teacher Lab Ops read-only endpoints open', async () => {
    const bak = srv.db.createEncryptedBackup('manual');

    // Teacher MUST be forbidden (403) on all 5 high-privilege endpoints
    expect(
      (
        await srv.app.inject({
          method: 'GET',
          url: '/api/v1/admin/master-key/export',
          headers: { authorization: `Bearer ${teacherToken}` },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await srv.app.inject({
          method: 'GET',
          url: `/api/v1/admin/backups/${encodeURIComponent(bak.filename)}/download`,
          headers: { authorization: `Bearer ${teacherToken}` },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/admin/backups/restore',
          headers: { authorization: `Bearer ${teacherToken}` },
          payload: { filename: bak.filename },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/admin/remote-support',
          headers: { authorization: `Bearer ${teacherToken}` },
          payload: { enabled: true },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await srv.app.inject({
          method: 'DELETE',
          url: '/api/v1/admin/students/20230207',
          headers: { authorization: `Bearer ${teacherToken}` },
        })
      ).statusCode,
    ).toBe(403);

    // Teacher MUST still access TeacherLabOpsTab read-only endpoints (200)
    for (const url of [
      '/api/v1/admin/seats',
      '/api/v1/admin/students/search',
      '/api/v1/admin/backups',
      '/api/v1/admin/metrics',
      '/api/v1/admin/logs',
      '/api/v1/license/status',
    ]) {
      const res = await srv.app.inject({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      expect(res.statusCode, `Expected teacher access on ${url}`).toBe(200);
    }
  });

  it('P0-CMD-4: blocks lab-policy-kit command injection, sanitizes Content-Disposition, and hardens CSV formula escaping', async () => {
    for (const badUrl of [
      'http://192.168.1.10:8780&calc.exe',
      'http://192.168.1.10:8780/"&whoami',
      'javascript:alert(1)',
      'http://user:pass@192.168.1.10:8780',
      'http://192.168.1.10:8780/?a=1',
    ]) {
      expect(validateLabPolicyServerUrl(badUrl).ok, `validateLabPolicyServerUrl(${badUrl})`).toBe(false);
      const r = await srv.app.inject({
        method: 'GET',
        url: `/api/v1/admin/lab-policy-kit?server_url=${encodeURIComponent(badUrl)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(r.statusCode, `lab-policy-kit should reject ${badUrl}`).toBe(400);
    }

    const zipBuf = await buildLabPolicyKitZip({
      serverUrl: 'http://192.168.10.10:8780',
      schoolName: '实验小学&calc|whoami%PATH%`$(id)"<tag>',
      venueName: "机房1'!^$test\r\nmalicious",
      files: {
        'kiosk-shell-launcher.xml': '<Shell Url="__YQ_SERVER_URL__" School="__YQ_SCHOOL_NAME__" />',
      },
    });
    const zip = await JSZip.loadAsync(zipBuf);
    const cmdText = await zip.file('1-管理员右键运行-启用系统策略.cmd')!.async('string');
    const schoolLine = cmdText.split(/\r?\n/).find((l) => l.includes('机房系统级策略部署')) ?? '';
    expect(schoolLine).toBeTruthy();
    expect(schoolLine).not.toMatch(/[&|<>^%"'!$`]/);
    expect(cmdText).not.toContain('&calc');
    expect(cmdText).not.toContain('%PATH%');
    expect(cmdText).not.toContain('\nmalicious');
    const xmlText = await zip.file('kiosk-shell-launcher.xml')!.async('string');
    expect(xmlText).toContain('http://192.168.10.10:8780');
    expect(xmlText).not.toContain('<tag>');

    // Content-Disposition sanitization
    const cd = buildContentDisposition('evil\r\n"../../grades;测试.csv');
    expect(cd).not.toContain('\r');
    expect(cd).not.toContain('\n');
    expect(cd).toContain("filename*=UTF-8''");

    // CSV formula escaping (including leading \n, \r, \t, and leading spaces before =+-@)
    expect(escapeCsvCell('  =SUM(A1:A10)').startsWith("'")).toBe(true);
    expect(escapeCsvCell('\n=CMD|calc')).toBe(`"'\n=CMD|calc"`);
    expect(escapeCsvCell('\r+2+3')).toBe(`"'\r+2+3"`);
    expect(escapeCsvCell('\t@HYPERLINK()')).toBe("'\t@HYPERLINK()");
    expect(escapeCsvCell('-cmd|calc')).toBe("'-cmd|calc");
    expect(escapeCsvCell('-1')).toBe('-1');
    expect(escapeCsvCell('-3.14')).toBe('-3.14');
    expect(escapeCsvCell('-')).toBe('-');
  });

  it('P1 Curriculum/Resources: enforces pack auth, strips answer keys for unauthenticated callers, bounds replayCache, validates lesson-plan copy & override scene packs', async () => {
    // Unpurchased pack unit -> 403 E403
    const lockedRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/resources/units/PARK-01',
    });
    expect(lockedRes.statusCode).toBe(403);
    expect(lockedRes.json().code).toBe('E403');

    // Authorized unit without auth -> 200, stripped reference_program / teacher_guide_md / slide_outline
    const unauthRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/resources/units/BASE-XQ-03',
    });
    expect(unauthRes.statusCode).toBe(200);
    const unauthJson = unauthRes.json();
    expect(unauthJson.reference_program).toBeUndefined();
    expect(unauthJson.teacher_guide_md).toBeUndefined();
    expect(unauthJson.slide_outline).toBeUndefined();

    // Authorized unit WITH teacher Bearer token -> includes reference_program / teacher_guide_md / slide_outline
    const authRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/resources/units/BASE-XQ-03',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(authRes.statusCode).toBe(200);
    expect(authRes.json().reference_program).toBeDefined();
    expect(authRes.json().teacher_guide_md).toBeTruthy();
    expect(Array.isArray(authRes.json().slide_outline)).toBe(true);

    // Unknown scene_id -> 404 and replayCache must NOT cache unknown scene IDs
    const cacheSizeBefore = getReplayCacheSize();
    expect(getTrainedReplay('BASE-XQ-03', 'ATTACK-UNKNOWN-SCENE-1')).toBeNull();
    expect(getTrainedReplay('BASE-XQ-03', 'ATTACK-UNKNOWN-SCENE-2')).toBeNull();
    expect(getReplayCacheSize()).toBe(cacheSizeBefore);
    const badSceneRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/resources/units/BASE-XQ-03?scene_id=ATTACK-UNKNOWN-SCENE',
    });
    expect(badSceneRes.statusCode).toBe(404);

    // POST /api/v1/lesson-plans rejects unlicensed override_scene_id (SCN-CAMPUS-CUSTOM-01)
    const badOverridePlan = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        class_id: 'cls_3_2',
        title: '未授权场景测试',
        units: [
          {
            unit_id: 'BASE-XQ-03',
            level: 2,
            allowed_blocks: ['start_task', 'goto'],
            open_params: [],
            override_scene_id: 'SCN-CAMPUS-CUSTOM-01',
          },
        ],
      },
    });
    expect(badOverridePlan.statusCode).toBe(403);
    expect(badOverridePlan.json().code).toBe('E402');

    // POST /api/v1/lesson-plans/:id/copy returns 404 on non-existent target_class_id
    const badCopy = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans/plan_xq_lesson2/copy',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { target_class_id: 'cls_does_not_exist' },
    });
    expect(badCopy.statusCode).toBe(404);
  });

  it('P1 Auth: enforces pre-setup OTP lockout, post-setup admin Bearer check, and immediate token_version revocation', async () => {
    // 1. Pre-setup OTP lockout test on fresh server
    const freshDir = makeTmpDir('yq-wave2a-otp-');
    const freshSrv = await createArenaServer({ dataDir: freshDir, freshInstall: true });
    try {
      for (let i = 1; i <= 4; i++) {
        const r = await freshSrv.app.inject({
          method: 'POST',
          url: '/api/v1/admin/setup-wizard',
          payload: {
            initial_password: `WRONG-OTP-${i}`,
            school_name: 'Test',
            venue_name: 'Lab',
          },
        });
        expect(r.statusCode).toBe(401);
      }
      const r5 = await freshSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: 'WRONG-OTP-5',
          school_name: 'Test',
          venue_name: 'Lab',
        },
      });
      expect(r5.statusCode).toBe(423);

      // Even the CORRECT OTP must be rejected while locked_until is active!
      const lockedCorrect = await freshSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: 'YQ-INIT-2027',
          school_name: 'Test',
          venue_name: 'Lab',
        },
      });
      expect(lockedCorrect.statusCode).toBe(423);
    } finally {
      await freshSrv.app.close().catch(() => {});
      freshSrv.db.db.close();
      fs.rmSync(freshDir, { recursive: true, force: true });
    }

    // 2. Post-setup setup-wizard requires valid admin Bearer token (401 unauthenticated, 403 non-admin)
    const unauthPostSetup = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/setup-wizard',
      payload: {
        initial_password: 'admin123',
        school_name: 'Hijack School',
        venue_name: 'Lab',
      },
    });
    expect(unauthPostSetup.statusCode).toBe(401);

    const teacherPostSetup = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/setup-wizard',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        initial_password: 'admin123',
        school_name: 'Hijack School',
        venue_name: 'Lab',
      },
    });
    expect(teacherPostSetup.statusCode).toBe(403);

    // 3. Token revocation on admin reset_password & disable (HTTP + WS)
    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_full_expansion_40seats.yqlic.json' },
    });
    const mk = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/teachers',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'revoke_teacher', display_name: '吊销测试老师', password: 'initialPass1' },
    });
    expect(mk.statusCode).toBe(200);
    const revUid = mk.json().uid as string;

    const revLogin1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'revoke_teacher', password: 'initialPass1', role: 'teacher' },
    });
    const revTok1 = revLogin1.json().token as string;
    expect(
      (
        await srv.app.inject({
          method: 'GET',
          url: '/api/v1/classes',
          headers: { authorization: `Bearer ${revTok1}` },
        })
      ).statusCode,
    ).toBe(200);

    // Admin resets password -> revTok1 immediately revoked for both HTTP and WS
    await srv.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/teachers/${revUid}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reset_password: 'resetPass2' },
    });
    expect(
      (
        await srv.app.inject({
          method: 'GET',
          url: '/api/v1/classes',
          headers: { authorization: `Bearer ${revTok1}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=teacher&token=${encodeURIComponent(revTok1)}`)).toBe(1008);

    // Re-login gets new tv; disabling & re-enabling still keeps old token revoked
    const revLogin2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'revoke_teacher', password: 'resetPass2', role: 'teacher' },
    });
    const revTok2 = revLogin2.json().token as string;
    await srv.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/teachers/${revUid}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { active: false },
    });
    await srv.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/teachers/${revUid}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { active: true },
    });
    expect(
      (
        await srv.app.inject({
          method: 'GET',
          url: '/api/v1/classes',
          headers: { authorization: `Bearer ${revTok2}` },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('P1 Student Security: IP-keyed classCodeFailures, discovery redacts class_code, claim_token enforcement, force_reclaim guard, seat clamping, and XFF trust check', async () => {
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    expect(startRes.statusCode).toBe(200);
    const { session_id: sessionId, class_code: classCode } = startRes.json() as { session_id: string; class_code: string };

    // 1. Discovery omits class_code when unauthenticated, includes it when teacher-authenticated
    const discUnauth = (await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
    expect(discUnauth.active_session.has_class_code).toBe(true);
    expect(discUnauth.active_session.class_code).toBeUndefined();

    const discTeacher = (
      await srv.app.inject({
        method: 'GET',
        url: '/api/v1/discovery',
        headers: { authorization: `Bearer ${teacherToken}` },
      })
    ).json();
    expect(discTeacher.active_session.class_code).toBe(classCode);

    // 2. Seat clamping: seat_no > seatCapacity (40) rejected with 400 E105 even when room is empty
    const outOfRange = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 41, class_code: classCode },
    });
    expect(outOfRange.statusCode).toBe(400);
    expect(outOfRange.json().code).toBe('E105');

    // 3. Unregistered PC cannot join or force_reclaim without class_code
    const noCodeReclaim = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, force_reclaim: true },
    });
    expect(noCodeReclaim.statusCode).toBe(403);
    expect(noCodeReclaim.json().code).toBe('E103');

    // 4. Legitimate join issues claim_token; missing/wrong claim_token rejected with 403 on works/runs/help/quiz & 1008 on WS
    const join7 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode },
    });
    expect(join7.statusCode).toBe(200);
    const claimTok7 = join7.json().claim_token as string;
    const unitId = join7.json().task.unit_id as string;

    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/works',
          payload: { session_id: sessionId, seat_no: 7, unit_id: unitId, program: join7.json().initial_program, params: {} },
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
            seat_no: 7,
            claim_token: 'wrong_token',
            unit_id: unitId,
            program: join7.json().initial_program,
            params: {},
            seed: 1,
            duration_s: 10,
            outcome: 'incomplete',
            error_code: 'E206',
            auto_score: 0,
            collision_pos: null,
          },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          payload: { session_id: sessionId, seat_no: 7, active: true },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/quiz',
          payload: { session_id: sessionId, seat_no: 7, unit_id: unitId, answers: { '0': 0 } },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      await expectWsRejected(`${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7`),
    ).toBe(1008);
    expect(
      await expectWsRejected(
        `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=wrong`,
      ),
    ).toBe(1008);

    // Valid claim_token succeeds
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          payload: { session_id: sessionId, seat_no: 7, claim_token: claimTok7, active: true },
        })
      ).statusCode,
    ).toBe(200);

    // 5. Rotating client_id does NOT bypass IP-based classCodeFailures lockout
    for (let i = 1; i <= 4; i++) {
      const r = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 1, class_code: '0000', client_id: `rotating_id_${i}` },
      });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('E103');
    }
    const lockedByIp = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 1, class_code: '0000', client_id: 'rotating_id_5' },
    });
    expect(lockedByIp.statusCode).toBe(429);
    expect(lockedByIp.json().code).toBe('E106');

    // 6. Spoofed X-Forwarded-For is ignored when YQ_TRUST_PROXY != '1'
    const xffSpoof = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      headers: { 'x-forwarded-for': '192.168.10.107' },
      payload: {},
    });
    expect(xffSpoof.statusCode).toBe(200);
    expect(xffSpoof.json().registered).toBe(false);
    expect(xffSpoof.json().client_ip).toBe('127.0.0.1');

    // End session to clean up lock state
    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });
  });

  it('P1 Cloud Lockdown: blocks resume & dispatch_unit with 403 E410 when cloudControl is locked', async () => {
    // Persist cloud lockdown state on a fresh server instance to verify control route enforcement
    const lockDir = makeTmpDir('yq-wave2a-lockdown-');
    const lockSrv = await createArenaServer({ dataDir: lockDir, freshInstall: false });
    try {
      const tTok = (
        await lockSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
        })
      ).json().token as string;
      const startRes = await lockSrv.app.inject({
        method: 'POST',
        url: '/api/v1/sessions/start',
        headers: { authorization: `Bearer ${tTok}` },
        payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
      });
      const sesId = startRes.json().session_id as string;

      // Persist locked state and reboot server so cloudControl initializes with locked=true
      lockSrv.db.savePersistedCloudPolicy({
        registered: true,
        locked: true,
        lock_reason: '总部远程暂停服务测试',
        announcement: null,
        synced_at: new Date().toISOString(),
        last_command_ack: null,
      });
      await lockSrv.app.close();
      lockSrv.db.db.close();

      const lockSrv2 = await createArenaServer({ dataDir: lockDir, freshInstall: false });
      try {
        const tTok2 = (
          await lockSrv2.app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
          })
        ).json().token as string;

        const resumeRes = await lockSrv2.app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${sesId}/control`,
          headers: { authorization: `Bearer ${tTok2}` },
          payload: { action: 'resume' },
        });
        expect(resumeRes.statusCode).toBe(403);
        expect(resumeRes.json().code).toBe('E410');

        const dispatchRes = await lockSrv2.app.inject({
          method: 'POST',
          url: `/api/v1/sessions/${sesId}/control`,
          headers: { authorization: `Bearer ${tTok2}` },
          payload: { action: 'dispatch_unit', unit_index: 1 },
        });
        expect(dispatchRes.statusCode).toBe(403);
        expect(dispatchRes.json().code).toBe('E410');
      } finally {
        await lockSrv2.app.close().catch(() => {});
        lockSrv2.db.db.close();
      }
    } finally {
      fs.rmSync(lockDir, { recursive: true, force: true });
    }
  });

  it('P2: metering guard last_entry_hash & negative grace window, backup filename/foreign_keys, privacy afterschool_attendance delete, per-unit help_count, machine-id override, telemetry cap & CORS allowlist', async () => {
    // 1. machine-id ignores YQ_SERVER_SERIAL in productionMode
    const prevSer = process.env.YQ_SERVER_SERIAL;
    try {
      process.env.YQ_SERVER_SERIAL = 'YQSRV-FAKE-OVERRIDE';
      expect(getMachineServerSerial(tmpDir, false)).toBe('YQSRV-FAKE-OVERRIDE');
      expect(getMachineServerSerial(tmpDir, true)).not.toBe('YQSRV-FAKE-OVERRIDE');
    } finally {
      if (prevSer === undefined) delete process.env.YQ_SERVER_SERIAL;
      else process.env.YQ_SERVER_SERIAL = prevSer;
    }

    // 2. CORS allowlist
    expect(isAllowedCorsOrigin(undefined)).toBe(true);
    expect(isAllowedCorsOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedCorsOrigin('http://127.0.0.1:8780')).toBe(true);
    expect(isAllowedCorsOrigin('tauri://localhost')).toBe(true);
    expect(isAllowedCorsOrigin('https://tauri.localhost')).toBe(true);
    expect(isAllowedCorsOrigin('http://192.168.10.22:8780')).toBe(true);
    expect(isAllowedCorsOrigin('http://10.20.30.40:8780')).toBe(true);
    expect(isAllowedCorsOrigin('http://172.16.1.1:8780')).toBe(true);
    expect(isAllowedCorsOrigin('https://evil.example.com')).toBe(false);
    expect(isAllowedCorsOrigin('http://172.32.0.1:8780')).toBe(false);

    const corsBad = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/discovery',
      headers: { origin: 'https://evil.example.com' },
    });
    expect(corsBad.headers['access-control-allow-origin']).toBeUndefined();

    const corsGood = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/discovery',
      headers: { origin: 'http://192.168.10.5:8780' },
    });
    expect(corsGood.headers['access-control-allow-origin']).toBe('http://192.168.10.5:8780');

    // 3. Telemetry payload validation & size cap
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/telemetry',
          payload: { seat_no: 7, event_type: 'scene_load', value_num: 1200, detail: 'ok' },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/telemetry',
          payload: { event_type: 'ok', detail: 'x'.repeat(1000) },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/telemetry',
          payload: { event_type: 'bad event with spaces!!', extra_field: 123 },
        })
      ).statusCode,
    ).toBe(400);

    // 4. Backup filename validation & restore PRAGMA foreign_keys = ON
    expect(isSafeBackupFilename('yq_arena_manual_2026.yqbak')).toBe(true);
    expect(isSafeBackupFilename('../arena_edu.sqlite')).toBe(false);
    expect(isSafeBackupFilename('sub/file.yqbak')).toBe(false);
    expect(isSafeBackupFilename('sub\\file.yqbak')).toBe(false);
    expect(isSafeBackupFilename('.hidden.yqbak')).toBe(false);
    expect(isSafeBackupFilename('file.sqlite')).toBe(false);

    const badRestoreName = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/backups/restore',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { filename: '../arena_edu.sqlite' },
    });
    expect(badRestoreName.statusCode).toBe(400);

    const bak = srv.db.createEncryptedBackup('manual');
    srv.db.restoreFromEncryptedBackup(fs.readFileSync(bak.filePath));
    const fk = srv.db.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(fk.foreign_keys).toBe(1);

    // 5. deleteStudentCompletely removes afterschool_attendance and logs real actor
    srv.db.db
      .prepare('INSERT INTO afterschool_attendance (class_id, student_no, session_id, credited, created_at) VALUES (?, ?, ?, 0, ?)')
      .run('cls_3_2', '20230201', 'ses_att_1', new Date().toISOString());
    const delRes = srv.db.deleteStudentCompletely('20230201', 'sec_auditor', 'admin');
    expect(delRes.deleted).toBe(true);
    expect(
      srv.db.db.prepare('SELECT 1 FROM afterschool_attendance WHERE student_no = ?').get('20230201'),
    ).toBeUndefined();
    const lastAudit = srv.db.db
      .prepare("SELECT actor FROM audit_logs WHERE action = 'delete_student' ORDER BY id DESC LIMIT 1")
      .get() as { actor: string };
    expect(lastAudit.actor).toBe('sec_auditor');

    // 6. Per-unit help_count in /api/v1/exports/grades (not duplicating total_helps across units)
    srv.db.db
      .prepare('INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, unit_id, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('hlp_unit_check_1', 'ses_live_01', 7, JSON.stringify(['20230207']), 'BASE-XQ-03', new Date().toISOString(), 'resolved');
    const gradesCsv = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/exports/grades?class_id=cls_3_2&format=csv',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(gradesCsv.statusCode).toBe(200);
    expect(gradesCsv.headers['content-disposition']).toContain('filename="grades_cls_3_2.csv"');
    const lines = gradesCsv.body.replace(/^\uFEFF/, '').split(/\r?\n/);
    const rowXq01 = lines.find((l) => l.startsWith('20230207,') && l.includes(',BASE-XQ-01,'));
    const rowXq03 = lines.find((l) => l.startsWith('20230207,') && l.includes(',BASE-XQ-03,'));
    expect(rowXq01).toBeDefined();
    expect(rowXq03).toBeDefined();
    // Column 6 (0-indexed) is help_count: BASE-XQ-01 had 0 unit helps, BASE-XQ-03 had >=1 unit help
    expect(Number(rowXq01!.split(',')[6])).toBe(0);
    expect(Number(rowXq03!.split(',')[6])).toBeGreaterThanOrEqual(1);

    // 7. Metering: negative elapsedMs blocked on grace refund & last_entry_hash mismatch detected
    const mDir = makeTmpDir('yq-wave2a-meter-');
    const mSrv = await createArenaServer({ dataDir: mDir, freshInstall: false });
    try {
      const mAdmin = (
        await mSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token as string;
      await mSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: { sample_filename: 'license_edu_y1_metered_45seats.yqlic.json' },
      });
      await mSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: { sample_filename: 'voucher_500pts.yqvoucher.json' },
      });

      // Future started_at -> negative elapsedMs -> refundStudyTourGraceSeat MUST return false
      const futureIso = new Date(Date.now() + 3600_000).toISOString();
      mSrv.db.db
        .prepare(
          `INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, billing_mode, started_at)
           VALUES ('ses_future_grace', 'cls_3_2', 'plan_xq_lesson2', 't', '[]', '8888', 0, 0, 'active', 'study_tour', ?)`,
        )
        .run(futureIso);
      const ded = mSrv.db.deductStudyTourSeat('ses_future_grace', 'cls_3_2', 1, 'S1');
      expect(ded.ok).toBe(true);
      expect(mSrv.db.refundStudyTourGraceSeat('ses_future_grace', 'cls_3_2', 1)).toBe(false);

      // Incremental backward clock check: last_monotonic_ts must NOT decrease
      const beforeMono = mSrv.db.getConfig().last_monotonic_ts!;
      const fiveMinAgo = new Date(Date.parse(beforeMono) - 5 * 60 * 1000);
      expect(mSrv.db.checkAndTouchMonotonicClock(fiveMinAgo).ok).toBe(true);
      expect(mSrv.db.getConfig().last_monotonic_ts).toBe(beforeMono);
      // Another 6 min backward from original high-water (11 min total behind high-water) -> E408!
      const elevenMinAgo = new Date(Date.parse(beforeMono) - 11 * 60 * 1000);
      const rollbackCheck = mSrv.db.checkAndTouchMonotonicClock(elevenMinAgo);
      expect(rollbackCheck.ok).toBe(false);
      if (!rollbackCheck.ok) expect(rollbackCheck.code).toBe('E408');
    } finally {
      await mSrv.app.close().catch(() => {});
      mSrv.db.db.close();
      fs.rmSync(mDir, { recursive: true, force: true });
    }

    // 8. Metering sentinel last_entry_hash mismatch detection (forked ledger with same max_ledger_id)
    const mDir2 = makeTmpDir('yq-wave2a-meter-hash-');
    const mSrv2 = await createArenaServer({ dataDir: mDir2, freshInstall: false });
    try {
      const mAdmin = (
        await mSrv2.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token as string;
      await mSrv2.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: { sample_filename: 'license_edu_y1_metered_45seats.yqlic.json' },
      });
      await mSrv2.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: { sample_filename: 'voucher_500pts.yqvoucher.json' },
      });
      // Save guard file with a validly signed state pointing to a different last_entry_hash at max_ledger_id=1
      const guardRaw = JSON.parse(fs.readFileSync(mSrv2.db.meterGuardPath, 'utf8')) as {
        state: { server_serial: string; voucher_count: number; max_ledger_id: number; last_entry_hash: string; last_ts: string };
        sig: string;
      };
      const forkedState = { ...guardRaw.state, last_entry_hash: 'deadbeef'.repeat(8) };
      const forkedSig = crypto
        .createHmac('sha256', Buffer.from(mSrv2.db.getConfig().master_key_hex, 'hex'))
        .update(JSON.stringify(Object.fromEntries(Object.entries(forkedState).sort(([a], [b]) => a.localeCompare(b)))))
        .digest('hex');
      fs.writeFileSync(mSrv2.db.meterGuardPath, JSON.stringify({ state: forkedState, sig: forkedSig }));
      const forkCheck = mSrv2.db.checkAndTouchMonotonicClock();
      expect(forkCheck.ok).toBe(false);
      if (!forkCheck.ok) expect(forkCheck.code).toBe('E408');
    } finally {
      await mSrv2.app.close().catch(() => {});
      mSrv2.db.db.close();
      fs.rmSync(mDir2, { recursive: true, force: true });
    }
  });
});
