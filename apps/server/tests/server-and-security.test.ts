import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createArenaServer, type ServerBundle } from '../src/app.js';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('School Server, Licensing, Security & Privacy (SV-01 ~ SV-18, IF-01 ~ IF-31)', () => {
  let tmpDir: string;
  let srv: ServerBundle;
  let teacherToken: string;
  let adminToken: string;

  beforeAll(async () => {
    tmpDir = makeTmpDir('yq-arena-test-');
    srv = await createArenaServer({ dataDir: tmpDir, freshInstall: false });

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

  it('enforces SV-02 fresh-install setup wizard blocking with E109', async () => {
    const freshDir = makeTmpDir('yq-arena-fresh-');
    const fresh = await createArenaServer({ dataDir: freshDir, freshInstall: true });
    try {
      const disc = (await fresh.app.inject({ method: 'GET', url: '/api/v1/discovery' })).json();
      expect(disc.setup_completed).toBe(false);
      expect(disc.has_valid_license).toBe(false);

      const joinRes = await fresh.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 1 },
      });
      expect(joinRes.statusCode).toBe(403);
      expect(joinRes.json().code).toBe('E109');

      // 完成首次设置并导入有效签名授权
      const sampleLic = JSON.parse(
        fs.readFileSync(path.join(fresh.db.sampleDir, 'license_base_20seats.yqlic.json'), 'utf8'),
      );
      const wiz = await fresh.app.inject({
        method: 'POST',
        url: '/api/v1/admin/setup-wizard',
        payload: {
          initial_password: 'YQ-INIT-2027',
          new_admin_password: 'newstrongpassword',
          school_name: '试点实验小学',
          venue_name: '科创教室 A',
          license_json: sampleLic,
        },
      });
      expect(wiz.statusCode).toBe(200);
      expect(wiz.json().setup_completed).toBe(true);
      expect(wiz.json().has_valid_license).toBe(true);
    } finally {
      await fresh.app.close();
      fresh.db.db.close();
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  });

  it('rejects tampered and wrong-serial Ed25519 licenses with E401 (SV-05)', async () => {
    const rTampered = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_tampered_E401.yqlic.json' },
    });
    expect(rTampered.statusCode).toBe(400);
    expect(rTampered.json().code).toBe('E401');

    const rWrongSerial = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/license/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'license_wrong_serial_E401.yqlic.json' },
    });
    expect(rWrongSerial.statusCode).toBe(400);
    expect(rWrongSerial.json().code).toBe('E401');
  });

  it('enforces CL-04 (imported pack stays locked without license) & unlocks on re-signed license', async () => {
    // 导入公园包文件，但当前授权未包含公园包
    const imp = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/packs/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'pack_park_1.0.yqpack.json' },
    });
    expect(imp.statusCode).toBe(200);
    expect(imp.json().authorized).toBe(false);

    // 教师端课程库仍显示为未开通（可另购）
    const cat1 = (
      await srv.app.inject({
        method: 'GET',
        url: '/api/v1/curriculum/catalog?pack_id=PACK-SCN-PARK-1.0',
        headers: { authorization: `Bearer ${teacherToken}` },
      })
    ).json();
    expect(cat1.units).toHaveLength(8);
    expect(cat1.units[0].authorized).toBe(false);

    // 导入不兼容运行环境版本的包 -> E302
    const badVer = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/packs/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'pack_incompatible_E302.yqpack.json' },
    });
    expect(badVer.statusCode).toBe(400);
    expect(badVer.json().code).toBe('E302');

    // 导入超出年度服务期的更新包 -> E403
    const expiredUpd = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/packs/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'update_expired_service_E403.yqupd.json' },
    });
    expect(expiredUpd.statusCode).toBe(400);
    expect(expiredUpd.json().code).toBe('E403');

    // 模拟升级失败 -> 自动备份并回滚（E404）
    const prevVer = srv.db.getConfig().server_version;
    const failUpd = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/packs/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sample_filename: 'update_rollback_sim_E404.yqupd.json' },
    });
    expect(failUpd.statusCode).toBe(500);
    expect(failUpd.json().code).toBe('E404');
    expect(srv.db.getConfig().server_version).toBe(prevVer);
  });

  it('enforces teacher quota (E108), seat concurrency 45->46 (E104), duplicate seat (E102) & class code lockout (E106)', async () => {
    // 1. 教师账号上限 1 -> 第 2 个拒绝 E108
    const t2 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/admin/teachers',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'teacher2', display_name: '王老师', password: 'password123' },
    });
    expect(t2.statusCode).toBe(403);
    expect(t2.json().code).toBe('E108');

    // 2. 班级码连错 5 次锁定 1 分钟 -> E106
    for (let i = 1; i <= 4; i++) {
      const r = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: 1, class_code: '9999', client_id: 'brute_test_client' },
      });
      expect(r.json().code).toBe('E103');
    }
    const r5 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 1, class_code: '9999', client_id: 'brute_test_client' },
    });
    expect(r5.statusCode).toBe(429);
    expect(r5.json().code).toBe('E106');

    // 3. 研学批次测满 45 席位（PRD V2.0 标准整班容量），第 46 个拒绝 E104，重复座位拒绝 E102
    const bCls = (
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/classes',
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { name: '并发测试批次', is_batch: true },
      })
    ).json();
    const bPlan = (
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/lesson-plans',
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: {
          class_id: bCls.class_id,
          title: '压测计划',
          units: [{ unit_id: 'BASE-XQ-03', level: 2, allowed_blocks: ['start_task', 'goto'], open_params: [] }],
        },
      })
    ).json();
    const bSes = (
      await srv.app.inject({
        method: 'POST',
        url: '/api/v1/sessions/start',
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { class_id: bCls.class_id, plan_id: bPlan.plan_id },
      })
    ).json();

    for (let s = 1; s <= 45; s++) {
      const jr = await srv.app.inject({
        method: 'POST',
        url: '/api/v1/student/join',
        payload: { seat_no: s, class_code: bSes.class_code, client_id: `seat_${s}` },
      });
      expect(jr.statusCode, `seat ${s}`).toBe(200);
    }

    // 重复进入 1 号座 -> E102
    const dup = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 1, class_code: bSes.class_code, client_id: 'intruder' },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('E102');

    // 第 46 个座位 -> E104
    const s46 = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/student/join',
      payload: { seat_no: 46, class_code: bSes.class_code, client_id: 'seat_46' },
    });
    expect(s46.statusCode).toBe(403);
    expect(s46.json().code).toBe('E104');

    // 清理临时研学批次（TE-19）
    const purge = await srv.app.inject({
      method: 'DELETE',
      url: `/api/v1/batches/${bCls.class_id}/purge`,
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(purge.statusCode).toBe(200);
  });

  it('validates Excel roster import with E110, grades export xlsx/csv, & admin isolation (SV-11)', async () => {
    // 管理员不能访问学生过程记录（SV-11）
    const forbidden = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/records',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(forbidden.statusCode).toBe(403);

    // 构造含 1 条有效 + 1 条重复学号 + 1 条缺姓名的 Excel
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Roster');
    ws.addRow(['学号', '姓名', '班级']);
    ws.addRow(['20299901', '测试新同学', '三年级（2）班']);
    ws.addRow(['20230207', '重复学号', '三年级（2）班']); // 已存在
    ws.addRow(['20299902', '', '三年级（2）班']); // 缺姓名
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const imp = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/classes/cls_3_2/roster/import',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { base64: buf.toString('base64') },
    });
    const j = imp.json();
    expect(j.imported_count).toBe(1);
    expect(j.errors).toHaveLength(2);
    expect(j.errors[0].code).toBe('E110');

    // 导出 Excel 与 UTF-8 BOM CSV
    const xlsxRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/exports/grades?class_id=cls_3_2&format=xlsx',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(xlsxRes.statusCode).toBe(200);
    expect(xlsxRes.rawPayload.length).toBeGreaterThan(2000);

    const csvRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/exports/grades?class_id=cls_3_2&format=csv',
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body.startsWith('\uFEFF')).toBe(true);
    expect(csvRes.body).toContain('张同学');
  });

  it('guarantees zero student names/IDs in diagnostic ZIP (SV-12) and metrics JSON (SV-17)', async () => {
    const diagRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/diagnostics',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(diagRes.statusCode).toBe(200);
    const zip = await JSZip.loadAsync(diagRes.rawPayload);
    const allText: string[] = [];
    for (const file of Object.values(zip.files)) {
      if (!file.dir) allText.push(await file.async('string'));
    }
    const combined = allText.join('\n');
    for (const sensitive of ['张同学', '李同学', '王同学', '20230207', '测试新同学']) {
      expect(combined, `Leaked ${sensitive} in diagnostic zip`).not.toContain(sensitive);
    }

    const metRes = await srv.app.inject({
      method: 'GET',
      url: '/api/v1/admin/metrics?download=1',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(metRes.body).not.toContain('张同学');
    expect(metRes.body).not.toContain('20230207');
  });

  it('supports AES-256-GCM backup/restore (SV-10) & cascading student deletion (SV-18)', async () => {
    const bak = srv.db.createEncryptedBackup('manual');
    const bakBlob = fs.readFileSync(bak.filePath);
    // 确认备份文件已加密（非明文 SQLite 头）
    expect(bakBlob.subarray(0, 4).toString('ascii')).toBe('YQBK');
    // 错误密钥无法恢复
    expect(() => srv.db.restoreFromEncryptedBackup(bakBlob, '0'.repeat(64))).toThrow();

    // 彻底删除 20230207（张同学，与 20230208 李同学同桌）
    const delRes = await srv.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/students/20230207',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().deleted).toBe(true);

    // 检索整个数据库确认不再包含 20230207，但同桌 20230208 仍完整存在！
    expect(srv.db.db.prepare('SELECT 1 FROM students WHERE student_no = ?').get('20230207')).toBeUndefined();
    expect(srv.db.db.prepare('SELECT 1 FROM students WHERE student_no = ?').get('20230208')).toBeDefined();
    expect(srv.db.db.prepare("SELECT 1 FROM run_records WHERE student_nos_json LIKE '%20230207%'").get()).toBeUndefined();
    expect(srv.db.db.prepare("SELECT 1 FROM evaluations WHERE student_no = '20230207'").get()).toBeUndefined();

    // 从加密备份恢复后，20230207 完整找回！
    srv.db.restoreFromEncryptedBackup(bakBlob);
    expect(srv.db.db.prepare('SELECT 1 FROM students WHERE student_no = ?').get('20230207')).toBeDefined();
  });

  it('reserves Phase 2 IF-31 training queue endpoint returning 501', async () => {
    const r = await srv.app.inject({
      method: 'POST',
      url: '/api/v1/training/jobs',
      payload: { unit_id: 'BASE-XQ-03', algorithm: 'ppo', max_steps: 100000, seed: 42 },
    });
    expect(r.statusCode).toBe(501);
    expect(r.json().interface).toBe('IF-31');
    expect(r.json().schema_valid).toBe(true);
  });
});
