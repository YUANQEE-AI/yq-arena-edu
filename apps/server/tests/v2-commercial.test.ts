import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_VERSION, programToPythonLines } from '@yq-edu/shared';
import { ALL_UNITS, getUnitBundle, SEMESTER_PLAN_TEMPLATES } from '@yq-edu/curriculum';
import { createArenaServer, type ServerBundle } from '../src/app.js';
import { ensureVendorKeyPair, signLicensePayload } from '../src/crypto.js';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function collectFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe('PRD V2.0 / V2.3 Commercial Upgrade, 45-Seat Concurrency, Metering, Showcase & Redline', () => {
  let tmpDir: string;
  let backupDir: string;
  let srv: ServerBundle;
  let teacherToken: string;
  let adminToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-v2-commercial-');
    backupDir = makeTmpDir('yq-v2-backup-');
    srv = await createArenaServer({ dataDir: tmpDir, backupDir, freshInstall: false });

    const tLogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
    });
    expect(tLogin.statusCode).toBe(200);
    teacherToken = tLogin.json().token;

    const aLogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'admin123', role: 'admin' },
    });
    expect(aLogin.statusCode).toBe(200);
    adminToken = aLogin.json().token;
  });

  afterAll(async () => {
    await srv.app.close();
    srv.db.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });
  });

  it('1. 45-seat parallel concurrency stress test + X-App-Version + /api/v1/showcase/live KPIs', async () => {
    const disc = await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' });
    expect(disc.statusCode).toBe(200);
    expect(disc.headers['x-app-version']).toBe(APP_VERSION);
    expect(disc.json().seat_capacity).toBe(45);
    expect(disc.json().product_name).toBe('YQ Arena 具身智能教育实训平台');

    const clsRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/classes',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { name: '四年级（8）班 45席压测', grade: '四年级', is_batch: true },
    });
    const classId = clsRes.json().class_id as string;

    const planRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        class_id: classId,
        title: '45席整班实训压测课',
        units: [{ unit_id: 'BASE-XQ-03', level: 2, allowed_blocks: ['start_task', 'goto', 'photo', 'back_to_start'], open_params: ['speed'], enable_python_view: true }],
      },
    });
    const planId = planRes.json().plan_id as string;

    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: classId, plan_id: planId },
    });
    expect(startRes.statusCode).toBe(200);
    const { session_id: sessionId, class_code: classCode } = startRes.json() as { session_id: string; class_code: string };

    // 45 seats parallel join stress
    const joinStart = Date.now();
    const joinResults = await Promise.all(
      Array.from({ length: 45 }, (_, idx) =>
        srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/join',
          payload: { seat_no: idx + 1, class_code: classCode, client_id: `stress_c_${idx + 1}` },
        }),
      ),
    );
    const joinElapsedMs = Date.now() - joinStart;
    const claimTokens: string[] = [];
    for (let i = 0; i < 45; i++) {
      expect(joinResults[i].statusCode, `seat ${i + 1}`).toBe(200);
      claimTokens.push(joinResults[i].json().claim_token as string);
    }
    expect(joinElapsedMs).toBeLessThan(5000);

    // 46th seat rejected with E104
    const s46 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 46, class_code: classCode, client_id: 'stress_c_46' },
    });
    expect(s46.statusCode).toBe(403);
    expect(s46.json().code).toBe('E104');

    // Submit 45 concurrent run records (10 completed, 35 incomplete)
    const xq03 = getUnitBundle('BASE-XQ-03')!;
    const runResults = await Promise.all(
      Array.from({ length: 45 }, (_, idx) => {
        const seatNo = idx + 1;
        const done = seatNo <= 10;
        return srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/runs',
          payload: {
            session_id: sessionId,
            seat_no: seatNo,
            claim_token: claimTokens[idx],
            unit_id: 'BASE-XQ-03',
            program: done ? xq03.referenceProgram : xq03.initialProgram,
            params: { speed: 0.5, safety_distance: 0.5 },
            seed: 42,
            duration_s: done ? 30 + seatNo : 22,
            outcome: done ? 'completed' : 'incomplete',
            error_code: done ? 'E200' : 'E206',
            auto_score: done ? 95 : 40,
            photos_count: done ? 3 : 0,
            events: [],
          },
        });
      }),
    );
    for (const r of runResults) expect(r.statusCode).toBe(200);

    // Check /api/v1/showcase/live KPIs & featured runs
    const t0 = Date.now();
    const showcase = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/showcase/live',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(showcase.statusCode).toBe(200);
    expect(Date.now() - t0).toBeLessThan(1000);
    const sc = showcase.json();
    expect(sc.seat_capacity).toBe(45);
    expect(sc.seats).toHaveLength(45);
    expect(sc.kpis.completed_count).toBe(10);
    expect(sc.kpis.fastest_duration_s).toBe(31);
    expect(sc.kpis.fastest_seat_no).toBe(1);
    expect(sc.featured_runs.length).toBe(10);

    // Clean up stress session/batch
    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/end`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    await srv.app.inject({
      method: 'DELETE',
      url: `/api/v1/batches/${classId}/purge`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
  });

  it('2. Three-tier zero-MAC browser seat identification (Fixed IP -> Lab Claim Mode -> Fallback)', async () => {
    // Tier 1: Batch fixed IP generation for 45 seats
    const batch = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/seats/batch-ip',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ip_prefix: '192.168.55.', start_host: 101, count: 45 },
    });
    expect(batch.statusCode).toBe(200);
    expect(batch.json().count).toBe(45);

    const idByIp = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { ip_address: '192.168.55.112' },
    });
    expect(idByIp.statusCode).toBe(200);
    expect(idByIp.json().registered).toBe(true);
    expect(idByIp.json().seat_no).toBe(12);
    expect(idByIp.json().matched_by).toBe('ip');

    // Tier 2: Lab Seat-Claim Mode (browser device_token)
    const claimBlocked = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/claim',
      payload: { seat_no: 33, device_token: 'bdev_chrome_33' },
    });
    expect(claimBlocked.statusCode).toBe(403);

    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/lab-claim-mode',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true },
    });

    const claimOk = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/claim',
      payload: { seat_no: 33, device_token: 'bdev_chrome_33' },
    });
    expect(claimOk.statusCode).toBe(200);
    expect(claimOk.json().seat_no).toBe(33);
    const issuedDeviceToken = claimOk.json().device_token as string;
    expect(issuedDeviceToken).toMatch(/^dev_[0-9a-f]{48}$/);
    expect(issuedDeviceToken).not.toBe('bdev_chrome_33');

    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/lab-claim-mode',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: false },
    });

    const idByBrowser = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { device_token: issuedDeviceToken },
    });
    expect(idByBrowser.statusCode).toBe(200);
    expect(idByBrowser.json().registered).toBe(true);
    expect(idByBrowser.json().seat_no).toBe(33);
    expect(idByBrowser.json().matched_by).toBe('browser');

    // Tier 3: Fallback unknown browser gets seat_capacity=45 & occupied_seats
    const fallback = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { device_token: 'bdev_unknown_999' },
    });
    expect(fallback.statusCode).toBe(200);
    expect(fallback.json().registered).toBe(false);
    expect(fallback.json().seat_capacity).toBe(45);
    expect(Array.isArray(fallback.json().occupied_seats)).toBe(true);
  });

  it('3. Subscription expiry read-only lock (E405), DEMO-KIT watermark & quick-switch, and region guard (E409)', async () => {
    // Non-demo license blocks /api/v1/demo-kit/units
    const nonDemo = await srv.app.inject({ method: 'GET', url: '/api/v1/demo-kit/units' });
    expect(nonDemo.statusCode).toBe(403);

    // Import EDU-S1 active (20 days remaining -> expiring_soon=true)
    const impActive = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_edu_s1_subscription_active.yqlic.json' },
    });
    expect(impActive.statusCode).toBe(200);
    const discS1 = (await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
    expect(discS1.license_type).toBe('subscription');
    expect(discS1.expiring_soon).toBe(true);
    expect(discS1.license_expired).toBe(false);

    // Import EDU-S1 expired -> E405 blocks start/join, preserves read-only grades/portfolio/records!
    const impExpired = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_edu_s1_subscription_expired.yqlic.json' },
    });
    expect(impExpired.statusCode).toBe(200);

    const startBlocked = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    expect(startBlocked.statusCode).toBe(403);
    expect(startBlocked.json().code).toBe('E405');

    const joinBlocked = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: '2027', client_id: 'exp_test' },
    });
    expect(joinBlocked.statusCode).toBe(403);
    expect(joinBlocked.json().code).toBe('E405');

    // Read-only historical archive viewing & export STILL WORK!
    const gradesReadOnly = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/exports/grades?class_id=cls_3_2&format=csv',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(gradesReadOnly.statusCode).toBe(200);

    const portfolioReadOnly = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/portfolios/20230207',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(portfolioReadOnly.statusCode).toBe(200);

    const recordsReadOnly = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/records',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(recordsReadOnly.statusCode).toBe(200);

    // Import DEMO-KIT 90-day license -> enables watermark & 48-unit quick-switch + reference program
    const impDemo = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_demo_kit_90d.yqlic.json' },
    });
    expect(impDemo.statusCode).toBe(200);
    const discDemo = (await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
    expect(discDemo.license_type).toBe('demo');
    expect(discDemo.watermark_text).toContain('演示专用');

    const demoUnits = await srv.app.inject({ method: 'GET', url: '/api/v1/demo-kit/units' });
    expect(demoUnits.statusCode).toBe(200);
    expect(demoUnits.json().units).toHaveLength(48);

    const demoDetail = await srv.app.inject({ method: 'GET', url: '/api/v1/demo-kit/units/BASE-XQ-03' });
    expect(demoDetail.statusCode).toBe(200);
    expect(demoDetail.json().reference_program.blocks.length).toBeGreaterThan(2);

    // Region / country guard E409: US license rejected on CN server
    const kp = ensureVendorKeyPair(srv.db.vendorKeyDir, srv.db.publicKeyPath);
    const foreignLic = signLicensePayload(
      {
        license_id: 'OVERSEAS-US-001',
        school_name: 'Overseas Academy',
        venue_name: 'Lab 1',
        server_serial: srv.db.getConfig().server_serial,
        tier: 'maker_classroom',
        tier_label: 'Overseas 45-Seat',
        modes: ['guided'],
        student_seats: 45,
        teacher_accounts: 3,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: 'Base' }],
        service_start_date: '2026-09-01',
        service_end_date: '2027-08-31',
        issued_at: new Date().toISOString(),
        license_type: 'perpetual',
        country_code: 'US',
        locale: 'en-US',
      },
      kp.privateKeyPem,
    );
    const regionRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: foreignLic,
    });
    expect(regionRes.statusCode).toBe(400);
    expect(regionRes.json().code).toBe('E409');

    // Restore EDU-H1 45-seat license -> 1-second restore
    const restoreH1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_edu_h1_45seats.yqlic.json' },
    });
    expect(restoreH1.statusCode).toBe(200);
  });

  it('4. EDU-Y1 offline voucher recharge, anti-replay (E407), zero-balance lock (E406), dual deduction (study_tour & 430), and anti-tamper (E408)', async () => {
    const meterDir = makeTmpDir('yq-v2-meter-');
    const meterSrv = await createArenaServer({ dataDir: meterDir, freshInstall: false });
    try {
      const mAdminTok = (
        await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token as string;
      const mTeacherTok = (
        await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
        })
      ).json().token as string;

      // Switch to EDU-Y1 metered license
      const impY1 = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${mAdminTok}` },
        payload: { sample_filename: 'license_edu_y1_metered_45seats.yqlic.json' },
      });
      expect(impY1.statusCode).toBe(200);

      // Zero balance -> creating batch blocked with E406
      const blockedBatch = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/classes',
        headers: { authorization: `Bearer ${mTeacherTok}` },
        payload: { name: '零余额研学批次', is_batch: true, billing_mode: 'study_tour' },
      });
      expect(blockedBatch.statusCode).toBe(403);
      expect(blockedBatch.json().code).toBe('E406');

      // Import 500-point offline voucher -> balance = 500
      const v1 = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${mAdminTok}` },
        payload: { sample_filename: 'voucher_500pts.yqvoucher.json' },
      });
      expect(v1.statusCode).toBe(200);
      expect(v1.json().points_added).toBe(500);
      expect(v1.json().balance).toBe(500);

      // Replay same voucher -> blocked with E407!
      const vReplay = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${mAdminTok}` },
        payload: { sample_filename: 'voucher_500pts.yqvoucher.json' },
      });
      expect(vReplay.statusCode).toBe(409);
      expect(vReplay.json().code).toBe('E407');

      // Snapshot encrypted backup right at 500 pts (to test anti-rollback E408 later)
      const bakAt500 = meterSrv.db.createEncryptedBackup('manual');

      // Mode A: Study Tour (1 pt per seat join, no double-charge on rejoin, 10-min grace refund on leave)
      const stCls = (
        await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/classes',
          headers: { authorization: `Bearer ${mTeacherTok}` },
          payload: { name: '研学营第一批', is_batch: true, billing_mode: 'study_tour' },
        })
      ).json().class_id as string;
      const stPlan = (
        await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/lesson-plans',
          headers: { authorization: `Bearer ${mTeacherTok}` },
          payload: {
            class_id: stCls,
            title: '研学体验课',
            units: [{ unit_id: 'BASE-XQ-03', level: 2, allowed_blocks: ['start_task', 'goto'], open_params: [] }],
          },
        })
      ).json().plan_id as string;
      const stSes = (
        await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/sessions/start',
          headers: { authorization: `Bearer ${mTeacherTok}` },
          payload: { class_id: stCls, plan_id: stPlan, billing_mode: 'study_tour' },
        })
      ).json() as { session_id: string; class_code: string };

      const j1 = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 1, class_code: stSes.class_code, client_id: 'tour_s1' },
      });
      expect(j1.statusCode).toBe(200);
      const claimTok = j1.json().claim_token as string;
      expect(meterSrv.db.getMeterState().balance).toBe(499);

      // Rejoin same seat with same claim_token -> idempotent (still 499)
      const j1Again = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 1, class_code: stSes.class_code, client_id: 'tour_s1', claim_token: claimTok },
      });
      expect(j1Again.statusCode).toBe(200);
      expect(meterSrv.db.getMeterState().balance).toBe(499);

      // Leave within 10-min grace window -> refunded back to 500
      const leaveRes = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/student/leave',
        payload: { session_id: stSes.session_id, seat_no: 1, claim_token: claimTok },
      });
      expect(leaveRes.statusCode).toBe(200);
      expect(leaveRes.json().grace_refunded).toBe(true);
      expect(meterSrv.db.getMeterState().balance).toBe(500);

      // Mode B: Public-school 430 after-school club (4 valid lessons = 1 point)
      const clubCls = (
        await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/classes',
          headers: { authorization: `Bearer ${mTeacherTok}` },
          payload: { name: '430 具身社团一班', is_batch: true, billing_mode: 'afterschool_430' },
        })
      ).json().class_id as string;

      for (let lesson = 1; lesson <= 3; lesson++) {
        const chk = await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/metering/430-checkin',
          headers: { authorization: `Bearer ${mTeacherTok}` },
          payload: { class_id: clubCls, session_id: `club_l${lesson}`, student_nos: ['430_STU_01'] },
        });
        expect(chk.statusCode).toBe(200);
        expect(chk.json().total_deducted).toBe(0);
        expect(chk.json().balance).toBe(500);
      }
      meterSrv.db.db.exec(`
        CREATE TRIGGER fail_second_attendance_for_test BEFORE INSERT ON afterschool_attendance
        WHEN NEW.student_no = '430_STU_02'
        BEGIN SELECT RAISE(ABORT, 'failed test write'); END;
      `);
      try {
        const failedCheckin = await meterSrv.app.inject({
          method: 'POST',
          url: '/api/v1/metering/430-checkin',
          headers: { authorization: `Bearer ${mTeacherTok}` },
          payload: { class_id: clubCls, session_id: 'club_l4', student_nos: ['430_STU_01', '430_STU_02'] },
        });
        expect(failedCheckin.statusCode).toBe(500);
        expect(meterSrv.db.getMeterState().balance).toBe(500);
        expect(meterSrv.db.db.prepare("SELECT COUNT(*) AS count FROM afterschool_attendance WHERE session_id = 'club_l4'").get()?.count).toBe(0);
        expect(meterSrv.db.checkAndTouchMonotonicClock().ok).toBe(true);
      } finally {
        meterSrv.db.db.exec('DROP TRIGGER fail_second_attendance_for_test');
      }
      const chk4 = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/metering/430-checkin',
        headers: { authorization: `Bearer ${mTeacherTok}` },
        payload: { class_id: clubCls, session_id: 'club_l4', student_nos: ['430_STU_01'] },
      });
      expect(chk4.statusCode).toBe(200);
      expect(chk4.json().total_deducted).toBe(1);
      expect(chk4.json().balance).toBe(499);

      // Export metering statement (CSV & HTML) and batch certificates
      const stmtCsv = await meterSrv.app.inject({
        method: 'GET',
        url: '/api/v1/exports/metering-statement?format=csv',
        headers: { authorization: `Bearer ${mTeacherTok}` },
      });
      expect(stmtCsv.statusCode).toBe(200);
      expect(stmtCsv.body.startsWith('\uFEFF')).toBe(true);
      expect(stmtCsv.body).toContain('YQV-2027-500P-DEMO01');

      const stmtHtml = await meterSrv.app.inject({
        method: 'GET',
        url: '/api/v1/exports/metering-statement?format=html',
        headers: { authorization: `Bearer ${mAdminTok}` },
      });
      expect(stmtHtml.statusCode).toBe(200);
      expect(stmtHtml.body).toContain('YQ Arena 具身智能教育实训平台');

      const certsHtml = await meterSrv.app.inject({
        method: 'GET',
        url: `/api/v1/exports/certificates?class_id=${stCls}`,
        headers: { authorization: `Bearer ${mTeacherTok}` },
      });
      expect(certsHtml.statusCode).toBe(200);
      expect(certsHtml.body).toContain('具身智能实践结业证书');

      // Anti-tamper E408: restoring old backup after points were consumed is rejected upfront without rolling back balance!
      expect(() => meterSrv.db.restoreFromEncryptedBackup(fs.readFileSync(bakAt500.filePath))).toThrow(/E408/);
      expect(meterSrv.db.getMeterState().balance).toBe(499);

      // Out-of-band sentinel tampering (.meter_guard.json corruption) locks metering with E408!
      fs.writeFileSync(meterSrv.db.meterGuardPath, '{"state":{"tampered":true},"sig":"bad"}', 'utf8');
      const tamperedCheck = meterSrv.db.checkAndTouchMonotonicClock();
      expect(tamperedCheck.ok).toBe(false);
      expect(meterSrv.db.getMeterState().security_locked).toBe(true);

      const lockedBatch = await meterSrv.app.inject({
        method: 'POST',
        url: '/api/v1/classes',
        headers: { authorization: `Bearer ${mTeacherTok}` },
        payload: { name: '篡改回滚后开班', is_batch: true, billing_mode: 'study_tour' },
      });
      expect(lockedBatch.statusCode).toBe(403);
      expect(lockedBatch.json().code).toBe('E408');
    } finally {
      await meterSrv.app.close();
      meterSrv.db.db.close();
      fs.rmSync(meterDir, { recursive: true, force: true });
    }
  });

  it('5. TE-21 curriculum standards, GD 2+1 one-click semester import, syllabus export & ST-15 Python line sync', async () => {
    // All 48 units carry standards, GD 2+1 grade & competition tags
    expect(ALL_UNITS).toHaveLength(48);
    for (const u of ALL_UNITS) {
      expect(u.task.meta.curriculum_standards?.length, u.task.unit_id).toBeGreaterThan(0);
      expect(u.task.meta.gd_2plus1_grade, u.task.unit_id).toBeTruthy();
      expect(u.task.meta.competition_tags?.length, u.task.unit_id).toBeGreaterThan(0);
    }

    // 5 semester templates x 10 lessons (includes junior_high_intro & senior_high virtual lab tracks)
    expect(SEMESTER_PLAN_TEMPLATES).toHaveLength(5);
    const tplRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/curriculum/semester-templates',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(tplRes.statusCode).toBe(200);
    expect(tplRes.json().templates).toHaveLength(5);
    const tplIds = tplRes.json().templates.map((t: { template_id: string }) => t.template_id);
    expect(tplIds).toContain('junior_high_intro');
    expect(tplIds).toContain('senior_high');

    const impRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans/import-semester',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', template_id: 'grade_3_4' },
    });
    expect(impRes.statusCode).toBe(200);
    expect(impRes.json().imported_count).toBe(10);

    const sylDoc = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/exports/syllabus?template_id=grade_3_4&class_id=cls_3_2&format=doc',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(sylDoc.statusCode).toBe(200);
    expect(sylDoc.headers['content-type']).toContain('application/msword');
    expect(sylDoc.body).toContain('YQ Arena 具身智能教育实训平台');
    expect(sylDoc.body).toContain('第 10 课');

    // ST-15 Python line-to-blockId sync
    const xq03 = getUnitBundle('BASE-XQ-03')!;
    const lines = programToPythonLines(xq03.referenceProgram, { speed: 0.5, safety_distance: 0.5 });
    expect(lines.length).toBeGreaterThan(4);
    expect(lines.some((l) => l.blockId !== null && l.line.includes('robot.goto('))).toBe(true);
  });

  it('6. PRD V2.3 Security Wording Redline: zero external Ed25519 or .yqlic.json in UI, shared messages & exports', () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const scanFiles = [
      ...collectFilesRecursive(path.join(repoRoot, 'apps/client/src')),
      path.join(repoRoot, 'apps/client/index.html'),
      ...collectFilesRecursive(path.join(repoRoot, 'packages/shared/src')),
      path.join(repoRoot, 'apps/server/src/exports.ts'),
      path.join(repoRoot, 'deploy/ubuntu/README.md'),
    ];
    expect(scanFiles.length).toBeGreaterThan(15);
    const forbidden = /Ed25519|\.yqlic\.json/i;
    const violations: string[] = [];
    for (const f of scanFiles) {
      if (!fs.existsSync(f)) continue;
      if (/\.(png|jpg|jpeg|woff|woff2|ico|svg)$/i.test(f)) continue;
      const content = fs.readFileSync(f, 'utf8');
      if (forbidden.test(content)) {
        violations.push(path.relative(repoRoot, f));
      }
    }
    expect(violations, `Forbidden wording found in: ${violations.join(', ')}`).toEqual([]);
  });

  it('7. Embodied AI curriculum framework API and structured lesson content across all 48 units', async () => {
    const fwRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/curriculum/framework',
    });
    expect(fwRes.statusCode).toBe(200);
    const fw = fwRes.json().framework;
    expect(fw.theme).toContain('看、想、动');
    expect(fw.fiveDimensions).toHaveLength(5);
    expect(fw.sixTiers).toHaveLength(7);
    expect(fw.sampleLessons).toHaveLength(5);
    expect(fw.pacingModels.guided45.length).toBeGreaterThanOrEqual(4);
    expect(fw.pacingModels.inquiry45.length).toBeGreaterThanOrEqual(4);

    const catRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/curriculum/catalog',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(catRes.statusCode).toBe(200);
    const catBody = catRes.json();
    expect(catBody.framework.fiveDimensions).toHaveLength(5);
    expect(catBody.units).toHaveLength(48);
    expect(ALL_UNITS).toHaveLength(48);
    for (const bundle of ALL_UNITS) {
      const lesson = bundle.task.meta.lesson;
      expect(lesson?.story?.title, `${bundle.task.unit_id} missing story`).toBeTruthy();
      expect(lesson?.loop_breakdown?.see, `${bundle.task.unit_id} missing loop_breakdown`).toBeTruthy();
      expect(lesson?.concepts?.length, `${bundle.task.unit_id} concepts`).toBeGreaterThanOrEqual(2);
      expect(lesson?.predict_prompt?.options?.length, `${bundle.task.unit_id} predict_prompt`).toBeGreaterThanOrEqual(2);
      expect(lesson?.quiz?.length, `${bundle.task.unit_id} quiz`).toBeGreaterThanOrEqual(2);
      expect(lesson?.badge?.name, `${bundle.task.unit_id} badge`).toBeTruthy();
      expect(lesson?.classroom_pacing?.length, `${bundle.task.unit_id} classroom_pacing`).toBeGreaterThanOrEqual(3);
    }
    for (const u of catBody.units) {
      expect(u.module_id, `${u.unit_id} missing module_id`).toBeTruthy();
      expect(u.module_name, `${u.unit_id} missing module_name`).toBeTruthy();
      if (u.authorized) {
        expect(u.lesson?.story?.title, `${u.unit_id} authorized missing story`).toBeTruthy();
        expect(u.lesson?.quiz?.length, `${u.unit_id} authorized quiz`).toBeGreaterThanOrEqual(2);
      } else {
        expect(u.lesson, `${u.unit_id} locked pack should not expose full lesson`).toBeUndefined();
      }
    }
    const coveredModules = new Set(catBody.units.map((u: { module_id: string }) => u.module_id));
    expect(coveredModules.size).toBe(5);
  });

  it('8. Closed-loop integrity: quiz/badge persistence, portfolio reflection, help auto-resolve on return, admin showcase replay & SV-18 quiz purge', async () => {
    // 1. Start a live class on cls_3_2 (seat 7 = 20230207 张同学 & 20230208 李同学)
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    expect(startRes.statusCode).toBe(200);
    const { session_id: sessionId, class_code: classCode } = startRes.json() as { session_id: string; class_code: string };

    // 2. Unregistered browser identify still receives non-PII active_session_id for conflict help-alert closed loop
    const unreg = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/seats/identify',
      payload: { device_token: 'unregistered_loop_check_pc' },
    });
    expect(unreg.statusCode).toBe(200);
    expect(unreg.json().registered).toBe(false);
    expect(unreg.json().active_session_id).toBe(sessionId);

    // 3. Seat 7 joins, submits work, completes principle quiz, and unlocks badge
    const join1 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode, client_id: 'loop_seat7' },
    });
    expect(join1.statusCode).toBe(200);
    const j1 = join1.json();
    const unitId = j1.task.unit_id as string;
    const quizList = j1.task.meta.lesson.quiz as Array<{ answer_index: number }>;
    const expectedBadge = j1.task.meta.lesson.badge.name as string;
    const claimToken = j1.claim_token as string;

    const workRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/works',
      payload: {
        session_id: sessionId,
        seat_no: 7,
        claim_token: claimToken,
        unit_id: unitId,
        program: j1.initial_program,
        params: { speed: 0.5, safety_distance: 0.5 },
        submit: true,
      },
    });
    expect(workRes.statusCode).toBe(200);
    expect(workRes.json().status).toBe('submitted');

    const perfectAnswers: Record<string, number> = {};
    quizList.forEach((q, idx) => {
      perfectAnswers[String(idx)] = q.answer_index;
    });
    const quizRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/quiz',
      payload: { session_id: sessionId, seat_no: 7, claim_token: claimToken, unit_id: unitId, answers: perfectAnswers },
    });
    expect(quizRes.statusCode).toBe(200);
    expect(quizRes.json().quiz_state.passed).toBe(true);
    expect(quizRes.json().quiz_state.badge_name).toBe(expectedBadge);

    // 4. Refresh / rejoin hydrates saved quiz_state & badge
    const join2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode, client_id: 'loop_seat7', claim_token: claimToken },
    });
    expect(join2.statusCode).toBe(200);
    expect(join2.json().quiz_state.passed).toBe(true);
    expect(join2.json().quiz_state.badge_name).toBe(expectedBadge);
    expect(join2.json().quiz_state.answers['0']).toBe(quizList[0].answer_index);

    // 5. Student raises hand asking teacher to return submitted work -> returning work auto-resolves help!
    const helpRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 7, claim_token: claimToken, active: true, unit_id: unitId },
    });
    expect(helpRes.statusCode).toBe(200);

    const activeBeforeReturn = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/sessions/active',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(activeBeforeReturn.json().help_queue.some((h: { seat_no: number }) => h.seat_no === 7)).toBe(true);

    const retRes = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/works/7/return`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { unit_id: unitId },
    });
    expect(retRes.statusCode).toBe(200);

    const activeAfterReturn = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/sessions/active',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(activeAfterReturn.json().help_queue.some((h: { seat_no: number }) => h.seat_no === 7)).toBe(false);

    // 6. Teacher portfolio & printable HTML reflect earned badge and per-unit help_count
    const pfRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/portfolios/20230207',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(pfRes.statusCode).toBe(200);
    const pf = pfRes.json().portfolio;
    expect(pf.earned_badges_count).toBeGreaterThanOrEqual(1);
    expect(pf.earned_badges.some((b: { badge_name: string }) => b.badge_name === expectedBadge)).toBe(true);
    const pfUnit = pf.units.find((u: { unit_id: string }) => u.unit_id === unitId);
    expect(pfUnit.quiz_passed).toBe(true);
    expect(pfUnit.badge_name).toBe(expectedBadge);
    expect(pfUnit.help_count).toBeGreaterThanOrEqual(1);

    const pfHtml = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/exports/portfolio/20230207',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(pfHtml.statusCode).toBe(200);
    expect(pfHtml.body).toContain(expectedBadge);

    // 7. SV-11: Admin is strictly forbidden from student replay (403) & /records (403), while teacher can inspect replay (200)
    const adminReplay = await srv.app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/replay?seat_no=7`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminReplay.statusCode).toBe(403);

    const teacherReplay = await srv.app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/replay?seat_no=7`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(teacherReplay.statusCode).toBe(200);
    expect(teacherReplay.json().seat_no).toBe(7);

    const adminRecords = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/records',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminRecords.statusCode).toBe(403);

    // 8. SV-18 student deletion scrubs quiz record for deleted student while keeping roommate 20230208 intact
    const bakBeforeDel = srv.db.createEncryptedBackup('manual');
    const delRes = await srv.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/students/20230207',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.statusCode).toBe(200);
    const leaked = srv.db.db.prepare("SELECT 1 FROM lesson_quiz_records WHERE student_nos_json LIKE '%20230207%'").get();
    expect(leaked).toBeUndefined();
    const keptMate = srv.db.db.prepare("SELECT 1 FROM lesson_quiz_records WHERE student_nos_json LIKE '%20230208%'").get();
    expect(keptMate).toBeDefined();
    srv.db.restoreFromEncryptedBackup(fs.readFileSync(bakBeforeDel.filePath));

    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });
  });

  it('9. OS-level classroom control APIs (black screen, input lock, confirmed power, auto-unlock on end) & Windows Lab Policy Kit ZIP', async () => {
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    expect(startRes.statusCode).toBe(200);
    const { session_id: sessionId, class_code: classCode } = startRes.json() as { session_id: string; class_code: string };

    // 1. Class-wide black screen & input lock persist and hydrate on student join
    const blkAll = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'black_screen_all', message: '请抬头看老师讲评' },
    });
    expect(blkAll.statusCode).toBe(200);

    const inpSeat = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'lock_input_seat', seat_no: 7 },
    });
    expect(inpSeat.statusCode).toBe(200);

    const joinRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode, client_id: 'os_ctrl_seat7' },
    });
    expect(joinRes.statusCode).toBe(200);
    expect(joinRes.json().black_screen).toBe(true);
    expect(joinRes.json().input_locked).toBe(true);

    const active1 = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/sessions/active',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(active1.json().session.black_screen).toBe(true);
    expect(active1.json().seats.find((s: { seat_no: number }) => s.seat_no === 7).input_locked).toBe(true);

    // 2. Power commands strictly require confirmed: true
    const unconfirmedReboot = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'reboot_all' },
    });
    expect(unconfirmedReboot.statusCode).toBe(400);

    const confirmedReboot = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'reboot_all', confirmed: true, delay_s: 15 },
    });
    expect(confirmedReboot.statusCode).toBe(200);

    const cancelPwr = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'cancel_power_all' },
    });
    expect(cancelPwr.statusCode).toBe(200);

    const launchAll = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'launch_client_all' },
    });
    expect(launchAll.statusCode).toBe(200);

    // 3. Ending class clears black screen & input lock automatically
    const endRes = await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });
    expect(endRes.statusCode).toBe(200);
    const sesRow = srv.db.db.prepare('SELECT black_screen, input_locked FROM sessions WHERE session_id = ?').get(sessionId) as {
      black_screen: number;
      input_locked: number;
    };
    expect(sesRow.black_screen).toBe(0);
    expect(sesRow.input_locked).toBe(0);

    // 4. Download Windows Lab Policy Kit ZIP and verify scripts + injected server URL
    const kitRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/lab-policy-kit?server_url=http://192.168.10.10:8780',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(kitRes.statusCode).toBe(200);
    expect(kitRes.headers['content-type']).toContain('application/zip');
    const zip = await JSZip.loadAsync(kitRes.rawPayload);
    const names = Object.keys(zip.files);
    expect(names).toContain('apply-lab-policy.ps1');
    expect(names).toContain('revert-lab-policy.ps1');
    expect(names).toContain('verify-lab-policy.ps1');
    expect(names).toContain('kiosk-shell-launcher.xml');
    expect(names).toContain('1-管理员右键运行-启用系统策略.cmd');
    const applyScript = await zip.file('apply-lab-policy.ps1')!.async('string');
    expect(applyScript).toContain('http://192.168.10.10:8780');
  });
});
