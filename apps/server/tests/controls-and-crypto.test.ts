import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LicensePayload, Program } from '@yq-edu/shared';
import { getSceneDefinition, getUnitBundle } from '@yq-edu/curriculum';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { createArenaServer, type ServerBundle } from '../src/app.js';
import { deriveServerSerial, generateOneTimeSetupPassword } from '../src/machine-id.js';
import {
  createAuthToken,
  decryptBuffer,
  decryptString,
  encryptBuffer,
  encryptString,
  ensureVendorKeyPair,
  generateMasterKeyHex,
  hashPassword,
  signCanonical,
  signCoursePack,
  signLicensePayload,
  signUpdatePack,
  verifyAuthToken,
  verifyCanonical,
  verifyPassword,
  verifySignedCoursePackFile,
  verifySignedLicenseFile,
  verifySignedUpdatePackFile,
  verifyPassword,
} from '../src/crypto.js';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function connectWs(url: string): Promise<{
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  waitForEvent: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<{
      predicate: (msg: Record<string, unknown>) => boolean;
      resolve: (msg: Record<string, unknown>) => void;
    }> = [];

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
      timeoutMs = 4000,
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

describe('Cryptography Primitives & Offline Verification (SV-05 ~ SV-16, NF-08)', () => {
  it('encrypts/decrypts with AES-256-GCM, uses random IVs, and rejects any tampering or wrong key', () => {
    const key1 = generateMasterKeyHex();
    const key2 = generateMasterKeyHex();
    expect(key1).toMatch(/^[0-9a-f]{64}$/);
    expect(key1).not.toBe(key2);

    // 中文 UTF-8 与二进制明文加解密往返
    const secretText = '学生隐私姓名：张同学 · 珠海元企科技 2027';
    const encA = encryptString(secretText, key1);
    const encB = encryptString(secretText, key1);
    expect(encA).not.toBe(encB); // 每次加密随机 12 字节 IV，密文不可关联
    expect(decryptString(encA, key1)).toBe(secretText);
    expect(decryptString(encB, key1)).toBe(secretText);

    // 空内容边界
    const encEmpty = encryptBuffer(Buffer.alloc(0), key1);
    expect(encEmpty.subarray(0, 4).toString('ascii')).toBe('YQBK');
    expect(encEmpty.length).toBe(32);
    expect(decryptBuffer(encEmpty, key1).length).toBe(0);

    // 错误密钥拒绝
    expect(() => decryptString(encA, key2)).toThrow();
    expect(() => decryptString(encA, 'deadbeef')).toThrow();

    // 篡改密文 / IV / GCM AuthTag 中任意 1 bit 必须校验失败
    const raw = encryptBuffer(Buffer.from('important-sqlite-backup-data', 'utf8'), key1);
    const tamperIv = Buffer.from(raw);
    tamperIv[6] ^= 0x01;
    expect(() => decryptBuffer(tamperIv, key1)).toThrow();

    const tamperTag = Buffer.from(raw);
    tamperTag[20] ^= 0x80;
    expect(() => decryptBuffer(tamperTag, key1)).toThrow();

    const tamperCipher = Buffer.from(raw);
    tamperCipher[tamperCipher.length - 1] ^= 0x01;
    expect(() => decryptBuffer(tamperCipher, key1)).toThrow();

    // 非法魔数或过短数据拒绝
    expect(() => decryptBuffer(Buffer.from('SQLite format 3\0' + 'x'.repeat(32)), key1)).toThrow();
    expect(() => decryptBuffer(Buffer.from('YQBKshort'), key1)).toThrow();
  });

  it('hashes passwords with salted scrypt and verifies securely', () => {
    const h1 = hashPassword('Teacher@2027!中文');
    const h2 = hashPassword('Teacher@2027!中文');
    expect(h1).not.toBe(h2);
    expect(h1.startsWith('scrypt$16384$8$1$')).toBe(true);

    expect(verifyPassword('Teacher@2027!中文', h1)).toBe(true);
    expect(verifyPassword('Teacher@2027!中文', h2)).toBe(true);
    expect(verifyPassword('WrongPass', h1)).toBe(false);
    expect(verifyPassword('Teacher@2027!中文', 'invalid-format')).toBe(false);
    expect(verifyPassword('Teacher@2027!中文', 'scrypt$bad$8$1$aa$bb')).toBe(false);
  });

  it('signs and verifies HMAC-SHA256 auth tokens with expiry & tamper rejection', () => {
    const sec1 = generateMasterKeyHex();
    const sec2 = generateMasterKeyHex();
    const tok = createAuthToken(
      { uid: 'u1', username: 'teacher', role: 'teacher', displayName: '陈老师' },
      sec1,
      3600,
    );
    const ok = verifyAuthToken(tok, sec1);
    expect(ok?.username).toBe('teacher');
    expect(ok?.role).toBe('teacher');

    // 错误密钥
    expect(verifyAuthToken(tok, sec2)).toBeNull();
    // 篡改载荷（将 role 提升为 admin）
    const [body, sig] = tok.split('.');
    const forgedPayload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    forgedPayload.role = 'admin';
    const forgedBody = Buffer.from(JSON.stringify(forgedPayload), 'utf8').toString('base64url');
    expect(verifyAuthToken(`${forgedBody}.${sig}`, sec1)).toBeNull();
    // 篡改签名
    expect(verifyAuthToken(`${body}.${sig.slice(0, -2)}AA`, sec1)).toBeNull();
    // 已过期令牌
    const expired = createAuthToken(
      { uid: 'u1', username: 'teacher', role: 'teacher', displayName: '陈老师' },
      sec1,
      -5,
    );
    expect(verifyAuthToken(expired, sec1)).toBeNull();
    // 格式错误
    expect(verifyAuthToken('not.a.valid.jwt', sec1)).toBeNull();
  });

  it('verifies Ed25519 canonical signatures, license/pack/update policies, and public-only production mode', () => {
    const tmp = makeTmpDir('yq-crypto-kp-');
    try {
      const privDir = path.join(tmp, 'private');
      const pubPath = path.join(tmp, 'public.pem');
      const kp1 = ensureVendorKeyPair(privDir, pubPath);
      expect(kp1.privateKeyPem).not.toBeNull();

      // 生产仅保留公钥：删除私钥后不应覆盖公钥
      fs.rmSync(privDir, { recursive: true, force: true });
      const kp2 = ensureVendorKeyPair(privDir, pubPath);
      expect(kp2.publicKeyPem).toBe(kp1.publicKeyPem);
      expect(kp2.privateKeyPem).toBeNull();

      // canonicalJson 键序无关签名验证
      const sig = signCanonical({ b: 2, a: { y: 20, x: 10 } }, kp1.privateKeyPem!);
      expect(verifyCanonical({ a: { x: 10, y: 20 }, b: 2 }, sig, kp1.publicKeyPem)).toBe(true);
      expect(verifyCanonical({ a: { x: 10, y: 21 }, b: 2 }, sig, kp1.publicKeyPem)).toBe(false);

      // 另一对 Ed25519 密钥伪造签发必须被拒
      const attacker = crypto.generateKeyPairSync('ed25519');
      const attackerPriv = attacker.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

      const licPayload: LicensePayload = {
        license_id: 'LIC-TEST-01',
        server_serial: 'YQSRV-TEST-001',
        school_name: '测试小学',
        venue_name: '科创室',
        tier: 'maker_classroom',
        tier_label: '科创教室',
        modes: ['guided'],
        student_seats: 20,
        teacher_accounts: 1,
        packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0' }],
        service_start_date: '2026-09-01',
        service_end_date: '2027-08-31',
        issued_at: '2026-09-01T00:00:00Z',
      };
      const goodLic = signLicensePayload(licPayload, kp1.privateKeyPem!);
      expect(verifySignedLicenseFile(goodLic, 'YQSRV-TEST-001', kp1.publicKeyPem).ok).toBe(true);

      const forgedLic = signLicensePayload(licPayload, attackerPriv);
      const forgedRes = verifySignedLicenseFile(forgedLic, 'YQSRV-TEST-001', kp1.publicKeyPem);
      expect(forgedRes.ok).toBe(false);
      if (!forgedRes.ok) expect(forgedRes.code).toBe('E401');

      // 课程包验签 + 运行环境版本检查（E302）
      const pack = signCoursePack(
        {
          pack_id: 'PACK-SCN-PARK-1.0',
          name: '公园包',
          type: 'scene',
          description: '公园巡检扩展包',
          tiers: ['maker_classroom'],
          modes: ['guided'],
          version: '1.0.0',
          min_runtime_version: '2.0.0',
          published_at: '2026-10-01',
          scene_ids: ['SCN-PARK-01'],
          robot_ids: ['QUAD-GO2'],
          unit_count: 8,
        },
        kp1.privateKeyPem!,
      );
      const packVerFail = verifySignedCoursePackFile(pack, '1.0.3', kp1.publicKeyPem);
      expect(packVerFail.ok).toBe(false);
      if (!packVerFail.ok) expect(packVerFail.code).toBe('E302');
      expect(verifySignedCoursePackFile(pack, '2.0.0', kp1.publicKeyPem).ok).toBe(true);

      // 更新包验签 + 缺授权（E109）+ 超服务期（E403）+ 版本兼容（E302）
      const upd = signUpdatePack(
        {
          update_id: 'UPD-01',
          name: '2027 秋季更新包',
          version: '1.1.0',
          curriculum_version_label: '2027 秋季版',
          min_server_version: '1.0.0',
          client_version: '1.1.0',
          published_at: '2027-09-15',
          changelog: ['新增安全校验'],
        },
        kp1.privateKeyPem!,
      );
      const noLicRes = verifySignedUpdatePackFile(upd, '1.0.3', null, kp1.publicKeyPem);
      expect(noLicRes.ok).toBe(false);
      if (!noLicRes.ok) expect(noLicRes.code).toBe('E109');

      const expiredRes = verifySignedUpdatePackFile(upd, '1.0.3', licPayload, kp1.publicKeyPem);
      expect(expiredRes.ok).toBe(false);
      if (!expiredRes.ok) expect(expiredRes.code).toBe('E403');

      const lowServerRes = verifySignedUpdatePackFile(upd, '0.9.0', licPayload, kp1.publicKeyPem);
      expect(lowServerRes.ok).toBe(false);
      if (!lowServerRes.ok) expect(lowServerRes.code).toBe('E302');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Classroom Controls, WebSocket Auth, Robot Controls & Encryption-at-Rest', () => {
  let tmpDir: string;
  let srv: ServerBundle;
  let wsBaseUrl: string;
  let teacherToken: string;
  let adminToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-arena-ctrl-');
    srv = await createArenaServer({ dataDir: tmpDir, freshInstall: false });
    const addr = await srv.app.listen({ host: '127.0.0.1', port: 0 });
    wsBaseUrl = addr.replace(/^http/i, 'ws');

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
  });

  it('stores student names strictly encrypted at rest in SQLite & protects backup/master-key endpoints', async () => {
    // 新增一位包含高辨识度姓名的学生
    const addRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/classes/cls_3_2/students',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { student_no: '20290099', name: '隐私加密验收同学' },
    });
    expect(addRes.statusCode).toBe(200);

    // 校验 students.name_enc 列确实为 AES-256-GCM 密文而非明文
    const row = srv.db.db
      .prepare('SELECT name_enc FROM students WHERE student_no = ?')
      .get('20290099') as { name_enc: string };
    expect(row.name_enc).not.toContain('隐私加密验收同学');
    expect(Buffer.from(row.name_enc, 'base64').subarray(0, 4).toString('ascii')).toBe('YQBK');
    expect(srv.db.decryptStudentName(row.name_enc)).toBe('隐私加密验收同学');

    // 将 WAL 落盘后直接扫描 SQLite 原始字节，确认不含学生明文姓名
    srv.db.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const sqliteBytes = fs.readFileSync(srv.db.dbPath);
    expect(sqliteBytes.includes(Buffer.from('隐私加密验收同学', 'utf8'))).toBe(false);
    expect(sqliteBytes.includes(Buffer.from('张同学', 'utf8'))).toBe(false);

    // 管理员导出主密钥 + 创建并下载加密备份 + 路径穿越防护
    const keyRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/master-key/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(keyRes.statusCode).toBe(200);
    const exportedKey = keyRes.json();
    expect(exportedKey.format).toBe('yq-master-key-v1');
    expect(exportedKey.master_key_hex).toMatch(/^[0-9a-f]{64}$/);

    const mkBak = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/backups',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(mkBak.statusCode).toBe(200);
    const bakName = mkBak.json().backup.filename as string;

    const dlBak = await srv.app.inject({
      method: 'GET',
      url: `/api/v1/admin/backups/${encodeURIComponent(bakName)}/download`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(dlBak.statusCode).toBe(200);
    expect(dlBak.rawPayload.subarray(0, 4).toString('ascii')).toBe('YQBK');

    // 路径穿越尝试必须被拒
    const trav = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/backups/..%2Farena_edu.sqlite/download',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(trav.statusCode).toBe(400);

    // 错误密钥恢复必须失败且不破坏当前数据库
    const badRestore = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/backups/restore',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        base64: dlBak.rawPayload.toString('base64'),
        master_key_hex: 'f'.repeat(64),
      },
    });
    expect(badRestore.statusCode).toBe(400);
    expect(srv.db.db.prepare('SELECT 1 FROM students WHERE student_no = ?').get('20290099')).toBeDefined();

    // 删除该生后使用导出的主密钥通过接口恢复，数据完整找回
    await srv.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/students/20290099',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(srv.db.db.prepare('SELECT 1 FROM students WHERE student_no = ?').get('20290099')).toBeUndefined();

    const goodRestore = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/backups/restore',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        base64: dlBak.rawPayload.toString('base64'),
        master_key_hex: exportedKey.master_key_hex,
      },
    });
    expect(goodRestore.statusCode).toBe(200);
    expect(srv.db.db.prepare('SELECT 1 FROM students WHERE student_no = ?').get('20290099')).toBeDefined();
  });

  it('enforces WebSocket auth, cross-role isolation, password change, and brute-force lockout', async () => {
    // WebSocket 未鉴权 / 错角色 / 篡改令牌均以 1008 关闭
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=teacher`)).toBe(1008);
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=teacher&token=${encodeURIComponent(adminToken)}`)).toBe(1008);
    expect(await expectWsRejected(`${wsBaseUrl}/ws?role=admin&token=invalid.token`)).toBe(1008);

    // 跨角色接口隔离：校本机房运维（如备份）已授权给教师端，但全局账号/授权签发接口仍严格隔离
    const tToAdminOnly = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/teachers',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(tToAdminOnly.statusCode).toBe(403);

    const tToLabOps = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/backups',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(tToLabOps.statusCode).toBe(200);

    const aToControl = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/ses_demo_1/control',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'pause' },
    });
    expect(aToControl.statusCode).toBe(403);

    // 修改密码校验（先测旧密码错误/过短，再修改并恢复）
    const badOld = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { old_password: 'wrong', new_password: 'newpassword1' },
    });
    expect(badOld.statusCode).toBe(400);
    expect(badOld.json().code).toBe('INVALID_CURRENT_PASSWORD');

    const shortPwd = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { old_password: 'teacher123', new_password: '123' },
    });
    expect(shortPwd.statusCode).toBe(400);

    const okChg = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { old_password: 'teacher123', new_password: 'teacherNew456' },
    });
    expect(okChg.statusCode).toBe(200);
    expect(typeof okChg.json().token).toBe('string');
    expect(okChg.json().token.length).toBeGreaterThan(20);

    // 改密后旧令牌必须立即失效（token_version 吊销），但返回的新令牌立即可用（P1-3）
    const revokedOld = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/classes',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(revokedOld.statusCode).toBe(401);
    const freshTokenOk = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/classes',
      headers: { authorization: `Bearer ${okChg.json().token}` },
    });
    expect(freshTokenOk.statusCode).toBe(200);

    // 新密码可登录，再改回原密码并刷新 teacherToken 供后续用例使用
    const relogin = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'teacher', password: 'teacherNew456', role: 'teacher' },
    });
    expect(relogin.statusCode).toBe(200);
    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: { authorization: `Bearer ${relogin.json().token}` },
      payload: { old_password: 'teacherNew456', new_password: 'teacher123' },
    });
    const refreshedTeacher = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'teacher', password: 'teacher123', role: 'teacher' },
    });
    expect(refreshedTeacher.statusCode).toBe(200);
    teacherToken = refreshedTeacher.json().token;

    // 独立隔离账号测试防爆破：先扩容并建测试教师，连错 5 次返回 423 锁定
    await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_full_expansion_40seats.yqlic.json' },
    });
    const mkTeacher = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/teachers',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'locktest', display_name: '锁定测试教师', password: 'correctPassword' },
    });
    expect(mkTeacher.statusCode).toBe(200);

    for (let i = 1; i <= 4; i++) {
      const r = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'locktest', password: `wrong_${i}`, role: 'teacher' },
      });
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('E107');
    }
    const r5 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'locktest', password: 'wrong_5', role: 'teacher' },
    });
    expect(r5.statusCode).toBe(423);
    expect(r5.json().locked).toBe(true);

    // 锁定期间即使输入正确密码也必须被拦截
    const lockedTry = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'locktest', password: 'correctPassword', role: 'teacher' },
    });
    expect(lockedTry.statusCode).toBe(423);
    expect(lockedTry.json().retry_after_s).toBeGreaterThan(0);
  });

  it('executes full classroom control lifecycle with live WebSocket pushes, snapshots, FIFO help, work return & auto-submit', async () => {
    // 创建包含 2 个单元的备课计划并开课
    const planRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/lesson-plans',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        class_id: 'cls_3_2',
        title: '课堂控制全链路测试计划',
        units: [
          { unit_id: 'BASE-XQ-03', level: 2, allowed_blocks: ['start_task', 'goto', 'photo', 'back_to_start'], open_params: ['speed', 'safety_distance'] },
          { unit_id: 'BASE-XQ-04', level: 2, allowed_blocks: ['start_task', 'goto', 'photo', 'back_to_start'], open_params: ['speed'] },
        ],
      },
    });
    expect(planRes.statusCode).toBe(200);
    const planId = planRes.json().plan_id as string;

    const startRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { class_id: 'cls_3_2', plan_id: planId },
    });
    expect(startRes.statusCode).toBe(200);
    const sessionId = startRes.json().session_id as string;
    const classCode = startRes.json().class_code as string;

    // 7 号座与 3 号座入座
    const join7 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 7, class_code: classCode, client_id: 'ctrl_s7' },
    });
    expect(join7.statusCode).toBe(200);
    let claimToken7 = join7.json().claim_token as string;
    const join3 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 3, class_code: classCode, client_id: 'ctrl_s3' },
    });
    expect(join3.statusCode).toBe(200);
    const claimToken3 = join3.json().claim_token as string;

    // 连接真实学生 WebSocket（携带合法 claim_token）与教师 WebSocket
    const student7Ws = await connectWs(
      `${wsBaseUrl}/ws?role=student&session_id=${encodeURIComponent(sessionId)}&seat_no=7&claim_token=${encodeURIComponent(claimToken7)}`,
    );
    const teacherWs = await connectWs(`${wsBaseUrl}/ws?role=teacher&token=${encodeURIComponent(teacherToken)}&session_id=${encodeURIComponent(sessionId)}`);

    try {
      // 1. 未知控制指令返回 400
      const unknownCtrl = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'invalid_action' },
      });
      expect(unknownCtrl.statusCode).toBe(400);

      // 2. 全班暂停 & 恢复（验证学生 WS 实时收到 pause_all）
      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'pause' },
      });
      const pauseEv = await student7Ws.waitForEvent((m) => m.event === 'pause_all' && m.paused === true);
      expect(pauseEv.session_id).toBe(sessionId);

      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'resume' },
      });
      const resumeEv = await student7Ws.waitForEvent((m) => m.event === 'pause_all' && m.paused === false);
      expect(resumeEv.paused).toBe(false);

      // 3. 全部复位（reset_all）
      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'reset_all' },
      });
      const resetEv = await student7Ws.waitForEvent((m) => m.event === 'reset_all');
      expect(resetEv.session_id).toBe(sessionId);

      // 4. 学生保存作品后，测试全班清空（未二次确认拦截 400；确认后自动快照 + 清空推送）
      const customProg: Program = {
        program_version: '1.0',
        unit_id: 'BASE-XQ-03',
        view: 'blocks',
        blocks: [
          { type: 'start_task' },
          { type: 'goto', params: { anchor: 'p1', speed: 0.7 } },
          { type: 'photo' },
        ],
      };
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/works',
        payload: { session_id: sessionId, seat_no: 7, claim_token: claimToken7, unit_id: 'BASE-XQ-03', program: customProg, params: { speed: 0.7 } },
      });

      const unconfirmedClear = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'clear_all', confirmed: false },
      });
      expect(unconfirmedClear.statusCode).toBe(400);

      const confirmedClear = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'clear_all', confirmed: true },
      });
      expect(confirmedClear.statusCode).toBe(200);
      await student7Ws.waitForEvent((m) => m.event === 'clear_all');

      // 通过投屏重放接口 IF-10 校验已自动保存清空前快照（TE-12）
      const replayRes = await srv.app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${sessionId}/replay?seat_no=7`,
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      expect(replayRes.statusCode).toBe(200);
      const replayJson = replayRes.json();
      expect(replayJson.snapshots.length).toBeGreaterThanOrEqual(1);
      expect(replayJson.snapshots[0].reason).toContain('自动快照');
      expect(replayJson.snapshots[0].program.blocks).toHaveLength(3);

      // 5. 求助队列（FIFO）与教师处理推送（IF-28）
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/help',
        payload: { session_id: sessionId, seat_no: 3, claim_token: claimToken3, unit_id: 'BASE-XQ-03', active: true },
      });
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/help',
        payload: { session_id: sessionId, seat_no: 7, claim_token: claimToken7, unit_id: 'BASE-XQ-03', active: true },
      });
      const activeDash = (
        await srv.app.inject({
          method: 'GET',
          url: '/api/v1/sessions/active',
          headers: { authorization: `Bearer ${teacherToken}` },
        })
      ).json();
      expect(activeDash.help_queue.map((h: { seat_no: number }) => h.seat_no)).toEqual([3, 7]);

      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/help/7/resolve`,
        headers: { authorization: `Bearer ${teacherToken}` },
      });
      const helpResEv = await student7Ws.waitForEvent((m) => m.event === 'help_resolved');
      expect(helpResEv.seat_no).toBe(7);

      // 6. 作品提交与教师退回（IF-28）
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/works',
        payload: { session_id: sessionId, seat_no: 7, claim_token: claimToken7, unit_id: 'BASE-XQ-03', program: customProg, params: { speed: 0.7 }, submit: true },
      });
      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/works/7/return`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { unit_id: 'BASE-XQ-03' },
      });
      const retEv = await student7Ws.waitForEvent((m) => m.event === 'work_returned');
      expect(retEv.unit_id).toBe('BASE-XQ-03');
      expect(srv.db.getSeatWork(sessionId, 7, 'BASE-XQ-03')?.status).toBe('returned');

      // 7. 临时调座（最多 2 人）与缺勤标记
      const badSeat = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'temp_seat', seat_no: 7, student_nos: ['a', 'b', 'c'] },
      });
      expect(badSeat.statusCode).toBe(400);

      const okSeat = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'temp_seat', seat_no: 7, student_nos: ['20230207'] },
      });
      expect(okSeat.statusCode).toBe(200);
      await student7Ws.waitForEvent((m) => m.event === 'seating_updated' && m.seat_no === 7);

      const absOn = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'toggle_absent', student_no: '20230208', absent: true },
      });
      expect(absOn.statusCode).toBe(200);

      // 8. 下发/切换下一单元（dispatch_unit）
      const badDispatch = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'dispatch_unit', unit_index: 9 },
      });
      expect(badDispatch.statusCode).toBe(400);

      const okDispatch = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'dispatch_unit', unit_index: 1 },
      });
      expect(okDispatch.statusCode).toBe(200);
      const dispEv = await student7Ws.waitForEvent((m) => m.event === 'dispatch_unit');
      expect(dispEv.unit_id).toBe('BASE-XQ-04');
      expect(dispEv.unit_index).toBe(1);

      // 确认教师端 WS 确实收到了实时看板推送
      const dashEv = await teacherWs.waitForEvent((m) => m.event === 'dashboard_refresh');
      expect(dashEv.session_id).toBe(sessionId);

      // 8.5 全班防脱离锁屏、单座锁定/解锁、强制唤回与学生切屏脱离告警
      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'focus_lock' },
      });
      const focusLockEv = await student7Ws.waitForEvent((m) => m.event === 'focus_lock' && m.locked === true);
      expect(focusLockEv.session_id).toBe(sessionId);

      // 学生上报窗口失焦（切屏/脱离），教师端看板实时收到 focused=false 与 away_count=1
      student7Ws.ws.send(JSON.stringify({ type: 'focus_state', focused: false }));
      const awayDashEv = await teacherWs.waitForEvent((m) => {
        if (m.event !== 'dashboard_refresh' || !Array.isArray(m.seats)) return false;
        const s7 = (m.seats as Array<{ seat_no: number; focused: boolean; away_count: number }>).find((x) => x.seat_no === 7);
        return Boolean(s7 && s7.focused === false && s7.away_count === 1);
      });
      expect(awayDashEv.focus_locked).toBe(true);

      // 教师单独锁定 7 号机位并发送强制唤回
      const badSeatLock = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'lock_seat', seat_no: 99 },
      });
      expect(badSeatLock.statusCode).toBe(400);

      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'lock_seat', seat_no: 7 },
      });
      const seatLockEv = await student7Ws.waitForEvent((m) => m.event === 'seat_lock' && m.seat_no === 7 && m.locked === true);
      expect(seatLockEv.locked).toBe(true);

      // 重连/刷新入座时（携带同客户端 claim_token）仍准确下发 focus_locked 与 seat_locked 状态，且不断开同会话 WS
      const rejoin7 = (
        await srv.app.inject({
          method: 'POST',
          url: '/api/v1/student/join',
          payload: { seat_no: 7, class_code: classCode, client_id: 'ctrl_s7', claim_token: claimToken7 },
        })
      ).json();
      expect(rejoin7.focus_locked).toBe(true);
      expect(rejoin7.seat_locked).toBe(true);
      claimToken7 = rejoin7.claim_token as string;

      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'recall_seat', seat_no: 7 },
      });
      const recallEv = await student7Ws.waitForEvent((m) => m.event === 'force_recall' && m.seat_no === 7);
      expect(recallEv.session_id).toBe(sessionId);

      // 解锁 7 号机位并解除防脱离
      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'unlock_seat', seat_no: 7 },
      });
      await student7Ws.waitForEvent((m) => m.event === 'seat_lock' && m.seat_no === 7 && m.locked === false);

      await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'focus_unlock' },
      });
      await student7Ws.waitForEvent((m) => m.event === 'focus_lock' && m.locked === false);

      const lastOnlineWork = srv.db.getSeatWork(sessionId, 7, 'BASE-XQ-03')!;
      const saveWork = (savedAt: string, speed: number, submit = false) => srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/works',
        payload: {
          session_id: sessionId,
          seat_no: 7,
          claim_token: claimToken7,
          unit_id: 'BASE-XQ-03',
          program: lastOnlineWork.program,
          params: { ...lastOnlineWork.params, speed },
          saved_at: savedAt,
          submit,
        },
      });
      const savedTime = Date.parse(lastOnlineWork.saved_at);
      const obsoleteSave = await saveWork(new Date(savedTime - 1).toISOString(), 0.2);
      expect(obsoleteSave.json().skipped_stale).toBe(true);
      expect(srv.db.getSeatWork(sessionId, 7, 'BASE-XQ-03')?.params).toEqual(lastOnlineWork.params);

      srv.db.db.exec(`
        CREATE TRIGGER fail_replacement_for_test BEFORE INSERT ON sessions
        BEGIN SELECT RAISE(ABORT, 'failed test write'); END;
      `);
      try {
        const replacement = await srv.app.inject({
          method: 'POST',
          url: '/api/v1/sessions/start',
          headers: { authorization: `Bearer ${teacherToken}` },
          payload: { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' },
        });
        expect(replacement.statusCode).toBe(500);
        expect(srv.db.db.prepare('SELECT status FROM sessions WHERE session_id = ?').get(sessionId)?.status).toBe('active');
        expect(srv.db.getSeatWork(sessionId, 7, 'BASE-XQ-03')?.status).toBe(lastOnlineWork.status);
      } finally {
        srv.db.db.exec('DROP TRIGGER fail_replacement_for_test');
      }

      // 9. 下课收作品（TE-09）：未提交/退回作品自动提交，之后禁止再控制
      const endRes = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'end' },
      });
      expect(endRes.statusCode).toBe(200);
      await student7Ws.waitForEvent((m) => m.event === 'session_ended');

      const finalWork = srv.db.getSeatWork(sessionId, 7, 'BASE-XQ-03');
      expect(finalWork?.status).toBe('submitted');
      expect(finalWork?.auto_submitted).toBe(true);
      expect(finalWork?.saved_at).toBe(lastOnlineWork.saved_at);
      const resynced = await saveWork(new Date(savedTime + 1).toISOString(), 0.8, true);
      expect(resynced.json()).toMatchObject({ ok: true, status: 'submitted' });
      expect(srv.db.getSeatWork(sessionId, 7, 'BASE-XQ-03')).toMatchObject({
        params: { speed: 0.8 },
        auto_submitted: false,
      });

      const postEndCtrl = await srv.app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${sessionId}/control`,
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { action: 'pause' },
      });
      expect(postEndCtrl.statusCode).toBe(400);
    } finally {
      student7Ws.close();
      teacherWs.close();
    }
  });

  it('controls remote support window clamping & audit trail (SV-13)', async () => {
    const onRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/remote-support',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true, duration_hours: 99, purpose: '加密与控制专项排查' },
    });
    expect(onRes.statusCode).toBe(200);
    expect(onRes.json().enabled).toBe(true);
    const expiresMs = new Date(onRes.json().expires_at).getTime() - Date.now();
    // 上限限制为 24 小时
    expect(expiresMs).toBeLessThanOrEqual(24 * 3600 * 1000 + 5000);
    expect(expiresMs).toBeGreaterThan(23 * 3600 * 1000);

    const offRes = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/remote-support',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: false },
    });
    expect(offRes.statusCode).toBe(200);
    expect(offRes.json().enabled).toBe(false);

    const logs = (
      await srv.app.inject({
        method: 'GET',
        url: '/api/v1/admin/logs',
        headers: { authorization: `Bearer ${adminToken}` },
      })
    ).json();
    expect(logs.remote_support_logs.length).toBeGreaterThanOrEqual(2);
    expect(logs.remote_support_logs[0].action).toBe('disable');
    expect(logs.remote_support_logs[1].action).toBe('enable');
  });

  it('verifies robot motion parameter controls (speed, safety distance) & control-flow blocks (repeat/wait/if_else/stop)', () => {
    const bundle = getUnitBundle('BASE-XQ-03')!;
    const scene = getSceneDefinition(bundle.task.scene.scene_id);

    // 速度参数控制：高速严格快于低速且均无碰撞完成
    const slowBackend = new LightweightKinematicBackend();
    slowBackend.loadScene(scene, bundle.task.scene.anchors);
    const slowRes = slowBackend.executeProgram(bundle.task, bundle.referenceProgram, { speed: 0.4 });

    const fastBackend = new LightweightKinematicBackend();
    fastBackend.loadScene(scene, bundle.task.scene.anchors);
    const fastRes = fastBackend.executeProgram(bundle.task, bundle.referenceProgram, { speed: 0.85 });

    expect(slowRes.outcome).toBe('completed');
    expect(fastRes.outcome).toBe('completed');
    expect(fastRes.durationS).toBeLessThan(slowRes.durationS);

    // 安全距离参数控制：更大安全距离更早触发 obstacle_wait
    const guardProg: Program = {
      program_version: '1.0',
      unit_id: 'BASE-XQ-03',
      view: 'blocks',
      blocks: [
        { type: 'start_task' },
        { type: 'guard_obstacle_stop', params: { safety_distance: 0.3 } },
        { type: 'goto', params: { anchor: 'p2', speed: 0.6 } },
      ],
    };
    const bShort = new LightweightKinematicBackend();
    bShort.loadScene(scene, bundle.task.scene.anchors);
    const rShort = bShort.executeProgram(bundle.task, guardProg, { safety_distance: 0.3 });

    const bLong = new LightweightKinematicBackend();
    bLong.loadScene(scene, bundle.task.scene.anchors);
    const rLong = bLong.executeProgram(bundle.task, guardProg, { safety_distance: 0.9 });

    const tShort = rShort.events.find((e) => e.type === 'obstacle_wait')?.t ?? Infinity;
    const tLong = rLong.events.find((e) => e.type === 'obstacle_wait')?.t ?? Infinity;
    expect(tLong).toBeLessThan(tShort);

    // 流程控制积木：repeat + wait + turn_left + move_forward + if_else + set_var/change_var + stop
    const flowProg: Program = {
      program_version: '1.0',
      unit_id: 'BASE-XQ-03',
      view: 'blocks',
      blocks: [
        { type: 'start_task' },
        { type: 'set_var', params: { var_name: 'count', value: 0 } },
        {
          type: 'repeat',
          params: { times: 2 },
          children: [
            { type: 'wait', params: { seconds: 0.5 } },
            { type: 'turn_left', params: { angle: 45 } },
            { type: 'change_var', params: { var_name: 'count', delta: 1 } },
          ],
        },
        {
          type: 'if_else',
          params: { condition: 'obstacle_within', safety_distance: 0.2 },
          children: [{ type: 'stop' }],
          elseChildren: [{ type: 'move_forward', params: { distance: 0.5, speed: 0.5 } }],
        },
        { type: 'stop' },
      ],
    };
    const bFlow = new LightweightKinematicBackend();
    bFlow.loadScene(scene, bundle.task.scene.anchors);
    const flowRes = bFlow.executeProgram(bundle.task, flowProg, {}, {
      allowedBlocks: ['start_task', 'set_var', 'repeat', 'wait', 'turn_left', 'change_var', 'if_else', 'move_forward', 'stop'],
    });
    expect(flowRes.hadCollision).toBe(false);
    expect(flowRes.frames.length).toBeGreaterThan(20);
    expect(flowRes.durationS).toBeGreaterThanOrEqual(1.5);
  });
});

describe('Commercial Production Mode Security & Activation Lifecycle', () => {
  it('derives deterministic per-machine serials and enforces zero-demo-backdoor activation', async () => {
    // 1. 硬件序列号确定性且跨机唯一
    const s1a = deriveServerSerial('win32:11111111-2222-3333-4444-555555555555');
    const s1b = deriveServerSerial('win32:11111111-2222-3333-4444-555555555555');
    const s2 = deriveServerSerial('win32:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    expect(s1a).toMatch(/^YQSRV-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(s1a).toBe(s1b);
    expect(s1a).not.toBe(s2);

    const otpSample = generateOneTimeSetupPassword();
    expect(otpSample).toMatch(/^YQ-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    // 2. 独立生成一对厂商离线密钥对（仅公钥注入生产服务端）
    const vendorKp = crypto.generateKeyPairSync('ed25519');
    const vendorPubPem = vendorKp.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const vendorPrivPem = vendorKp.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const prodDir = makeTmpDir('yq-arena-prod-');
    const prodSrv = await createArenaServer({
      dataDir: prodDir,
      productionMode: true,
      vendorPublicKeyPem: vendorPubPem,
      serverSerial: s1a,
    });

    try {
      // 严禁在客户机器生成厂商私钥或测试体验包目录
      expect(fs.existsSync(prodSrv.db.vendorKeyDir)).toBe(false);
      expect(fs.existsSync(prodSrv.db.sampleDir)).toBe(false);
      expect(fs.existsSync(prodSrv.db.firstRunPasswordFile)).toBe(true);

      const otpText = fs.readFileSync(prodSrv.db.firstRunPasswordFile, 'utf8');
      const otpMatch = /一次性初始密码[：:]\s*([A-Z0-9-]+)/i.exec(otpText);
      expect(otpMatch).not.toBeNull();
      const firstRunOtp = otpMatch![1];
      expect(firstRunOtp).not.toBe('YQ-INIT-2027');

      // /api/v1/discovery 声明正式生产模式、无测试学校列表、待激活状态
      const disc = (await prodSrv.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
      expect(disc.runtime_mode).toBe('production');
      expect(disc.server_serial).toBe(s1a);
      expect(disc.setup_completed).toBe(false);
      expect(disc.has_valid_license).toBe(false);
      expect(disc.demo_schools).toBeUndefined();

      // 演示后门全部返回 403
      const demoSwitch = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/demo/school',
        payload: { school_name: '金钟小学' },
      });
      expect(demoSwitch.statusCode).toBe(403);

      // 默认密码 admin123 不能登录
      const badAdmin = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'admin', password: 'admin123', role: 'admin' },
      });
      expect(badAdmin.statusCode).toBe(401);

      // 弱密码（<8位或与一次性密码相同）在正式版向导中被拦截
      const weakWiz = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: firstRunOtp,
          new_admin_password: 'short',
          school_name: '深圳南山科技实验小学',
          venue_name: '科创教室 1',
        },
      });
      expect(weakWiz.statusCode).toBe(400);

      // 错序列号授权文件被拒绝（E401，防跨机盗用）
      const wrongSerialLic = signLicensePayload(
        {
          license_id: 'YQEDU-2027-WRONG',
          server_serial: s2,
          school_name: '深圳南山科技实验小学',
          venue_name: '科创教室 1',
          tier: 'maker_classroom',
          tier_label: '科创教室（正式商业授权）',
          modes: ['guided'],
          student_seats: 40,
          teacher_accounts: 3,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: new Date().toISOString(),
        },
        vendorPrivPem,
      );
      const wrongLicRes = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: firstRunOtp,
          new_admin_password: 'StrongAdmin#2027',
          school_name: '深圳南山科技实验小学',
          venue_name: '科创教室 1',
          license_json: wrongSerialLic,
        },
      });
      expect(wrongLicRes.statusCode).toBe(400);
      expect(wrongLicRes.json().code).toBe('E401');

      // 使用厂商离线私钥为本机序列号 s1a 签发正式 40 席位商业授权 -> 激活成功
      const validCommercialLic = signLicensePayload(
        {
          license_id: 'YQEDU-2027-COMMERCIAL',
          server_serial: s1a,
          school_name: '深圳南山科技实验小学',
          venue_name: '科创教室 1',
          tier: 'maker_classroom',
          tier_label: '科创教室（正式商业授权）',
          modes: ['guided'],
          student_seats: 40,
          teacher_accounts: 3,
          packs: [
            { pack_id: 'PACK-BASE-1.0', version: '1.0.0' },
            { pack_id: 'PACK-SCN-PARK-1.0', version: '1.0.0' },
          ],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: new Date().toISOString(),
        },
        vendorPrivPem,
      );
      const actRes = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: firstRunOtp,
          new_admin_password: 'StrongAdmin#2027',
          school_name: '深圳南山科技实验小学',
          venue_name: '科创教室 1',
          license_json: validCommercialLic,
        },
      });
      expect(actRes.statusCode).toBe(200);
      expect(actRes.json().setup_completed).toBe(true);
      expect(actRes.json().has_valid_license).toBe(true);
      const prodAdminToken = actRes.json().token as string;

      // 激活完成后，一次性初始密码明文文件自动销毁！
      expect(fs.existsSync(prodSrv.db.firstRunPasswordFile)).toBe(false);

      // 正式版管理接口严禁下载或快捷导入测试体验包（403）
      const sampleDl = await prodSrv.app.inject({
        method: 'GET',
        url: '/api/v1/admin/samples/license_full_expansion_40seats.yqlic.json',
        headers: { authorization: `Bearer ${prodAdminToken}` },
      });
      expect(sampleDl.statusCode).toBe(403);

      const sampleImp = await prodSrv.app.inject({
        method: 'POST',
        url: '/api/v1/admin/license/import',
        headers: { authorization: `Bearer ${prodAdminToken}` },
        payload: { sample_filename: 'license_full_expansion_40seats.yqlic.json' },
      });
      expect(sampleImp.statusCode).toBe(403);

      const licStatus = (
        await prodSrv.app.inject({
          method: 'GET',
          url: '/api/v1/license/status',
          headers: { authorization: `Bearer ${prodAdminToken}` },
        })
      ).json();
      expect(licStatus.runtime_mode).toBe('production');
      expect(licStatus.sample_packages).toEqual([]);
      expect(licStatus.license.student_seats).toBe(40);
      expect(licStatus.license.school_name).toBe('深圳南山科技实验小学');
    } finally {
      await prodSrv.app.close();
      prodSrv.db.db.close();
      fs.rmSync(prodDir, { recursive: true, force: true });
    }
  });

  it('verifies HQ Java PBKDF2-HMAC-SHA256 teacher hashes cleanly alongside scrypt', () => {
    const salt = Buffer.from('0123456789abcdef');
    const dk = crypto.pbkdf2Sync('TeacherPass@2027', salt, 120000, 32, 'sha256');
    const stored = `pbkdf2$120000$${salt.toString('base64')}$${dk.toString('base64')}`;
    expect(verifyPassword('TeacherPass@2027', stored)).toBe(true);
    expect(verifyPassword('WrongPass', stored)).toBe(false);
    expect(verifyPassword('TeacherPass@2027', 'pbkdf2$0$AAAA$BBBB')).toBe(false);
  });
});
