import fs from 'node:fs';
import path from 'node:path';
import {
  APP_VERSION,
  CURRICULUM_VERSION_DEFAULT,
  DEFAULT_STUDENT_SEATS,
  RUNTIME_VERSION,
  type LessonPlan,
  type LicensePayload,
} from '@yq-edu/shared';
import { COURSE_PACK_CATALOG, getSceneDefinition, getUnitBundle } from '@yq-edu/curriculum';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import {
  encryptString,
  generateMasterKeyHex,
  hashPassword,
  signCoursePack,
  signLicensePayload,
  signUpdatePack,
  signVoucherPayload,
} from '../crypto.js';
import { generateOneTimeSetupPassword } from '../machine-id.js';
import { DEFAULT_DEMO_SCHOOL, DEFAULT_SERVER_SERIAL, type ArenaDatabase } from '../db.js';

  export function bootstrapArenaDatabase(host: ArenaDatabase, freshInstall: boolean, serverSerial = DEFAULT_SERVER_SERIAL): void {
    const now = new Date().toISOString();
    const masterKey = generateMasterKeyHex();
    const tokenSecret = generateMasterKeyHex();
    const initialOtp = host.productionMode ? generateOneTimeSetupPassword() : 'YQ-INIT-2027';

    host.db
      .prepare(
        `INSERT INTO server_config (
          id, server_serial, school_name, venue_name, network_address, setup_completed,
          server_version, runtime_version, client_version, curriculum_version_label,
          master_key_hex, token_secret_hex, remote_support_enabled, initial_admin_otp,
          last_backup_at, last_backup_status
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        serverSerial,
        freshInstall ? '未设置学校' : DEFAULT_DEMO_SCHOOL,
        freshInstall ? '未设置场地' : '信息科技教室 1',
        'http://127.0.0.1:8780',
        freshInstall ? 0 : 1,
        APP_VERSION,
        RUNTIME_VERSION,
        APP_VERSION,
        CURRICULUM_VERSION_DEFAULT,
        masterKey,
        tokenSecret,
        freshInstall ? initialOtp : null,
        freshInstall ? null : now,
        freshInstall ? null : '成功',
      );

    // 预装基础课程库资源（SV-01）
    const basePack = COURSE_PACK_CATALOG[0];
    host.db
      .prepare('INSERT INTO installed_packs (pack_id, version, manifest_json, imported_at) VALUES (?, ?, ?, ?)')
      .run(basePack.pack_id, basePack.version, JSON.stringify(basePack), now);

    // 管理员账号
    host.db
      .prepare(
        `INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', ?, 1, ?, ?)`,
      )
      .run(
        'usr_admin',
        'admin',
        '实验室管理员',
        hashPassword(freshInstall ? initialOtp : 'admin123'),
        now,
        now,
      );

    if (freshInstall) {
      if (host.productionMode) {
        try {
          const guide = [
            '==============================================================',
            'YQ Arena 具身智能教育实训平台 · 首次初始化一次性凭据',
            '==============================================================',
            `设备序列号：${serverSerial}`,
            `管理员账号：admin`,
            `一次性初始密码：${initialOtp}`,
            '',
            '激活步骤：',
            '1. 将上方「设备序列号」发给元企科技获取本机专属离线授权文件。',
            '2. 打开浏览器或客户端进入「首次设置向导」，输入一次性初始密码、设置新管理员密码并导入离线授权文件。',
            '3. 完成初始化后，本文件将自动销毁以确保安全。',
            '==============================================================',
          ].join('\n');
          fs.writeFileSync(host.firstRunPasswordFile, guide, { encoding: 'utf8', mode: 0o600 });
        } catch {
          // ignore file write issues
        }
      }
      host.logAudit('system', 'admin', 'factory_preinstall', `出厂预装完成，序列号 ${serverSerial}，等待首次设置向导`);
      return;
    }

    // 测试/出厂就绪模式：签发 PRD V2.0 标准 45 席整班离线授权（EDU-H1 永久买断）
    const licensePayload: LicensePayload = {
      license_id: 'EDUH1-2027-000123',
      school_name: DEFAULT_DEMO_SCHOOL,
      venue_name: '信息科技教室 1',
      server_serial: serverSerial,
      tier: 'maker_classroom',
      tier_label: '科创教室 45 席永久买断版（EDU-H1）',
      modes: ['guided'],
      student_seats: DEFAULT_STUDENT_SEATS,
      teacher_accounts: 1,
      packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
      service_start_date: '2026-09-01',
      service_end_date: '2027-08-31',
      issued_at: '2026-12-16T08:00:00.000Z',
      license_type: 'perpetual',
      sku: 'EDU-H1',
      expire_at: null,
      watermark_text: null,
      meter_enabled: false,
      country_code: 'CN',
      locale: 'zh-CN',
      enabled_packs: ['PACK-BASE-1.0'],
      service_until: '2027-08-31',
    };
    const vendorPriv = host.getVendorPrivateKeyPem();
    if (vendorPriv) {
      const signedLic = signLicensePayload(licensePayload, vendorPriv, 'yq-license-v2');
      host.db
        .prepare('INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?, ?, ?, 1)')
        .run(licensePayload.license_id, JSON.stringify(signedLic), now);
    }

    // 默认教师账号（1个，契合基础授权配额）
    host.db
      .prepare(
        `INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at)
         VALUES (?, ?, ?, 'teacher', ?, 1, ?, ?)`,
      )
      .run('usr_teacher_1', 'teacher', '陈老师', hashPassword('teacher123'), now, now);

    // PRD V2.0：预登记 01-45 号机位（固定内网 IP 段 + 兼容可选 MAC，消除旧版 E501 历史包袱）
    const insertSeat = host.db.prepare(
      'INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
    );
    for (let i = 1; i <= DEFAULT_STUDENT_SEATS; i++) {
      const hex = i.toString(16).padStart(2, '0').toUpperCase();
      insertSeat.run(
        i,
        `00:1A:2B:07:01:${hex}`,
        `192.168.10.${100 + i}`,
        'ip',
        `${String(i).padStart(2, '0')} 号机位`,
        now,
        APP_VERSION,
      );
    }

    // 班级 1：三年级（2）班（精确对应线框图 W07/W10/W11）
    host.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at)
         VALUES ('cls_3_2', '三年级（2）班', '三年级', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?)`,
      )
      .run(now);
    // 班级 2：五年级（1）班
    host.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at)
         VALUES ('cls_5_1', '五年级（1）班', '五年级', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?)`,
      )
      .run(now);
    // 班级 3：高一（3）班（用于测试第四档评分权重与 Python 对照视图）
    host.db
      .prepare(
        `INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at)
         VALUES ('cls_10_3', '高一（3）班', '高一', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?)`,
      )
      .run(now);

    const insertStudent = host.db.prepare(
      'INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const enc = (s: string) => encryptString(s, masterKey);

    const cls32Students: Array<[string, string]> = [
      ['20230201', '王同学'],
      ['20230202', '赵同学'],
      ['20230203', '钱同学'],
      ['20230204', '孙同学'],
      ['20230205', '周同学'],
      ['20230206', '吴同学'],
      ['20230207', '张同学'],
      ['20230208', '李同学'],
      ['20230209', '郑同学'],
      ['20230210', '陈同学'],
      ['20230211', '褚同学'],
      ['20230212', '卫同学'],
      ['20230213', '蒋同学'],
      ['20230214', '沈同学'],
      ['20230215', '韩同学'],
      ['20230216', '杨同学'],
      ['20230217', '朱同学'],
      ['20230218', '秦同学'],
      ['20230219', '尤同学'],
      ['20230220', '许同学'],
      // 未排座 2 人（对应线框图 W07 右侧拖拽池）
      ['20230221', '何同学'],
      ['20230222', '吕同学'],
    ];
    for (const [no, name] of cls32Students) {
      insertStudent.run(no, enc(name), 'cls_3_2', 'active', now);
    }

    const seatAssignments: Array<[number, string[]]> = [
      [1, ['20230201']],
      [2, ['20230202', '20230203']],
      [3, ['20230204']],
      [4, ['20230205']],
      [5, ['20230206']],
      [6, ['20230209']],
      [7, ['20230207', '20230208']], // 07 号座位：张同学、李同学（线框图 W01/W07/W10）
      [8, ['20230210']],
      [9, ['20230211']],
      [10, ['20230212']],
      [11, ['20230213']],
      [12, ['20230214']],
      [13, ['20230215']],
      [14, ['20230216']],
      [15, ['20230217']],
      [16, ['20230218']],
      [17, ['20230219']],
      [18, ['20230220']],
      [19, []],
      [20, []],
    ];
    const insertSeatMap = host.db.prepare(
      'INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES (?, ?, ?)',
    );
    for (const [sno, nos] of seatAssignments) {
      insertSeatMap.run('cls_3_2', sno, JSON.stringify(nos));
    }

    // 五年级（1）班与高一（3）班学生
    for (let i = 1; i <= 8; i++) {
      const no5 = `2021010${i}`;
      insertStudent.run(no5, enc(`林小${i}`), 'cls_5_1', 'active', now);
      insertSeatMap.run('cls_5_1', i, JSON.stringify([no5]));
      const no10 = `2026100${i}`;
      insertStudent.run(no10, enc(`周明${i}`), 'cls_10_3', 'active', now);
      insertSeatMap.run('cls_10_3', i, JSON.stringify([no10]));
    }

    // 课堂计划（对应线框图 W09：第 2 课 = 巡检三个点位 + 绕开快递箱）
    const planXq: LessonPlan = {
      plan_id: 'plan_xq_lesson2',
      class_id: 'cls_3_2',
      title: '第 2 课 · 小区巡检与避障',
      units: [
        {
          unit_id: 'BASE-XQ-03',
          level: 2,
          allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'repeat', 'back_to_start'],
          open_params: [
            { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.5, default: 0.5, step: 0.1, unit: 'm' },
            { name: 'speed', label: '速度', block: 'goto', min: 0.2, max: 1.0, default: 0.5, step: 0.1, unit: 'm/s' },
          ],
          enable_python_view: false,
        },
        {
          unit_id: 'BASE-XQ-02',
          level: 2,
          allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'photo', 'back_to_start'],
          open_params: [
            { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.2, default: 0.5, step: 0.1, unit: 'm' },
            { name: 'speed', label: '速度', block: 'goto', min: 0.3, max: 0.8, default: 0.5, step: 0.1, unit: 'm/s' },
          ],
          enable_python_view: false,
        },
      ],
      created_by: '陈老师',
      prep_duration_s: 215,
      created_at: now,
      updated_at: now,
    };

    const planArm: LessonPlan = {
      plan_id: 'plan_cc_arm',
      class_id: 'cls_5_1',
      title: '第 3 课 · 机械臂颜色分拣',
      units: [
        {
          unit_id: 'BASE-CC-01',
          level: 1,
          allowed_blocks: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose'],
          open_params: [
            { name: 'grasp_height_cm', label: '抓取高度', block: 'pick', min: 0, max: 8, default: 2, step: 1, unit: 'cm' },
          ],
          enable_python_view: false,
        },
        {
          unit_id: 'BASE-CC-02',
          level: 2,
          allowed_blocks: ['start_task', 'move_above_object', 'move_to_target', 'pick', 'place', 'reset_pose', 'recognize_color', 'photo'],
          open_params: [
            { name: 'grasp_height_cm', label: '抓取高度', block: 'pick', min: 0, max: 8, default: 2, step: 1, unit: 'cm' },
          ],
          enable_python_view: false,
        },
      ],
      created_by: '陈老师',
      prep_duration_s: 168,
      created_at: now,
      updated_at: now,
    };

    const planHigh: LessonPlan = {
      plan_id: 'plan_hs_l4',
      class_id: 'cls_10_3',
      title: '探究课 · 夜间巡检与评分权重',
      units: [
        {
          unit_id: 'BASE-XQ-06',
          level: 4,
          allowed_blocks: ['start_task', 'goto', 'guard_obstacle_stop', 'read_meter', 'photo', 'if_do', 'wait', 'repeat', 'back_to_start', 'set_var', 'change_var'],
          open_params: [
            { name: 'speed', label: '速度', block: 'goto', min: 0.2, max: 1.0, default: 0.7, step: 0.1, unit: 'm/s' },
            { name: 'safety_distance', label: '安全距离', block: 'guard_obstacle_stop', min: 0.2, max: 1.5, default: 0.6, step: 0.1, unit: 'm' },
          ],
          enable_python_view: true,
          weight_ranges: {
            完成: { min: 0.3, max: 0.8, default: 0.6 },
            用时: { min: 0.1, max: 0.5, default: 0.2 },
            无碰撞: { min: 0.1, max: 0.5, default: 0.2 },
          },
        },
      ],
      created_by: '陈老师',
      prep_duration_s: 290,
      created_at: now,
      updated_at: now,
    };

    const insertPlan = host.db.prepare(
      'INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const p of [planXq, planArm, planHigh]) {
      insertPlan.run(p.plan_id, p.class_id, p.title, JSON.stringify(p.units), p.created_by, p.prep_duration_s, p.created_at, p.updated_at);
    }

    // 历史已结束课堂（用于档案页 W11 显示门岗到车棚、绕开快递箱记录）
    const pastTime = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
    host.db
      .prepare(
        `INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, started_at, ended_at)
         VALUES ('ses_past_01', 'cls_3_2', 'plan_xq_lesson2', ?, ?, '1042', 0, 0, 'ended', ?, ?)`,
      )
      .run(planXq.title, JSON.stringify(planXq.units), pastTime, pastTime);

    // 当前进行中的课堂（开箱即可在学生端 & 教师看板 W10 体验！）
    const activeStart = new Date(Date.now() - 14 * 60 * 1000).toISOString();
    host.db
      .prepare(
        `INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, started_at)
         VALUES ('ses_live_01', 'cls_3_2', 'plan_xq_lesson2', ?, ?, '2027', 0, 0, 'active', ?)`,
      )
      .run(planXq.title, JSON.stringify(planXq.units), activeStart);

    // 真实运行仿真引擎生成 07 号座位（张同学、李同学）等座位的确定性记录
    const xq03 = getUnitBundle('BASE-XQ-03')!;
    const xq02 = getUnitBundle('BASE-XQ-02')!;
    const xq01 = getUnitBundle('BASE-XQ-01')!;
    const backend = new LightweightKinematicBackend();
    backend.loadScene(getSceneDefinition(xq03.task.scene.scene_id), xq03.task.scene.anchors);
    const runRef48 = backend.executeProgram(xq03.task, xq03.referenceProgram, { speed: 0.5, safety_distance: 0.5 });
    const runSlow73 = backend.executeProgram(xq03.task, xq03.referenceProgram, { speed: 0.3, safety_distance: 0.5 });

    const insertRun = host.db.prepare(
      `INSERT INTO run_records (
        run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json,
        seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
        photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );

    // 07 号座历史单元记录
    backend.loadScene(getSceneDefinition(xq01.task.scene.scene_id), xq01.task.scene.anchors);
    const runXq01 = backend.executeProgram(xq01.task, xq01.referenceProgram);
    insertRun.run(
      'run_hist_01', 'ses_past_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-01',
      JSON.stringify(xq01.referenceProgram), JSON.stringify({ speed: 0.5 }), xq01.task.seed,
      pastTime, runXq01.durationS, runXq01.outcome, runXq01.errorCode, runXq01.autoScore, null, 0, '[]', 1420, 58,
    );
    backend.loadScene(getSceneDefinition(xq02.task.scene.scene_id), xq02.task.scene.anchors);
    const runXq02 = backend.executeProgram(xq02.task, xq02.referenceProgram);
    insertRun.run(
      'run_hist_02', 'ses_past_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-02',
      JSON.stringify(xq02.referenceProgram), JSON.stringify({ speed: 0.5, safety_distance: 0.5 }), xq02.task.seed,
      pastTime, runXq02.durationS, runXq02.outcome, runXq02.errorCode, runXq02.autoScore, null, 1, '[]', 1380, 59,
    );

    // 07 号座本节课 3 次运行（对应线框图 W04 对比表）
    const t1 = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const t2 = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    const t3 = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    insertRun.run(
      'run_07_1', 'ses_live_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-03',
      JSON.stringify(xq03.referenceProgram), JSON.stringify({ safety_distance: 1.0, speed: 0.2 }), xq03.task.seed,
      t1, 120, 'timeout', 'E204', 20, null, 2, '[]', 1510, 56,
    );
    insertRun.run(
      'run_07_2', 'ses_live_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-03',
      JSON.stringify(xq03.referenceProgram), JSON.stringify({ safety_distance: 0.5, speed: 0.5 }), xq03.task.seed,
      t2, runRef48.durationS, runRef48.outcome, runRef48.errorCode, runRef48.autoScore, null, runRef48.photosCount, JSON.stringify(runRef48.events), 1210, 60,
    );
    insertRun.run(
      'run_07_3', 'ses_live_01', 7, JSON.stringify(['20230207', '20230208']), 'BASE-XQ-03',
      JSON.stringify(xq03.referenceProgram), JSON.stringify({ safety_distance: 0.5, speed: 0.3 }), xq03.task.seed,
      t3, runSlow73.durationS, runSlow73.outcome, runSlow73.errorCode, runSlow73.autoScore, null, runSlow73.photosCount, JSON.stringify(runSlow73.events), 1180, 59,
    );

    // 其他代表性座位运行记录（让教师看板 W10 立即丰满生动）
    const demoSeats: Array<[number, string[], 'editing' | 'submitted', number, boolean]> = [
      [1, ['20230201'], 'editing', 4, true],
      [2, ['20230202', '20230203'], 'editing', 2, false],
      [4, ['20230205'], 'submitted', 2, true],
      [5, ['20230206'], 'editing', 3, false],
      [7, ['20230207', '20230208'], 'editing', 0, true],
      [11, ['20230213'], 'editing', 2, false],
      [12, ['20230214'], 'editing', 3, true],
      [17, ['20230219'], 'submitted', 2, true],
    ];
    const insertWork = host.db.prepare(
      `INSERT OR REPLACE INTO works (work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, saved_at, status, auto_submitted)
       VALUES (?, 'ses_live_01', ?, ?, 'BASE-XQ-03', ?, ?, ?, ?, 0)`,
    );
    for (const [sno, nos, wstatus, runs, isDone] of demoSeats) {
      insertWork.run(
        `work_live_${sno}`,
        sno,
        JSON.stringify(nos),
        JSON.stringify(isDone ? xq03.referenceProgram : xq03.initialProgram),
        JSON.stringify({ safety_distance: 0.5, speed: sno === 4 ? 0.6 : 0.5 }),
        t3,
        wstatus,
      );
      for (let r = 1; r <= runs; r++) {
        const ok = isDone && r === runs;
        insertRun.run(
          `run_s${sno}_${r}`,
          'ses_live_01',
          sno,
          JSON.stringify(nos),
          'BASE-XQ-03',
          JSON.stringify(xq03.referenceProgram),
          JSON.stringify({ safety_distance: 0.5, speed: ok && sno === 4 ? 0.6 : 0.5 }),
          xq03.task.seed,
          t2,
          ok ? (sno === 4 ? 40.5 : runRef48.durationS) : 26.4,
          ok ? 'completed' : 'incomplete',
          ok ? 'E200' : 'E206',
          ok ? 92 : 35,
          null,
          ok ? 3 : 1,
          '[]',
          1450 + sno * 30,
          54 + (sno % 6),
        );
      }
    }

    // 2 条活跃举手求助（05 号吴同学、11 号蒋同学，完全对应线框图 W10！）
    const insertHelp = host.db.prepare(
      'INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertHelp.run('hlp_05', 'ses_live_01', 5, JSON.stringify(['20230206']), new Date(Date.now() - 95 * 1000).toISOString(), 'open');
    insertHelp.run('hlp_11', 'ses_live_01', 11, JSON.stringify(['20230213']), new Date(Date.now() - 32 * 1000).toISOString(), 'open');

    // 历史已解决求助记录
    host.db
      .prepare('INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('hlp_07_old', 'ses_past_01', 7, JSON.stringify(['20230207', '20230208']), pastTime, 'resolved', pastTime);

    // 教师评价记录（对应线框图 W11）
    const insertEval = host.db.prepare(
      `INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at)
       VALUES (?, ?, 'cls_3_2', ?, ?, ?, ?, '陈老师', ?)`,
    );
    insertEval.run(
      'ev_01', '20230207', 'BASE-XQ-03',
      JSON.stringify([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' },
      ]),
      'good', '会主动比较三次结果，下次试着先预测再运行。', now,
    );
    insertEval.run(
      'ev_02', '20230207', 'BASE-XQ-02',
      JSON.stringify([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'excellent' },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'excellent' },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' },
      ]),
      'excellent', '绕开快递箱路线非常清晰，能向同桌讲清楚安全距离。', pastTime,
    );
    insertEval.run(
      'ev_03', '20230207', 'BASE-XQ-01',
      JSON.stringify([
        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' },
        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' },
        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' },
      ]),
      'good', '顺利完成门岗到车棚任务。', pastTime,
    );

    // 创建初始加密备份记录
    host.createEncryptedBackup('auto');
    host.logAudit('system', 'admin', 'factory_seed', '预装服务器初始化完成，已加载基础课程库与试点测试班级');
  }

  /**
   * 预生成真实 Ed25519 签名的示例授权/课程包/更新包文件（便于在管理后台一键下载导入验收 E401/E403/E404/E302）
   */
  export function ensureSamplePackages(host: ArenaDatabase): void {
    const priv = host.getVendorPrivateKeyPem();
    if (!priv) return;
    const cfg = host.getConfig();
    const serial = cfg.server_serial;
    const school = cfg.school_name === '未设置学校' ? DEFAULT_DEMO_SCHOOL : cfg.school_name;
    const nowDate = new Date();
    const isoDate = (offsetDays: number) =>
      new Date(nowDate.getTime() + offsetDays * 86400 * 1000).toISOString().slice(0, 10);
    const allPacks = [
      { pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' },
      { pack_id: 'PACK-SCN-PARK-1.0', version: '2.0.0', name: '公园巡检场景课程包' },
      { pack_id: 'PACK-BOT-MICRODUCK-1.0', version: '2.0.0', name: 'YQ MicroDuck 机型课程包' },
      { pack_id: 'PACK-BOT-FENGHUOLUN-1.0', version: '2.0.0', name: 'YQ 风火轮机器人机型课程包' },
      { pack_id: 'PACK-CAMPUS-CUSTOM-1.0', version: '2.0.0', name: '校园专属场景包' },
    ];
    const files: Record<string, unknown> = {
      'license_edu_h1_45seats.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUH1-2027-000123',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室 45 席永久买断版（EDU-H1）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: '2026-12-16T08:00:00.000Z',
          license_type: 'perpetual',
          sku: 'EDU-H1',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_full_expansion_90seats.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUH1-2027-000999',
          school_name: school,
          venue_name: '信息科技教室 1 & 2',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室 90 席全课程包扩容版（EDU-H1）',
          modes: ['guided'],
          student_seats: 90,
          teacher_accounts: 5,
          packs: allPacks,
          service_start_date: '2026-09-01',
          service_end_date: '2028-08-31',
          issued_at: '2026-12-16T09:00:00.000Z',
          license_type: 'perpetual',
          sku: 'EDU-H1',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_edu_s1_subscription_active.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUS1-2027-000201',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '0 押金轻量年租版（EDU-S1 · 剩余 20 天）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: allPacks.slice(0, 2),
          service_start_date: isoDate(-345),
          service_end_date: isoDate(20),
          issued_at: nowDate.toISOString(),
          license_type: 'subscription',
          sku: 'EDU-S1',
          expire_at: isoDate(20),
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_edu_s1_subscription_expired.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUS1-2026-EXPIRED',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '0 押金轻量年租版（已到期只读态）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
          service_start_date: isoDate(-366),
          service_end_date: isoDate(-1),
          issued_at: nowDate.toISOString(),
          license_type: 'subscription',
          sku: 'EDU-S1',
          expire_at: isoDate(-1),
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_edu_y1_metered_45seats.yqlic.json': signLicensePayload(
        {
          license_id: 'EDUY1-2027-000301',
          school_name: school,
          venue_name: '研学与 430 课后实训中心',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '研学与 430 课后计次版（EDU-Y1 · 45 席）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: allPacks.slice(0, 4),
          service_start_date: '2026-09-01',
          service_end_date: '2028-08-31',
          issued_at: nowDate.toISOString(),
          license_type: 'metered',
          sku: 'EDU-Y1',
          expire_at: null,
          watermark_text: null,
          meter_enabled: true,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_demo_kit_90d.yqlic.json': signLicensePayload(
        {
          license_id: 'DEMOKIT-2027-000901',
          school_name: '珠海元企渠道演示中心',
          venue_name: '便携演示盒（DEMO-KIT）',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '代理商便携演示盒（DEMO-KIT · 90 天）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 3,
          packs: allPacks,
          service_start_date: isoDate(0),
          service_end_date: isoDate(90),
          issued_at: nowDate.toISOString(),
          license_type: 'demo',
          sku: 'DEMO-KIT',
          expire_at: isoDate(90),
          watermark_text: '演示专用 · 珠海元企科技有限公司授权演示',
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'voucher_500pts.yqvoucher.json': signVoucherPayload(
        {
          voucher_id: 'YQV-2027-500P-DEMO01',
          server_serial: serial,
          points: 500,
          tier_label: '500 点初始离线充值包',
          issued_at: nowDate.toISOString(),
        },
        priv,
      ),
      'voucher_1000pts.yqvoucher.json': signVoucherPayload(
        {
          voucher_id: 'YQV-2027-1000P-DEMO02',
          server_serial: serial,
          points: 1000,
          tier_label: '1,000 点标准离线充值包',
          issued_at: nowDate.toISOString(),
        },
        priv,
      ),
      'license_base_20seats.yqlic.json': signLicensePayload(
        {
          license_id: 'YQEDU-2027-000123',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室（45席标准版）',
          modes: ['guided'],
          student_seats: 45,
          teacher_accounts: 1,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '2.0.0', name: '基础课程库' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: '2026-12-07T08:00:00.000Z',
          license_type: 'perpetual',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_full_expansion_40seats.yqlic.json': signLicensePayload(
        {
          license_id: 'YQEDU-2027-000999',
          school_name: school,
          venue_name: '信息科技教室 1',
          server_serial: serial,
          tier: 'maker_classroom',
          tier_label: '科创教室（全课程包扩展）',
          modes: ['guided'],
          student_seats: 40,
          teacher_accounts: 3,
          packs: [
            { pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' },
            { pack_id: 'PACK-SCN-PARK-1.0', version: '1.0.0', name: '公园巡检场景课程包' },
            { pack_id: 'PACK-BOT-MICRODUCK-1.0', version: '1.0.0', name: 'YQ MicroDuck 机型课程包' },
            { pack_id: 'PACK-BOT-FENGHUOLUN-1.0', version: '1.0.0', name: 'YQ 风火轮机器人机型课程包' },
            { pack_id: 'PACK-CAMPUS-CUSTOM-1.0', version: '1.0.0', name: '校园专属场景包' },
          ],
          service_start_date: '2026-09-01',
          service_end_date: '2028-08-31',
          issued_at: '2026-12-07T09:00:00.000Z',
          license_type: 'perpetual',
          expire_at: null,
          watermark_text: null,
          meter_enabled: false,
          country_code: 'CN',
          locale: 'zh-CN',
        },
        priv,
      ),
      'license_wrong_serial_E401.yqlic.json': signLicensePayload(
        {
          license_id: 'YQEDU-2027-BAD001',
          school_name: '其他学校',
          venue_name: '实验室 A',
          server_serial: 'YQSRV-OTHER-9999',
          tier: 'maker_classroom',
          tier_label: '科创教室',
          modes: ['guided'],
          student_seats: 20,
          teacher_accounts: 1,
          packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' }],
          service_start_date: '2026-09-01',
          service_end_date: '2027-08-31',
          issued_at: '2026-12-07T09:00:00.000Z',
        },
        priv,
      ),
      'license_tampered_E401.yqlic.json': (() => {
        const good = signLicensePayload(
          {
            license_id: 'YQEDU-2027-000123',
            school_name: school,
            venue_name: '信息科技教室 1',
            server_serial: serial,
            tier: 'maker_classroom',
            tier_label: '科创教室',
            modes: ['guided'],
            student_seats: 20,
            teacher_accounts: 1,
            packs: [{ pack_id: 'PACK-BASE-1.0', version: '1.0.0', name: '基础课程库' }],
            service_start_date: '2026-09-01',
            service_end_date: '2027-08-31',
            issued_at: '2026-12-07T08:00:00.000Z',
          },
          priv,
        );
        // 篡改席位数为 99，但保留原签名
        return { ...good, payload: { ...good.payload, student_seats: 99 } };
      })(),
      'pack_park_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[1], priv),
      'pack_microduck_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[2], priv),
      'pack_fenghuolun_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[3], priv),
      'pack_campus_custom_1.0.yqpack.json': signCoursePack(COURSE_PACK_CATALOG[4], priv),
      'pack_incompatible_E302.yqpack.json': signCoursePack(
        {
          ...COURSE_PACK_CATALOG[5],
          min_runtime_version: '3.0.0',
        },
        priv,
      ),
      'update_2027_spring_2.0.1.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2027-01',
          name: '2027 春季学期 V2.0.1 维护与课程库热更新',
          version: '2.0.1',
          curriculum_version_label: '课程库 2027 春季 V2.0 SP1',
          min_server_version: '2.0.0',
          client_version: '2.0.1',
          published_at: '2027-03-15',
          changelog: ['优化 45 席大屏展演帧率', '新增白名单赛事标签', '学生机刷新浏览器自动热更新'],
        },
        priv,
      ),
      'update_2027_spring_1.0.4.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2027-01-COMPAT',
          name: '2027 春季学期课程库与软件维护更新',
          version: '2.0.1',
          curriculum_version_label: '课程库 2027 春季 V2.0 SP1',
          min_server_version: '1.0.0',
          client_version: '2.0.1',
          published_at: '2027-03-15',
          changelog: ['优化机械臂抓取容差提示', '新增 4 组公园巡检预训练参考轨迹', '提升低配集显帧率稳定性'],
        },
        priv,
      ),
      'update_expired_service_E403.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2028-02',
          name: '2028 秋季学期大版本更新（超出初始服务期）',
          version: '1.2.0',
          curriculum_version_label: '课程库 2028 秋季',
          min_server_version: '1.0.0',
          client_version: '1.2.0',
          published_at: '2028-09-10',
          changelog: ['需续订年度服务期后导入'],
        },
        priv,
      ),
      'update_rollback_sim_E404.yqupd.json': signUpdatePack(
        {
          update_id: 'UPD-2027-FAILTEST',
          name: '升级异常自动回滚体验包',
          version: '1.0.9',
          curriculum_version_label: '测试版本',
          min_server_version: '1.0.0',
          client_version: '1.0.9',
          published_at: '2027-04-01',
          changelog: ['触发预备份 -> 升级异常 -> 自动回滚验收'],
          simulate_failure: true,
        },
        priv,
      ),
    };

    for (const [name, obj] of Object.entries(files)) {
      fs.writeFileSync(path.join(host.sampleDir, name), JSON.stringify(obj, null, 2), 'utf8');
    }
  }
