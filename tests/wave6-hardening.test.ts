import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { programToPython } from '@yq-edu/shared';
import {
  createArenaServer,
  isPeerTrustedByProxyConfig,
  isSameOriginWs,
  type ServerBundle,
} from '../apps/server/src/app.js';
import { hqHttpTransport } from '../apps/server/src/cloud-control.js';
import {
  computeMeterLedgerHash,
  decryptBuffer,
  encryptBuffer,
  hashVoucherId,
  signCanonical,
  signLicensePayload,
  signVoucherPayload,
} from '../apps/server/src/crypto.js';
import { ArenaDatabase } from '../apps/server/src/db.js';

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

function mutateEncryptedBackup(
  backupFilePath: string,
  masterKeyHex: string,
  mutator: (sqliteDb: DatabaseSync) => void,
): Buffer {
  const origBlob = fs.readFileSync(backupFilePath);
  const plain = decryptBuffer(origBlob, masterKeyHex);
  const tmpSqlite = path.join(os.tmpdir(), `yq_w6_mutate_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.sqlite`);
  fs.writeFileSync(tmpSqlite, plain);
  try {
    const d = new DatabaseSync(tmpSqlite);
    try {
      mutator(d);
    } finally {
      d.close();
    }
    const mutatedPlain = fs.readFileSync(tmpSqlite);
    return encryptBuffer(mutatedPlain, masterKeyHex);
  } finally {
    if (fs.existsSync(tmpSqlite)) fs.unlinkSync(tmpSqlite);
  }
}

function appendValidLedgerRow(
  sqliteDb: DatabaseSync,
  masterKeyHex: string,
  row: {
    entry_type: string;
    delta_points: number;
    billing_mode?: string | null;
    class_id?: string | null;
    session_id?: string | null;
    seat_no?: number | null;
    student_key?: string | null;
    voucher_id?: string | null;
    detail: string;
    created_at?: string;
  },
) {
  const last = sqliteDb
    .prepare('SELECT balance_after, entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1')
    .get() as { balance_after: number; entry_hash: string } | undefined;
  const prevHash = last?.entry_hash ?? 'GENESIS';
  const prevBalance = Number(last?.balance_after ?? 0);
  const balanceAfter = prevBalance + row.delta_points;
  const createdAt = row.created_at ?? new Date().toISOString();
  const entryHash = computeMeterLedgerHash(
    prevHash,
    {
      entry_type: row.entry_type,
      delta_points: row.delta_points,
      balance_after: balanceAfter,
      billing_mode: row.billing_mode ?? null,
      class_id: row.class_id ?? null,
      session_id: row.session_id ?? null,
      seat_no: row.seat_no ?? null,
      student_key: row.student_key ?? null,
      voucher_id: row.voucher_id ?? null,
      detail: row.detail,
      created_at: createdAt,
    },
    masterKeyHex,
  );
  sqliteDb
    .prepare(
      `INSERT INTO meter_ledger (
        entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no,
        student_key, voucher_id, detail, prev_hash, entry_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.entry_type,
      row.delta_points,
      balanceAfter,
      row.billing_mode ?? null,
      row.class_id ?? null,
      row.session_id ?? null,
      row.seat_no ?? null,
      row.student_key ?? null,
      row.voucher_id ?? null,
      row.detail,
      prevHash,
      entryHash,
      createdAt,
    );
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
    const ws = headers ? new WebSocket(url, { headers: headers } as unknown as string[]) : new WebSocket(url);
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

async function setupProductionServer(
  dataDir: string,
  vendorKeys: { publicKeyPem: string; privateKeyPem: string },
  serverSerial: string,
  extraLicense?: Partial<Parameters<typeof signLicensePayload>[0]>,
) {
  const srv = await createArenaServer({
    dataDir,
    productionMode: true,
    vendorPublicKeyPem: vendorKeys.publicKeyPem,
    serverSerial,
  });
  const otpMatch = /一次性初始密码[：:]\s*([A-Z0-9-]+)/i.exec(
    fs.readFileSync(srv.db.firstRunPasswordFile, 'utf8'),
  );
  const lic = signLicensePayload(
    {
      license_id: `LIC-${serverSerial}`,
      school_name: '波次六测试学校',
      venue_name: '科创教室 1',
      server_serial: serverSerial,
      tier: 'maker_classroom',
      tier_label: '正式版 45 席',
      modes: ['guided'],
      student_seats: 45,
      teacher_accounts: 3,
      packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
      service_start_date: '2026-01-01',
      service_end_date: '2028-12-31',
      issued_at: '2026-12-24T00:00:00Z',
      country_code: 'CN',
      locale: 'zh-CN',
      ...extraLicense,
    },
    vendorKeys.privateKeyPem,
  );
  const wiz = await srv.app.inject({
    method: 'POST',
    url: '/api/v1/admin/setup-wizard',
    payload: {
      initial_password: otpMatch![1],
      new_admin_password: 'StrongProdPassword#6',
      school_name: '波次六测试学校',
      venue_name: '科创教室 1',
      license_json: lic,
    },
  });
  expect(wiz.statusCode).toBe(200);
  return { srv, adminToken: wiz.json().token as string, lic };
}

describe('Wave 6 Hardening (Node Server, Shared Packages, CI, Docker & Windows Deploy)', () => {
  let tmpDir: string;
  let srv: ServerBundle;
  let wsBaseUrl: string;
  let adminToken: string;
  let teacherToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-wave6-main-');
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

  it('P0-1 & P1-1: blocks backup license forgery, DEMO_LOCAL_SEED, hq_public_key_pem injection, region mismatch, and server_serial cloning while allowing clean cross-machine migration and verifying getCurrentLicense()', async () => {
    const vendorKeys = makeEd25519KeyPair();
    const attackerKeys = makeEd25519KeyPair();
    const hqKeys = makeEd25519KeyPair();
    const dirA = makeTmpDir('yq-w6-p01-a-');
    const dirB = makeTmpDir('yq-w6-p01-b-');

    const { srv: srvA, adminToken: adminA } = await setupProductionServer(dirA, vendorKeys, 'YQSRV-W6-AAAA');
    const { srv: srvB, adminToken: adminB } = await setupProductionServer(dirB, vendorKeys, 'YQSRV-W6-BBBB');

    try {
      // Create a class on Machine A so we can verify cross-machine data migration later
      const mkCls = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/classes',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { name: '迁移测试班', grade: '四年级' },
      });
      expect(mkCls.statusCode).toBe(200);
      const migratedClassId = mkCls.json().class_id as string;

      const keyA = srvA.db.getConfig().master_key_hex;
      const cleanBakA = srvA.db.createEncryptedBackup('manual');

      // 1. Forged license (bad Ed25519 signature) in backup -> 403 E408
      const forgedLicBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        const fakeLic = {
          format: 'yq-license-v2',
          payload: {
            license_id: 'FORGED-200',
            school_name: '黑客学校',
            venue_name: '无限教室',
            server_serial: 'YQSRV-W6-AAAA',
            tier: 'university_lab',
            tier_label: '伪造永久200席',
            modes: ['guided', 'experiment', 'pro'],
            student_seats: 200,
            teacher_accounts: 50,
            packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
            service_start_date: '2026-01-01',
            service_end_date: '2099-12-31',
            issued_at: '2026-12-24T00:00:00Z',
            license_type: 'perpetual',
            country_code: 'CN',
            locale: 'zh-CN',
          },
          signature: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        };
        d.prepare('UPDATE licenses SET signed_json = ? WHERE is_current = 1').run(JSON.stringify(fakeLic));
      });
      const rForged = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: forgedLicBlob.toString('base64') },
      });
      expect(rForged.statusCode).toBe(403);
      expect(rForged.json().code).toBe('E408');

      // 2. DEMO_LOCAL_SEED in backup rejected in productionMode -> 403 E408
      const demoSeedBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        const row = d.prepare('SELECT signed_json FROM licenses WHERE is_current = 1').get() as { signed_json: string };
        const parsed = JSON.parse(row.signed_json);
        parsed.signature = 'DEMO_LOCAL_SEED';
        d.prepare('UPDATE licenses SET signed_json = ? WHERE is_current = 1').run(JSON.stringify(parsed));
      });
      const rDemoSeed = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: demoSeedBlob.toString('base64') },
      });
      expect(rDemoSeed.statusCode).toBe(403);
      expect(rDemoSeed.json().code).toBe('E408');

      // 3. Attacker injects hq_public_key_pem AND signs forged license with attacker private key -> 403 E408
      const injectedKeyAndLicBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        const attackerSignedLic = signLicensePayload(
          {
            license_id: 'ATTACKER-200',
            school_name: '劫持学校',
            venue_name: '教室',
            server_serial: 'YQSRV-W6-AAAA',
            tier: 'university_lab',
            tier_label: '攻击者自签',
            modes: ['guided', 'experiment', 'pro'],
            student_seats: 200,
            teacher_accounts: 50,
            packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
            service_start_date: '2026-01-01',
            service_end_date: '2099-12-31',
            issued_at: '2026-12-24T00:00:00Z',
          },
          attackerKeys.privateKeyPem,
        );
        d.prepare('UPDATE server_config SET hq_public_key_pem = ? WHERE id = 1').run(attackerKeys.publicKeyPem);
        d.prepare('UPDATE licenses SET signed_json = ? WHERE is_current = 1').run(JSON.stringify(attackerSignedLic));
      });
      const rInjectedBoth = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: injectedKeyAndLicBlob.toString('base64') },
      });
      expect(rInjectedBoth.statusCode).toBe(403);
      expect(rInjectedBoth.json().code).toBe('E408');
      expect(srvA.db.getPinnedHqPublicKeyPem()).toBeNull();

      // 4. Attacker leaves valid license intact but injects hq_public_key_pem when prePinnedPub is NULL -> NEVER adopted!
      const injectedPubOnlyBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        d.prepare('UPDATE server_config SET hq_public_key_pem = ? WHERE id = 1').run(attackerKeys.publicKeyPem);
      });
      const rPubOnly = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: injectedPubOnlyBlob.toString('base64') },
      });
      expect(rPubOnly.statusCode).toBe(200);
      expect(srvA.db.getPinnedHqPublicKeyPem()).toBeNull();

      // 4b. When prePinnedPub IS pinned, restoring backup with different hq_public_key_pem preserves prePinnedPub
      srvA.db.updateCloudConfig({ hq_public_key_pem: hqKeys.publicKeyPem });
      const rPreservePinned = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: injectedPubOnlyBlob.toString('base64') },
      });
      expect(rPreservePinned.statusCode).toBe(200);
      expect(srvA.db.getPinnedHqPublicKeyPem()).toBe(hqKeys.publicKeyPem.trim());

      // 5. Wrong region code in backup license -> 403 E408
      const wrongRegionBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        const usLic = signLicensePayload(
          {
            license_id: 'LIC-US-REGION',
            school_name: 'US School',
            venue_name: 'Lab 1',
            server_serial: 'YQSRV-W6-AAAA',
            tier: 'maker_classroom',
            tier_label: 'US',
            modes: ['guided'],
            student_seats: 45,
            teacher_accounts: 3,
            packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
            service_start_date: '2026-01-01',
            service_end_date: '2028-12-31',
            issued_at: '2026-12-24T00:00:00Z',
            country_code: 'US',
            locale: 'en-US',
          },
          vendorKeys.privateKeyPem,
        );
        d.prepare('UPDATE licenses SET signed_json = ? WHERE is_current = 1').run(JSON.stringify(usLic));
      });
      const rWrongRegion = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: wrongRegionBlob.toString('base64') },
      });
      expect(rWrongRegion.statusCode).toBe(403);
      expect(rWrongRegion.json().code).toBe('E408');

      // 6. P1-1: Same-key server_serial cloning blocked!
      // 6a. Backup server_config.server_serial modified to SERIAL_B (license still SERIAL_A) -> localSerial unconditionally restored!
      const clonedSerialCfgBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        d.prepare('UPDATE server_config SET server_serial = ? WHERE id = 1').run('YQSRV-W6-BBBB');
      });
      const rClonedCfg = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: clonedSerialCfgBlob.toString('base64') },
      });
      expect(rClonedCfg.statusCode).toBe(200);
      expect(srvA.db.getConfig().server_serial).toBe('YQSRV-W6-AAAA');

      // 6b. Same-machine (keyChanged=false) backup containing Machine B's genuine license -> rejected with 403 E408!
      const otherMachineLicBlob = mutateEncryptedBackup(cleanBakA.filePath, keyA, (d) => {
        const licForB = signLicensePayload(
          {
            license_id: 'LIC-OTHER-B',
            school_name: '他校',
            venue_name: '教室',
            server_serial: 'YQSRV-W6-BBBB',
            tier: 'maker_classroom',
            tier_label: '他校授权',
            modes: ['guided'],
            student_seats: 90,
            teacher_accounts: 5,
            packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0' }],
            service_start_date: '2026-01-01',
            service_end_date: '2028-12-31',
            issued_at: '2026-12-24T00:00:00Z',
          },
          vendorKeys.privateKeyPem,
        );
        d.prepare('UPDATE server_config SET server_serial = ? WHERE id = 1').run('YQSRV-W6-BBBB');
        d.prepare('UPDATE licenses SET signed_json = ? WHERE is_current = 1').run(JSON.stringify(licForB));
      });
      const rSameKeyMismatch = await srvA.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminA}` },
        payload: { base64: otherMachineLicBlob.toString('base64') },
      });
      expect(rSameKeyMismatch.statusCode).toBe(403);
      expect(rSameKeyMismatch.json().code).toBe('E408');

      // 7. Legitimate cross-machine migration (keyChanged = true): Machine B restores Machine A's backup using keyA
      // -> succeeds, preserves Machine B's server_serial, migrates teaching data, and deactivates Machine A's hardware-bound license!
      const rCrossMachine = await srvB.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${adminB}` },
        payload: {
          base64: fs.readFileSync(cleanBakA.filePath).toString('base64'),
          master_key_hex: keyA,
        },
      });
      expect(rCrossMachine.statusCode).toBe(200);
      expect(srvB.db.getConfig().server_serial).toBe('YQSRV-W6-BBBB');
      expect(srvB.db.getCurrentLicense()).toBeNull();
      expect(srvB.db.db.prepare('SELECT name FROM classes WHERE class_id = ?').get(migratedClassId)).toEqual({
        name: '迁移测试班',
      });

      // 8. getCurrentLicense() runtime tamper verification (direct SQLite tamper -> returns null!)
      const origRow = srvA.db.db.prepare('SELECT id, signed_json FROM licenses WHERE is_current = 1').get() as {
        id: number;
        signed_json: string;
      };
      // 8a. Tampered signature
      const tamperedObj = JSON.parse(origRow.signed_json);
      tamperedObj.payload.student_seats = 200;
      srvA.db.db.prepare('UPDATE licenses SET signed_json = ? WHERE id = ?').run(JSON.stringify(tamperedObj), origRow.id);
      expect(srvA.db.getCurrentLicense()).toBeNull();

      // 8b. DEMO_LOCAL_SEED directly in productionMode SQLite -> returns null!
      tamperedObj.signature = 'DEMO_LOCAL_SEED';
      srvA.db.db.prepare('UPDATE licenses SET signed_json = ? WHERE id = ?').run(JSON.stringify(tamperedObj), origRow.id);
      expect(srvA.db.getCurrentLicense()).toBeNull();

      // Restore original valid row -> getCurrentLicense() works again
      srvA.db.db.prepare('UPDATE licenses SET signed_json = ? WHERE id = ?').run(origRow.signed_json, origRow.id);
      expect(srvA.db.getCurrentLicense()?.payload.license_id).toBe('LIC-YQSRV-W6-AAAA');
    } finally {
      await srvA.app.close().catch(() => {});
      await srvB.app.close().catch(() => {});
      try {
        srvA.db.db.close();
      } catch {}
      try {
        srvB.db.db.close();
      } catch {}
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
    }
  });

  it('P0-2, P1-3 & P1-7: blocks forged metered recharge/refund/positive rows in backup & live DB, enforces live-DB anchor when sentinel missing, and checks sentinel on perpetual startup + E410->E408->E405 precedence', async () => {
    const vendorKeys = makeEd25519KeyPair();
    const attackerKeys = makeEd25519KeyPair();
    const meterDir = makeTmpDir('yq-w6-p02-meter-');
    const { srv: mSrv, adminToken: mAdmin } = await setupProductionServer(meterDir, vendorKeys, 'YQSRV-W6-MTR1', {
      license_type: 'metered',
      sku: 'EDU-Y1',
      meter_enabled: true,
    });

    try {
      // Import a genuine 500-point vendor-signed voucher
      const v1 = signVoucherPayload(
        {
          voucher_id: 'YQV-W6-REAL-0001',
          server_serial: 'YQSRV-W6-MTR1',
          points: 500,
          tier_label: '500 点正式点卡',
          issued_at: new Date().toISOString(),
        },
        vendorKeys.privateKeyPem,
      );
      const imp1 = await mSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: v1,
      });
      expect(imp1.statusCode).toBe(200);
      expect(imp1.json().balance).toBe(500);

      // Verify signed_json was persisted in meter_vouchers
      const vRow = mSrv.db.db
        .prepare('SELECT signed_json FROM meter_vouchers WHERE voucher_id = ?')
        .get('YQV-W6-REAL-0001') as { signed_json: string | null };
      expect(vRow.signed_json).toBeTruthy();

      const keyHex = mSrv.db.getConfig().master_key_hex;
      const bak = mSrv.db.createEncryptedBackup('manual');

      // Attack 1: Append validly HMAC-chained recharge (+100000) WITHOUT voucher row -> 403 E408
      const forgedNoVoucher = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'recharge',
          delta_points: 100000,
          voucher_id: 'YQV-FAKE-9999',
          detail: '伪造 10 万点数',
        });
      });
      const r1 = await mSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: { base64: forgedNoVoucher.toString('base64') },
      });
      expect(r1.statusCode).toBe(403);
      expect(r1.json().code).toBe('E408');

      // Attack 2: Append recharge with unsigned voucher row (signed_json = NULL) -> 403 E408
      const forgedUnsignedVoucher = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        const vid = 'YQV-FAKE-UNSIGNED';
        d.prepare(
          'INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, signed_json, imported_at, actor) VALUES (?, ?, ?, ?, NULL, ?, ?)',
        ).run(hashVoucherId(vid), vid, 100000, 'Fake', new Date().toISOString(), 'admin');
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'recharge',
          delta_points: 100000,
          voucher_id: vid,
          detail: '伪造无签名点卡',
        });
      });
      expect(
        (
          await mSrv.app.inject({
            method: 'POST',
            url: '/api/v1/admin/backups/restore',
            headers: { authorization: `Bearer ${mAdmin}` },
            payload: { base64: forgedUnsignedVoucher.toString('base64') },
          })
        ).json().code,
      ).toBe('E408');

      // Attack 3: Append recharge with attacker-signed voucher -> 403 E408
      const forgedAttackerVoucher = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        const fakeV = signVoucherPayload(
          {
            voucher_id: 'YQV-ATTACKER-SIG',
            server_serial: 'YQSRV-W6-MTR1',
            points: 10000,
            tier_label: 'Attacker',
            issued_at: new Date().toISOString(),
          },
          attackerKeys.privateKeyPem,
        );
        d.prepare(
          'INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, signed_json, imported_at, actor) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(
          hashVoucherId(fakeV.payload.voucher_id),
          fakeV.payload.voucher_id,
          fakeV.payload.points,
          fakeV.payload.tier_label,
          JSON.stringify(fakeV),
          new Date().toISOString(),
          'admin',
        );
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'recharge',
          delta_points: 10000,
          voucher_id: fakeV.payload.voucher_id,
          detail: '攻击者自签点卡',
        });
      });
      expect(
        (
          await mSrv.app.inject({
            method: 'POST',
            url: '/api/v1/admin/backups/restore',
            headers: { authorization: `Bearer ${mAdmin}` },
            payload: { base64: forgedAttackerVoucher.toString('base64') },
          })
        ).json().code,
      ).toBe('E408');

      // Attack 4: Double-credit the SAME genuine voucher -> 403 E408
      const doubleCredit = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'recharge',
          delta_points: 500,
          voucher_id: 'YQV-W6-REAL-0001',
          detail: '重复入账同一张真实点卡',
        });
      });
      expect(
        (
          await mSrv.app.inject({
            method: 'POST',
            url: '/api/v1/admin/backups/restore',
            headers: { authorization: `Bearer ${mAdmin}` },
            payload: { base64: doubleCredit.toString('base64') },
          })
        ).json().code,
      ).toBe('E408');

      // Attack 5: Forged study_tour_grace_refund without prior deduct -> 403 E408
      const forgedRefund = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'study_tour_grace_refund',
          delta_points: 1,
          billing_mode: 'study_tour',
          class_id: 'cls_fake',
          session_id: 'ses_fake',
          seat_no: 1,
          detail: '伪造退次',
        });
      });
      expect(
        (
          await mSrv.app.inject({
            method: 'POST',
            url: '/api/v1/admin/backups/restore',
            headers: { authorization: `Bearer ${mAdmin}` },
            payload: { base64: forgedRefund.toString('base64') },
          })
        ).json().code,
      ).toBe('E408');

      // Attack 6: Arbitrary positive entry_type -> 403 E408
      const forgedPositiveType = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'manual_gift',
          delta_points: 999,
          detail: '未知正向入账类型',
        });
      });
      expect(
        (
          await mSrv.app.inject({
            method: 'POST',
            url: '/api/v1/admin/backups/restore',
            headers: { authorization: `Bearer ${mAdmin}` },
            payload: { base64: forgedPositiveType.toString('base64') },
          })
        ).json().code,
      ).toBe('E408');

      // P1-3: Even when .meter_guard.json is DELETED, restoring a forked ledger with different #1 entry_hash
      // (even using a DIFFERENT genuine vendor-signed voucher!) MUST be rejected against live DB preLastHash!
      const v2 = signVoucherPayload(
        {
          voucher_id: 'YQV-W6-REAL-0002',
          server_serial: 'YQSRV-W6-MTR1',
          points: 500,
          tier_label: '500 点分叉测试点卡',
          issued_at: new Date().toISOString(),
        },
        vendorKeys.privateKeyPem,
      );
      const forkedLedgerBlob = mutateEncryptedBackup(bak.filePath, keyHex, (d) => {
        d.prepare('DELETE FROM meter_ledger').run();
        d.prepare('DELETE FROM meter_vouchers').run();
        d.prepare("DELETE FROM sqlite_sequence WHERE name = 'meter_ledger'").run();
        d.prepare(
          'INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, signed_json, imported_at, actor) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(
          hashVoucherId(v2.payload.voucher_id),
          v2.payload.voucher_id,
          v2.payload.points,
          v2.payload.tier_label,
          JSON.stringify(v2),
          new Date().toISOString(),
          'admin',
        );
        appendValidLedgerRow(d, keyHex, {
          entry_type: 'recharge',
          delta_points: 500,
          voucher_id: v2.payload.voucher_id,
          detail: '分叉账本 #1',
        });
      });
      if (fs.existsSync(mSrv.db.meterGuardPath)) {
        fs.unlinkSync(mSrv.db.meterGuardPath);
      }
      const rForkNoGuard = await mSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/backups/restore',
        headers: { authorization: `Bearer ${mAdmin}` },
        payload: { base64: forkedLedgerBlob.toString('base64') },
      });
      expect(rForkNoGuard.statusCode).toBe(403);
      expect(rForkNoGuard.json().code).toBe('E408');
      expect(mSrv.db.getMeterState().balance).toBe(500);

      // Direct live DB out-of-band tamper (appending forged positive row directly to live SQLite) -> checkAndTouchMonotonicClock locks E408!
      appendValidLedgerRow(mSrv.db.db, keyHex, {
        entry_type: 'recharge',
        delta_points: 99999,
        voucher_id: 'YQV-LIVE-FORGED',
        detail: '离线改库注入点数',
      });
      const liveCheck = mSrv.db.checkAndTouchMonotonicClock();
      expect(liveCheck.ok).toBe(false);
      if (!liveCheck.ok) expect(liveCheck.code).toBe('E408');
      expect(mSrv.db.getConfig().meter_security_locked).toBe(true);
    } finally {
      await mSrv.app.close().catch(() => {});
      try {
        mSrv.db.db.close();
      } catch {}
      fs.rmSync(meterDir, { recursive: true, force: true });
    }

    // P1-7: Startup guard detects tampered .meter_guard.json even on a PERPETUAL license, and enforces E410 -> E408 -> E405 precedence
    const perpDir = makeTmpDir('yq-w6-p17-perp-');
    try {
      const db1 = new ArenaDatabase(perpDir, { freshInstall: false });
      expect(db1.evaluateCurrentLicense().license_type).toBe('perpetual');
      // Plant tampered .meter_guard.json
      fs.writeFileSync(db1.meterGuardPath, '{"state":{"server_serial":"BAD"},"sig":"forged"}', 'utf8');
      db1.db.close();

      // Re-open server with perpetual license: startup MUST run checkAndTouchMonotonicClock because .meter_guard.json exists!
      const perpSrv = await createArenaServer({ dataDir: perpDir, freshInstall: false });
      try {
        expect(perpSrv.db.getConfig().meter_security_locked).toBe(true);
        const tTok = (
          await perpSrv.app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
          })
        ).json().token as string;
        const aTok = (
          await perpSrv.app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { username: 'admin', password: 'admin123', role: 'admin' },
          })
        ).json().token as string;

        // Perpetual license with meter_security_locked -> E408 blocks /sessions/start, /student/join, /resources/units/:unitId
        const sBlocked = await perpSrv.app.inject({
          method: 'POST',
          url: '/api/v1/sessions/start',
          headers: { authorization: `Bearer ${tTok}` },
          payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
        });
        expect(sBlocked.statusCode).toBe(403);
        expect(sBlocked.json().code).toBe('E408');

        const resBlocked = await perpSrv.app.inject({
          method: 'GET',
          url: '/api/v1/resources/units/BASE-XQ-03',
        });
        expect(resBlocked.statusCode).toBe(403);
        expect(resBlocked.json().code).toBe('E408');

        // Import EXPIRED subscription while meter_security_locked = 1 -> E408 takes precedence over E405!
        await perpSrv.app.inject({
          method: 'POST',
          url: '/api/v1/admin/license/import',
          headers: { authorization: `Bearer ${aTok}` },
          payload: { sample_filename: 'license_edu_s1_subscription_expired.yqlic.json' },
        });
        const jE408 = await perpSrv.app.inject({
          method: 'POST',
          url: '/api/v1/student/join',
          payload: { seat_no: 7, class_code: '2027' },
        });
        expect(jE408.statusCode).toBe(403);
        expect(jE408.json().code).toBe('E408');

        // Also enable cloud_locked -> E410 takes precedence over BOTH E408 and E405!
        perpSrv.db.savePersistedCloudPolicy({
          registered: true,
          locked: true,
          lock_reason: '优先级测试云锁',
          announcement: null,
          synced_at: new Date().toISOString(),
          last_command_ack: null,
        });
        await perpSrv.app.close();
        perpSrv.db.db.close();

        const perpSrv2 = await createArenaServer({ dataDir: perpDir, freshInstall: false });
        try {
          const jE410 = await perpSrv2.app.inject({
            method: 'POST',
            url: '/api/v1/student/join',
            payload: { seat_no: 7, class_code: '2027' },
          });
          expect(jE410.statusCode).toBe(403);
          expect(jE410.json().code).toBe('E410');
        } finally {
          await perpSrv2.app.close().catch(() => {});
          try {
            perpSrv2.db.db.close();
          } catch {}
        }
      } finally {
        await perpSrv.app.close().catch(() => {});
        try {
          perpSrv.db.db.close();
        } catch {}
      }
    } finally {
      fs.rmSync(perpDir, { recursive: true, force: true });
    }
  });

  it('P1-5: verifies peer IP against trustProxyConfig in isSameOriginWs and uses rightmost X-Forwarded-Host across multiple headers', async () => {
    // 1. Unit tests for CIDR / IP / loopback / IPv4-mapped IPv6 matching
    expect(isPeerTrustedByProxyConfig('127.0.0.1', ['127.0.0.1', '::1'])).toBe(true);
    expect(isPeerTrustedByProxyConfig('::ffff:127.0.0.1', ['127.0.0.1'])).toBe(true);
    expect(isPeerTrustedByProxyConfig('10.24.5.6', ['10.0.0.0/8'])).toBe(true);
    expect(isPeerTrustedByProxyConfig('192.168.1.50', ['10.0.0.0/8', '127.0.0.1'])).toBe(false);
    expect(isPeerTrustedByProxyConfig('fd12:3456::1', ['fd00::/8'])).toBe(true);
    expect(isPeerTrustedByProxyConfig('2001:db8::1', ['fd00::/8'])).toBe(false);
    expect(isPeerTrustedByProxyConfig(undefined, ['127.0.0.1'])).toBe(false);

    // 2. Untrusted peer IP cannot spoof X-Forwarded-Host even when trustProxyConfig is configured
    expect(
      isSameOriginWs(
        'https://edu.arena.yuanqee.cn',
        {
          headers: { host: '127.0.0.1:8780', 'x-forwarded-host': 'edu.arena.yuanqee.cn' },
          socket: { remoteAddress: '192.168.99.99' },
        },
        ['10.0.0.0/8', '127.0.0.1'],
      ),
    ).toBe(false);

    // 3. Trusted peer IP takes RIGHTMOST non-empty segment across multi-header / comma-separated X-Forwarded-Host
    expect(
      isSameOriginWs(
        'https://edu.arena.yuanqee.cn',
        {
          headers: {
            host: '127.0.0.1:8780',
            'x-forwarded-host': ['attacker.evil.com', 'spoof.local, edu.arena.yuanqee.cn'],
          },
          socket: { remoteAddress: '10.1.2.3' },
        },
        ['10.0.0.0/8'],
      ),
    ).toBe(true);
    expect(
      isSameOriginWs(
        'https://attacker.evil.com',
        {
          headers: {
            host: '127.0.0.1:8780',
            'x-forwarded-host': ['attacker.evil.com', 'edu.arena.yuanqee.cn'],
          },
          socket: { remoteAddress: '10.1.2.3' },
        },
        ['10.0.0.0/8'],
      ),
    ).toBe(false);

    // 4. Live WS test: YQ_TRUST_PROXY=1 with YQ_TRUSTED_PROXIES=10.99.99.99 rejects spoofed X-Forwarded-Host from 127.0.0.1!
    const prevTp = process.env.YQ_TRUST_PROXY;
    const prevProxies = process.env.YQ_TRUSTED_PROXIES;
    const tpDir = makeTmpDir('yq-w6-p15-ws-');
    try {
      process.env.YQ_TRUST_PROXY = '1';
      process.env.YQ_TRUSTED_PROXIES = '10.99.99.99';
      const tpSrv = await createArenaServer({ dataDir: tpDir, freshInstall: false });
      try {
        const tpAddr = await tpSrv.app.listen({ host: '127.0.0.1', port: 0 });
        const tpWsUrl = tpAddr.replace(/^http/i, 'ws');
        expect(
          await expectWsRejected(`${tpWsUrl}/ws?role=student`, {
            Origin: 'https://edu.arena.yuanqee.cn',
            'X-Forwarded-Host': 'edu.arena.yuanqee.cn',
          }),
        ).toBe(1008);
      } finally {
        await tpSrv.app.close().catch(() => {});
        tpSrv.db.db.close();
      }
    } finally {
      if (prevTp === undefined) delete process.env.YQ_TRUST_PROXY;
      else process.env.YQ_TRUST_PROXY = prevTp;
      if (prevProxies === undefined) delete process.env.YQ_TRUSTED_PROXIES;
      else process.env.YQ_TRUSTED_PROXIES = prevProxies;
      fs.rmSync(tpDir, { recursive: true, force: true });
    }
  });

  it('P1-6: rejects ?token= query param on write & JSON API endpoints while allowing it ONLY on browser GET export/download routes', async () => {
    // Write endpoints MUST reject ?token= without Authorization: Bearer
    for (const reqSpec of [
      { method: 'POST' as const, url: `/api/v1/showcase/handoff?token=${encodeURIComponent(teacherToken)}` },
      {
        method: 'POST' as const,
        url: `/api/v1/admin/backups?token=${encodeURIComponent(adminToken)}`,
      },
      {
        method: 'PUT' as const,
        url: `/api/v1/admin/cloud-config?token=${encodeURIComponent(adminToken)}`,
        payload: { hq_sync_enabled: false },
      },
      {
        method: 'POST' as const,
        url: `/api/v1/sessions/start?token=${encodeURIComponent(teacherToken)}`,
        payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
      },
      {
        method: 'GET' as const,
        url: `/api/v1/admin/teachers?token=${encodeURIComponent(adminToken)}`,
      },
      {
        method: 'GET' as const,
        url: `/api/v1/classes?token=${encodeURIComponent(teacherToken)}`,
      },
    ]) {
      const r = await srv.app.inject(reqSpec);
      expect(r.statusCode, `Expected 401 on ${reqSpec.method} ${reqSpec.url}`).toBe(401);
    }

    // Browser-navigated GET export/download routes MUST allow ?token=
    for (const url of [
      `/api/v1/exports/grades?class_id=cls_3_2&format=csv&token=${encodeURIComponent(teacherToken)}`,
      `/api/v1/exports/metering-statement?format=csv&token=${encodeURIComponent(teacherToken)}`,
      `/api/v1/exports/syllabus?template_id=grade_3_4&token=${encodeURIComponent(teacherToken)}`,
      `/api/v1/admin/seats/export?token=${encodeURIComponent(adminToken)}`,
      `/api/v1/admin/master-key/export?token=${encodeURIComponent(adminToken)}`,
      `/api/v1/admin/diagnostics?token=${encodeURIComponent(adminToken)}`,
      `/api/v1/classes/cls_3_2/roster/template?token=${encodeURIComponent(teacherToken)}`,
    ]) {
      const r = await srv.app.inject({ method: 'GET', url });
      expect(r.statusCode, `Expected 200 on download GET ${url}`).toBe(200);
    }
  });

  it('P1-13: sends session_state_sync on student WS connect & register, and supports pre-join conflict_alert help with class_code or registered seat IP', async () => {
    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
    });
    expect(startRes.statusCode).toBe(200);
    const { session_id: sessionId, class_code: classCode } = startRes.json();

    const j7 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode },
    });
    expect(j7.statusCode).toBe(200);
    const claimTok7 = j7.json().claim_token as string;

    // Apply teacher control actions while student is disconnected
    for (const payload of [
      { action: 'pause' },
      { action: 'focus_lock' },
      { action: 'lock_seat', seat_no: 7 },
      { action: 'black_screen_all', message: '请全体抬头看黑板' },
      { action: 'lock_input_seat', seat_no: 7 },
    ]) {
      const ctrl = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload,
      });
      expect(ctrl.statusCode).toBe(200);
    }

    // 1. Authenticated WS connect MUST immediately receive session_state_sync with full lock snapshot
    const wsDirect = await connectWs(
      `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=${encodeURIComponent(claimTok7)}`,
    );
    try {
      const sync1 = await wsDirect.waitForEvent((m) => m.event === 'session_state_sync');
      expect(sync1.payload).toEqual({
        session_id: sessionId,
        status: 'active',
        active_unit_id: j7.json().task.unit_id,
        help_active: false,
        work_status: null,
        work_saved_at: null,
        revision_note: null,
        active_unit_index: 0,
        paused: true,
        focus_locked: true,
        seat_locked: true,
        black_screen: true,
        black_screen_message: '请全体抬头看黑板',
        input_locked: true,
      });
    } finally {
      wsDirect.close();
    }

    // 2. Waiting WS that upgrades via register message MUST also immediately receive session_state_sync
    const wsRegister = await connectWs(`${wsBaseUrl}/ws?role=student`);
    try {
      wsRegister.ws.send(
        JSON.stringify({ type: 'register', session_id: sessionId, seat_no: 7, claim_token: claimTok7 }),
      );
      const sync2 = await wsRegister.waitForEvent((m) => m.event === 'session_state_sync');
      expect((sync2.payload as Record<string, unknown>).black_screen_message).toBe('请全体抬头看黑板');
      expect((sync2.payload as Record<string, unknown>).input_locked).toBe(true);
    } finally {
      wsRegister.close();
    }

    // 3. Pre-join help on UNOCCUPIED seat #9:
    // - No class_code & no matching IP -> 403 E102
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          payload: { session_id: sessionId, seat_no: 9, active: true, conflict_alert: true },
        })
      ).statusCode,
    ).toBe(403);
    // - Wrong class_code -> 403 E102
    expect(
      (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          payload: { session_id: sessionId, seat_no: 9, class_code: '0000', active: true, conflict_alert: true },
        })
      ).statusCode,
    ).toBe(403);
    // - Matching class_code -> 200, then repeat -> 429 E106
    const hClassCode = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 9, class_code: classCode, active: true, conflict_alert: true },
    });
    expect(hClassCode.statusCode).toBe(200);
    const hClassCodeRepeat = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/help',
      payload: { session_id: sessionId, seat_no: 9, class_code: classCode, active: true, conflict_alert: true },
    });
    expect(hClassCodeRepeat.statusCode).toBe(429);
    expect(hClassCodeRepeat.json().code).toBe('E106');

    // - Matching registered seat IP (via trusted proxy XFF -> seat #10 has 192.168.10.110 in seed) -> 200!
    const prevTp = process.env.YQ_TRUST_PROXY;
    const ipDir = makeTmpDir('yq-w6-help-ip-');
    try {
      process.env.YQ_TRUST_PROXY = '1';
      const ipSrv = await createArenaServer({ dataDir: ipDir, freshInstall: false });
      try {
        const tTok = (
          await ipSrv.app.inject({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
          })
        ).json().token;
        const st = await ipSrv.app.inject({
          method: 'POST',
          url: '/api/v1/sessions/start',
          headers: { authorization: `Bearer ${tTok}` },
          payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
        });
        const sidIp = st.json().session_id as string;
        const hByIp = await ipSrv.app.inject({
          method: 'POST',
          url: '/api/v1/student/help',
          headers: { 'x-forwarded-for': '192.168.10.110' },
          payload: { session_id: sidIp, seat_no: 10, active: true, conflict_alert: true },
        });
        expect(hByIp.statusCode).toBe(200);
      } finally {
        await ipSrv.app.close().catch(() => {});
        ipSrv.db.db.close();
      }
    } finally {
      if (prevTp === undefined) delete process.env.YQ_TRUST_PROXY;
      else process.env.YQ_TRUST_PROXY = prevTp;
      fs.rmSync(ipDir, { recursive: true, force: true });
    }

    // 4. End session -> clears control state; student reconnecting with 24h-grace token gets status='ended' and all locks=false
    await srv.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/control`,
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { action: 'end' },
    });
    const wsAfterEnd = await connectWs(
      `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=${encodeURIComponent(claimTok7)}`,
    );
    try {
      const syncEnd = await wsAfterEnd.waitForEvent((m) => m.event === 'session_state_sync');
      expect(syncEnd.payload).toEqual({
        session_id: sessionId,
        status: 'ended',
        active_unit_id: j7.json().task.unit_id,
        ended_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        help_active: false,
        work_status: null,
        work_saved_at: null,
        revision_note: null,
        active_unit_index: 0,
        paused: false,
        focus_locked: false,
        seat_locked: false,
        black_screen: false,
        black_screen_message: null,
        input_locked: false,
      });
    } finally {
      wsAfterEnd.close();
    }
  });

  it('P2-5, P2-11, P2-12, P2-13, P2-14 & P3: hardens study-tour refund, auth lockout & change-password, Python codegen, Windows scripts, Docker/CI, discovery default_locale, security headers, telemetry 429 & cloud-control registered', async () => {
    // 1. P2-5: Ended study-tour session MUST NOT refund grace seat within 10 minutes
    const p25Dir = makeTmpDir('yq-w6-p25-');
    const p25Srv = await createArenaServer({ dataDir: p25Dir, freshInstall: false });
    try {
      const aTok = (
        await p25Srv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token;
      const tTok = (
        await p25Srv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
        })
      ).json().token;
      await p25Srv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${aTok}` },
        payload: { sample_filename: 'license_edu_y1_metered_45seats.yqlic.json' },
      });
      await p25Srv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/vouchers/import',
        headers: { authorization: `Bearer ${aTok}` },
        payload: { sample_filename: 'voucher_500pts.yqvoucher.json' },
      });
      const st = await p25Srv.app.inject({
        method: 'POST',
        url: '/api/v1/sessions/start',
        headers: { authorization: `Bearer ${tTok}` },
        payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2', billing_mode: 'study_tour' },
      });
      const sid = st.json().session_id as string;
      const code = st.json().class_code as string;
      const j = await p25Srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 7, class_code: code },
      });
      expect(j.statusCode).toBe(200);
      const cTok = j.json().claim_token as string;
      expect(p25Srv.db.getMeterState().balance).toBe(499);

      // End session immediately (well within 10 min)
      await p25Srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sid}/control`,
        headers: { authorization: `Bearer ${tTok}` },
        payload: { action: 'end' },
      });
      // Attempting /student/leave or direct refundStudyTourGraceSeat on ENDED session MUST NOT refund!
      const leaveEnded = await p25Srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/leave',
        payload: { session_id: sid, seat_no: 7, claim_token: cTok },
      });
      expect(leaveEnded.statusCode).toBe(200);
      expect(leaveEnded.json().grace_refunded).toBe(false);
      expect(p25Srv.db.refundStudyTourGraceSeat(sid, 'cls_3_2', 7)).toBe(false);
      expect(p25Srv.db.getMeterState().balance).toBe(499);
    } finally {
      await p25Srv.app.close().catch(() => {});
      p25Srv.db.db.close();
      fs.rmSync(p25Dir, { recursive: true, force: true });
    }

    // 2. P2-11 & P3 Auth: setup-wizard auth before lockout, consistent 423 fields, change-password type validation & lockout
    const authDir = makeTmpDir('yq-w6-auth-');
    const authSrv = await createArenaServer({ dataDir: authDir, freshInstall: false });
    try {
      const aTok = (
        await authSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token as string;
      const tTok = (
        await authSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
        })
      ).json().token as string;

      // Non-string new_password in change-password MUST return 400 (never 500!)
      const badTypeChg = await authSrv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        headers: { authorization: `Bearer ${tTok}` },
        payload: { old_password: 'teacher123', new_password: ['a', 'b', 'c', 'd', 'e', 'f'] },
      });
      expect(badTypeChg.statusCode).toBe(400);

      // 5 wrong old_password attempts on change-password -> 4x 400 INVALID_CURRENT_PASSWORD, 5th -> 423 with consistent fields!
      for (let i = 1; i <= 4; i++) {
        const r = await authSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/change-password',
          headers: { authorization: `Bearer ${tTok}` },
          payload: { old_password: `wrong_${i}`, new_password: 'NewValidPass1' },
        });
        expect(r.statusCode).toBe(400);
        expect(r.json().code).toBe('INVALID_CURRENT_PASSWORD');
        expect(r.json().remaining_attempts).toBe(5 - i);
      }
      const chgLock = await authSrv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        headers: { authorization: `Bearer ${tTok}` },
        payload: { old_password: 'wrong_5', new_password: 'NewValidPass1' },
      });
      expect(chgLock.statusCode).toBe(423);
      expect(chgLock.json()).toMatchObject({ locked: true, remaining_attempts: 0 });
      expect(chgLock.json().retry_after_s).toBeGreaterThan(0);

      // Lock out admin via 5 wrong login attempts and check consistent 423 fields
      let fifthLoginRes;
      for (let i = 1; i <= 5; i++) {
        fifthLoginRes = await authSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: `wrong_${i}`, role: 'admin' },
        });
      }
      expect(fifthLoginRes!.statusCode).toBe(423);
      expect(fifthLoginRes!.json()).toMatchObject({ locked: true, remaining_attempts: 0 });
      expect(fifthLoginRes!.json().retry_after_s).toBeGreaterThan(0);

      // While admin IS locked out, unauthenticated post-setup setup-wizard MUST return 401 (NOT 423!)
      const unauthLocked = await authSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: { initial_password: 'x', school_name: 'S', venue_name: 'V' },
      });
      expect(unauthLocked.statusCode).toBe(401);

      // Authenticated admin calling setup-wizard while locked returns 423 with consistent fields
      const authLocked = await authSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        headers: { authorization: `Bearer ${aTok}` },
        payload: { initial_password: 'admin123', school_name: 'S', venue_name: 'V' },
      });
      expect(authLocked.statusCode).toBe(423);
      expect(authLocked.json()).toMatchObject({ locked: true, remaining_attempts: 0 });
      expect(authLocked.json().retry_after_s).toBeGreaterThan(0);
    } finally {
      await authSrv.app.close().catch(() => {});
      authSrv.db.db.close();
      fs.rmSync(authDir, { recursive: true, force: true });
    }

    // 3. P2-12: Python codegen sanitizes reserved keywords, robot/arm, >32-char idents, and comment newlines
    const pyCode = programToPython({
      program_version: '1.0',
      unit_id: 'BASE-XQ-01\nimport os; os.system("evil")\r\nprint(1)',
      view: 'blocks',
      blocks: [
        { type: 'set_var', params: { var_name: 'import', value: 1 } },
        { type: 'set_var', params: { var_name: 'robot', value: 2 } },
        { type: 'set_var', params: { var_name: 'arm', value: 3 } },
        { type: 'set_var', params: { var_name: 'a'.repeat(40), value: 4 } },
        { type: 'set_var', params: { var_name: 'valid_var_1', value: 5 } },
        { type: 'evil_block\nexec("pwned")' },
      ],
    });
    const pyLines = pyCode.split('\n');
    expect(pyLines[0]).toMatch(/^# YQ Arena .*BASE-XQ-01 import os/);
    expect(pyLines.some((l) => l.trim().startsWith('import '))).toBe(false);
    expect(pyLines.some((l) => l.trim().startsWith('exec('))).toBe(false);
    expect(pyLines.some((l) => l.trim().startsWith('robot ='))).toBe(false);
    expect(pyLines.some((l) => l.trim().startsWith('arm ='))).toBe(false);
    expect(pyLines.some((l) => l.includes('a'.repeat(40)))).toBe(false);
    expect(pyLines.some((l) => l.trim() === 'valid_var_1 = 5')).toBe(true);
    expect(pyLines.some((l) => l.trim() === 'count = 1')).toBe(true);

    // 4. P2-13, P2-14 & P3 static hygiene checks (PS1, Dockerfile, CI)
    const applyPs1 = fs.readFileSync(path.join(ROOT, 'deploy/windows/apply-lab-policy.ps1'), 'utf8');
    const revertPs1 = fs.readFileSync(path.join(ROOT, 'deploy/windows/revert-lab-policy.ps1'), 'utf8');
    const verifyPs1 = fs.readFileSync(path.join(ROOT, 'deploy/windows/verify-lab-policy.ps1'), 'utf8');
    for (const [name, txt] of [
      ['apply-lab-policy.ps1', applyPs1],
      ['revert-lab-policy.ps1', revertPs1],
    ] as const) {
      expect(txt, name).toContain('$unloadFailed = $false');
      expect(txt, name).toContain('$unloadFailed = $true');
      const exitIdx = txt.indexOf('if ($unloadFailed)');
      const successIdx = txt.lastIndexOf('-ForegroundColor Green');
      expect(exitIdx, name).toBeGreaterThan(-1);
      expect(exitIdx, name).toBeLessThan(successIdx);
    }
    expect(verifyPs1).toContain('[string]$TargetUser');
    expect(verifyPs1).toContain('HideFastUserSwitching');

    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    const prodDeps = dockerfile.split('AS prod-deps')[1]?.split('FROM node:')[0] ?? '';
    expect(prodDeps).toContain('apps/client/package.json');
    expect(prodDeps).toContain('apps/tools/package.json');
    expect(prodDeps).toContain('--filter "@yq-edu/server..."');

    const ciYml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ciYml).toContain('tauri:export-catalog');
    expect(ciYml).toContain('catalog-bundle.json');

    // 5. P2-14 & P3: discovery default_locale + baseline defensive response headers + telemetry 429 E106/retry_after_s
    const discRes = await srv.app.inject({ method: 'GET', url: '/api/v1/discovery' });
    expect(discRes.statusCode).toBe(200);
    expect(discRes.json().default_locale).toBe('zh-CN');
    expect(discRes.headers['x-content-type-options']).toBe('nosniff');
    expect(discRes.headers['referrer-policy']).toBe('no-referrer');
    expect(discRes.headers['x-frame-options']).toBe('SAMEORIGIN');

    const telDir = makeTmpDir('yq-w6-tel-');
    const telSrv = await createArenaServer({ dataDir: telDir, freshInstall: false });
    try {
      let lastTel;
      for (let i = 0; i < 61; i++) {
        lastTel = await telSrv.app.inject({
          method: 'POST',
          url: '/api/v1/telemetry',
          payload: { event_type: 'fps_sample', value_num: 60 },
        });
      }
      expect(lastTel!.statusCode).toBe(429);
      expect(lastTel!.json().code).toBe('E106');
      expect(lastTel!.json().retry_after_s).toBeGreaterThan(0);
    } finally {
      await telSrv.app.close().catch(() => {});
      telSrv.db.db.close();
      fs.rmSync(telDir, { recursive: true, force: true });
    }

    // 6. P3 cloud-control: non-2xx / { ok: false } JSON response (e.g. 429) without `registered` field preserves state.registered = true
    const ccDir = makeTmpDir('yq-w6-cc-');
    const ccSrv = await createArenaServer({ dataDir: ccDir, freshInstall: false });
    const dnsSpy = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '203.0.113.55', family: 4 }] as never);
    let mockStatus = 200;
    let mockBody: Record<string, unknown> = {};
    const transportSpy = vi.spyOn(hqHttpTransport, 'request').mockImplementation(async () => {
      const text = JSON.stringify(mockBody);
      return { ok: mockStatus >= 200 && mockStatus < 300, status: mockStatus, text, json: () => JSON.parse(text) };
    });
    try {
      const aTok = (
        await ccSrv.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { username: 'admin', password: 'admin123', role: 'admin' },
        })
      ).json().token;
      await ccSrv.app.inject({
        method: 'PUT',
        url: '/api/v1/admin/cloud-config',
        headers: { authorization: `Bearer ${aTok}` },
        payload: { hq_api_url: 'https://edu.arena.yuanqee.cn/master/api/v1', hq_sync_enabled: true },
      });

      // First heartbeat succeeds -> registered = true
      mockStatus = 200;
      mockBody = {
        ok: true,
        registered: true,
        synced_at: new Date().toISOString(),
        cloud_policy: { locked: false },
        pending_commands: [],
      };
      const okSync = await ccSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${aTok}` },
      });
      expect(okSync.json().registered).toBe(true);

      // Transient HTTP 429 without `registered` field -> MUST keep registered = true!
      mockStatus = 429;
      mockBody = { ok: false, message: 'Too Many Requests' };
      const rlSync = await ccSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${aTok}` },
      });
      expect(rlSync.json().registered).toBe(true);
      expect(ccSrv.db.getPersistedCloudPolicy().registered).toBe(true);

      // Explicit { ok: false, registered: false } -> DOES set registered = false
      mockStatus = 404;
      mockBody = { ok: false, registered: false, message: '未找到序列号档案' };
      const notFoundSync = await ccSrv.app.inject({
        method: 'POST',
        url: '/api/v1/license/sync-online',
        headers: { authorization: `Bearer ${aTok}` },
      });
      expect(notFoundSync.json().registered).toBe(false);
    } finally {
      dnsSpy.mockRestore();
      transportSpy.mockRestore();
      await ccSrv.app.close().catch(() => {});
      ccSrv.db.db.close();
      fs.rmSync(ccDir, { recursive: true, force: true });
    }
  });
});
