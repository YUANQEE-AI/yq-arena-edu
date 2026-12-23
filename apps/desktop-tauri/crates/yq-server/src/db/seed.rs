use crate::catalog::{catalog, get_unit_bundle};
use crate::crypto::{encrypt_string, generate_master_key_hex, hash_password};
use crate::db::{ArenaDb, DEFAULT_DEMO_SCHOOL};
use crate::machine_id::generate_one_time_setup_password;
use chrono::{Duration, Utc};
use rusqlite::params;
use serde_json::json;
use std::fs;

impl ArenaDb {
    pub(super) fn bootstrap(&self, fresh_install: bool, server_serial: &str) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let cat = catalog();
        let master_key = generate_master_key_hex();
        let token_secret = generate_master_key_hex();
        let initial_otp = if self.production_mode {
            generate_one_time_setup_password()
        } else {
            "YQ-INIT-2027".to_string()
        };

        {
            let conn = self.conn.lock().unwrap();
            conn.execute(
                r#"INSERT INTO server_config (
                  id, server_serial, school_name, venue_name, network_address, setup_completed,
                  server_version, runtime_version, client_version, curriculum_version_label,
                  master_key_hex, token_secret_hex, remote_support_enabled, initial_admin_otp,
                  last_backup_at, last_backup_status
                ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, ?13, ?14)"#,
                params![
                    server_serial,
                    if fresh_install { "未设置学校" } else { DEFAULT_DEMO_SCHOOL },
                    if fresh_install { "未设置场地" } else { "信息科技教室 1" },
                    "http://127.0.0.1:8780",
                    if fresh_install { 0 } else { 1 },
                    &cat.app_version,
                    &cat.runtime_version,
                    &cat.app_version,
                    &cat.curriculum_version_default,
                    &master_key,
                    &token_secret,
                    if fresh_install { Some(initial_otp.as_str()) } else { None },
                    if fresh_install { None } else { Some(now.as_str()) },
                    if fresh_install { None } else { Some("成功") },
                ],
            )
            .map_err(|e| format!("insert server_config failed: {e}"))?;

            if let Some(base_pack) = cat.course_packs.first() {
                let pack_id = base_pack["pack_id"].as_str().unwrap_or("PACK-BASE-1.0");
                let version = base_pack["version"].as_str().unwrap_or("1.0.0");
                let _ = conn.execute(
                    "INSERT INTO installed_packs (pack_id, version, manifest_json, imported_at) VALUES (?1, ?2, ?3, ?4)",
                    params![pack_id, version, serde_json::to_string(base_pack).unwrap_or_default(), &now],
                );
            }

            let admin_pw = if fresh_install { initial_otp.as_str() } else { "admin123" };
            conn.execute(
                "INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?1, ?2, ?3, 'admin', ?4, 1, ?5, ?5)",
                params!["usr_admin", "admin", "实验室管理员", hash_password(admin_pw), &now],
            )
            .map_err(|e| format!("insert admin user failed: {e}"))?;
        }

        if fresh_install {
            if self.production_mode {
                let guide = [
                    "==============================================================",
                    "YQ Arena 具身智能教育实训平台 · 首次初始化一次性凭据",
                    "==============================================================",
                    &format!("设备序列号：{server_serial}"),
                    "管理员账号：admin",
                    &format!("一次性初始密码：{initial_otp}"),
                    "",
                    "激活步骤：",
                    "1. 打开客户端或浏览器进入「首次设置向导」，输入一次性初始密码并设置新管理员密码。",
                    "2. 完成设置后进入管理台「授权」页，可凭上方「设备序列号」直接在线向总管理后台申请许可；总部审批后点击拉取即可自动激活（离线学校也可导入离线授权文件）。",
                    "3. 完成初始化后，本文件将自动销毁以确保安全。",
                    "==============================================================",
                ]
                .join("\n");
                let _ = fs::write(&self.first_run_password_file, guide);
            }
            self.log_audit(
                "system",
                "admin",
                "factory_preinstall",
                &format!("出厂预装完成，序列号 {server_serial}，等待首次设置向导"),
            );
            return Ok(());
        }

        // Demo / ready-to-run mode seeding
        let default_license = json!({
            "format": "yq-license-v2",
            "payload": {
                "license_id": "EDUH1-2027-000123",
                "school_name": DEFAULT_DEMO_SCHOOL,
                "venue_name": "信息科技教室 1",
                "server_serial": server_serial,
                "tier": "maker_classroom",
                "tier_label": "科创教室 45 席永久买断版（EDU-H1）",
                "modes": ["guided"],
                "student_seats": cat.default_student_seats,
                "teacher_accounts": 1,
                "packs": [{ "pack_id": "PACK-BASE-1.0", "version": "2.0.0", "name": "基础课程库" }],
                "service_start_date": "2026-09-01",
                "service_end_date": "2027-08-31",
                "issued_at": "2026-12-16T08:00:00.000Z",
                "license_type": "perpetual",
                "sku": "EDU-H1",
                "expire_at": null,
                "watermark_text": null,
                "meter_enabled": false,
                "country_code": "CN",
                "locale": "zh-CN",
                "enabled_packs": ["PACK-BASE-1.0"],
                "service_until": "2027-08-31"
            },
            "signature": "DEMO_LOCAL_SEED"
        });

        let enc = |s: &str| encrypt_string(s, &master_key).unwrap_or_default();
        let past_time = (Utc::now() - Duration::days(7)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let active_start = (Utc::now() - Duration::minutes(14)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let t1 = (Utc::now() - Duration::minutes(10)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let t2 = (Utc::now() - Duration::minutes(6)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let t3 = (Utc::now() - Duration::minutes(2)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);

        {
            let conn = self.conn.lock().unwrap();
            let _ = conn.execute(
                "INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES (?1, ?2, ?3, 1)",
                params!["EDUH1-2027-000123", serde_json::to_string(&default_license).unwrap(), &now],
            );

            let _ = conn.execute(
                "INSERT INTO users (uid, username, display_name, role, password_hash, active, created_at, updated_at) VALUES (?1, ?2, ?3, 'teacher', ?4, 1, ?5, ?5)",
                params!["usr_teacher_1", "teacher", "陈老师", hash_password("teacher123"), &now],
            );

            for i in 1..=cat.default_student_seats {
                let hex = format!("{i:02X}");
                let _ = conn.execute(
                    "INSERT INTO seat_registry (seat_no, mac_address, ip_address, binding_source, label, last_seen_at, client_version, cache_synced) VALUES (?1, ?2, ?3, 'ip', ?4, ?5, ?6, 1)",
                    params![
                        i,
                        format!("00:1A:2B:07:01:{hex}"),
                        format!("192.168.10.{}", 100 + i),
                        format!("{i:02} 号机位"),
                        &now,
                        &cat.app_version,
                    ],
                );
            }

            let _ = conn.execute(
                "INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at) VALUES ('cls_3_2', '三年级（2）班', '三年级', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?1)",
                params![&now],
            );
            let _ = conn.execute(
                "INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at) VALUES ('cls_5_1', '五年级（1）班', '五年级', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?1)",
                params![&now],
            );
            let _ = conn.execute(
                "INSERT INTO classes (class_id, name, grade, teacher_uid, teacher_name, display_mode, semester, archived, is_batch, created_at) VALUES ('cls_10_3', '高一（3）班', '高一', 'usr_teacher_1', '陈老师', 'name', '2027 春季学期', 0, 0, ?1)",
                params![&now],
            );

            let cls32_students: [(&str, &str); 22] = [
                ("20230201", "王同学"), ("20230202", "赵同学"), ("20230203", "钱同学"),
                ("20230204", "孙同学"), ("20230205", "周同学"), ("20230206", "吴同学"),
                ("20230207", "张同学"), ("20230208", "李同学"), ("20230209", "郑同学"),
                ("20230210", "陈同学"), ("20230211", "褚同学"), ("20230212", "卫同学"),
                ("20230213", "蒋同学"), ("20230214", "沈同学"), ("20230215", "韩同学"),
                ("20230216", "杨同学"), ("20230217", "朱同学"), ("20230218", "秦同学"),
                ("20230219", "尤同学"), ("20230220", "许同学"), ("20230221", "何同学"),
                ("20230222", "吕同学"),
            ];
            for (no, name) in cls32_students {
                let _ = conn.execute(
                    "INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?1, ?2, 'cls_3_2', 'active', ?3)",
                    params![no, enc(name), &now],
                );
            }

            let seat_assignments: &[(i64, &[&str])] = &[
                (1, &["20230201"]), (2, &["20230202", "20230203"]), (3, &["20230204"]),
                (4, &["20230205"]), (5, &["20230206"]), (6, &["20230209"]),
                (7, &["20230207", "20230208"]), (8, &["20230210"]), (9, &["20230211"]),
                (10, &["20230212"]), (11, &["20230213"]), (12, &["20230214"]),
                (13, &["20230215"]), (14, &["20230216"]), (15, &["20230217"]),
                (16, &["20230218"]), (17, &["20230219"]), (18, &["20230220"]),
                (19, &[]), (20, &[]),
            ];
            for (sno, nos) in seat_assignments {
                let _ = conn.execute(
                    "INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES ('cls_3_2', ?1, ?2)",
                    params![sno, serde_json::to_string(nos).unwrap()],
                );
            }

            for i in 1..=8 {
                let no5 = format!("2021010{i}");
                let _ = conn.execute(
                    "INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?1, ?2, 'cls_5_1', 'active', ?3)",
                    params![&no5, enc(&format!("林小{i}")), &now],
                );
                let _ = conn.execute(
                    "INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES ('cls_5_1', ?1, ?2)",
                    params![i, serde_json::to_string(&vec![no5]).unwrap()],
                );
                let no10 = format!("2026100{i}");
                let _ = conn.execute(
                    "INSERT INTO students (student_no, name_enc, class_id, status, created_at) VALUES (?1, ?2, 'cls_10_3', 'active', ?3)",
                    params![&no10, enc(&format!("周明{i}")), &now],
                );
                let _ = conn.execute(
                    "INSERT INTO seat_maps (class_id, seat_no, student_nos_json) VALUES ('cls_10_3', ?1, ?2)",
                    params![i, serde_json::to_string(&vec![no10]).unwrap()],
                );
            }

            let plan_xq_units = json!([
                {
                    "unit_id": "BASE-XQ-03", "level": 2,
                    "allowed_blocks": ["start_task", "goto", "guard_obstacle_stop", "photo", "repeat", "back_to_start"],
                    "open_params": [
                        { "name": "safety_distance", "label": "安全距离", "block": "guard_obstacle_stop", "min": 0.2, "max": 1.5, "default": 0.5, "step": 0.1, "unit": "m" },
                        { "name": "speed", "label": "速度", "block": "goto", "min": 0.2, "max": 1.0, "default": 0.5, "step": 0.1, "unit": "m/s" }
                    ],
                    "enable_python_view": false
                },
                {
                    "unit_id": "BASE-XQ-02", "level": 2,
                    "allowed_blocks": ["start_task", "goto", "guard_obstacle_stop", "photo", "back_to_start"],
                    "open_params": [
                        { "name": "safety_distance", "label": "安全距离", "block": "guard_obstacle_stop", "min": 0.2, "max": 1.2, "default": 0.5, "step": 0.1, "unit": "m" },
                        { "name": "speed", "label": "速度", "block": "goto", "min": 0.3, "max": 0.8, "default": 0.5, "step": 0.1, "unit": "m/s" }
                    ],
                    "enable_python_view": false
                }
            ]);
            let plan_arm_units = json!([
                {
                    "unit_id": "BASE-CC-01", "level": 1,
                    "allowed_blocks": ["start_task", "move_above_object", "move_to_target", "pick", "place", "reset_pose"],
                    "open_params": [{ "name": "grasp_height_cm", "label": "抓取高度", "block": "pick", "min": 0, "max": 8, "default": 2, "step": 1, "unit": "cm" }],
                    "enable_python_view": false
                },
                {
                    "unit_id": "BASE-CC-02", "level": 2,
                    "allowed_blocks": ["start_task", "move_above_object", "move_to_target", "pick", "place", "reset_pose", "recognize_color", "photo"],
                    "open_params": [{ "name": "grasp_height_cm", "label": "抓取高度", "block": "pick", "min": 0, "max": 8, "default": 2, "step": 1, "unit": "cm" }],
                    "enable_python_view": false
                }
            ]);
            let plan_high_units = json!([
                {
                    "unit_id": "BASE-XQ-06", "level": 4,
                    "allowed_blocks": ["start_task", "goto", "guard_obstacle_stop", "read_meter", "photo", "if_do", "wait", "repeat", "back_to_start", "set_var", "change_var"],
                    "open_params": [
                        { "name": "speed", "label": "速度", "block": "goto", "min": 0.2, "max": 1.0, "default": 0.7, "step": 0.1, "unit": "m/s" },
                        { "name": "safety_distance", "label": "安全距离", "block": "guard_obstacle_stop", "min": 0.2, "max": 1.5, "default": 0.6, "step": 0.1, "unit": "m" }
                    ],
                    "enable_python_view": true,
                    "weight_ranges": {
                        "完成": { "min": 0.3, "max": 0.8, "default": 0.6 },
                        "用时": { "min": 0.1, "max": 0.5, "default": 0.2 },
                        "无碰撞": { "min": 0.1, "max": 0.5, "default": 0.2 }
                    }
                }
            ]);

            let _ = conn.execute(
                "INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES ('plan_xq_lesson2', 'cls_3_2', '第 2 课 · 小区巡检与避障', ?1, '陈老师', 215, ?2, ?2)",
                params![plan_xq_units.to_string(), &now],
            );
            let _ = conn.execute(
                "INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES ('plan_cc_arm', 'cls_5_1', '第 3 课 · 机械臂颜色分拣', ?1, '陈老师', 168, ?2, ?2)",
                params![plan_arm_units.to_string(), &now],
            );
            let _ = conn.execute(
                "INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES ('plan_hs_l4', 'cls_10_3', '探究课 · 夜间巡检与评分权重', ?1, '陈老师', 290, ?2, ?2)",
                params![plan_high_units.to_string(), &now],
            );

            let _ = conn.execute(
                "INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, started_at, ended_at)
                 SELECT 'ses_past_01', class_id, plan_id, title, units_json, '1042', 0, 0, 'ended', ?1, ?1 FROM lesson_plans WHERE plan_id = 'plan_xq_lesson2'",
                params![&past_time],
            );
            let _ = conn.execute(
                "INSERT INTO sessions (session_id, class_id, plan_id, plan_title_snapshot, plan_units_snapshot_json, class_code, active_unit_index, paused, status, started_at)
                 SELECT 'ses_live_01', class_id, plan_id, title, units_json, '2027', 0, 0, 'active', ?1 FROM lesson_plans WHERE plan_id = 'plan_xq_lesson2'",
                params![&active_start],
            );

            let runs = &cat.demo_seed_runs;
            let insert_seed_run = |id: &str, ses: &str, seat: i64, nos: &str, key: &str, params_json: &str, ts: &str, load_ms: i64, fps: f64| {
                let r = &runs[key];
                if r.is_null() {
                    return;
                }
                let _ = conn.execute(
                    r#"INSERT INTO run_records (
                      run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json,
                      seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
                      photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, NULL, ?14, ?15, 1, ?16, ?17)"#,
                    params![
                        id, ses, seat, nos,
                        r["unit_id"].as_str().unwrap_or("BASE-XQ-03"),
                        serde_json::to_string(&r["reference_program"]).unwrap_or_else(|_| "[]".to_string()),
                        params_json,
                        r["seed"].as_i64().unwrap_or(1),
                        ts,
                        r["duration_s"].as_f64().unwrap_or(0.0),
                        r["outcome"].as_str().unwrap_or("completed"),
                        r["error_code"].as_str().unwrap_or("E200"),
                        r["auto_score"].as_f64().unwrap_or(0.0),
                        r["photos_count"].as_i64().unwrap_or(0),
                        serde_json::to_string(&r["events"]).unwrap_or_else(|_| "[]".to_string()),
                        load_ms, fps,
                    ],
                );
            };

            insert_seed_run("run_hist_01", "ses_past_01", 7, r#"["20230207","20230208"]"#, "xq01", r#"{"speed":0.5}"#, &past_time, 1420, 58.0);
            insert_seed_run("run_hist_02", "ses_past_01", 7, r#"["20230207","20230208"]"#, "xq02", r#"{"speed":0.5,"safety_distance":0.5}"#, &past_time, 1380, 59.0);
            insert_seed_run("run_07_2", "ses_live_01", 7, r#"["20230207","20230208"]"#, "xq03_ref_48", r#"{"safety_distance":0.5,"speed":0.5}"#, &t2, 1210, 60.0);
            insert_seed_run("run_07_3", "ses_live_01", 7, r#"["20230207","20230208"]"#, "xq03_slow_73", r#"{"safety_distance":0.5,"speed":0.3}"#, &t3, 1180, 59.0);

            let ref_prog_xq03 = get_unit_bundle("BASE-XQ-03")
                .map(|b| serde_json::to_string(&b["referenceProgram"]).unwrap_or_else(|_| "[]".to_string()))
                .unwrap_or_else(|| "[]".to_string());
            let init_prog_xq03 = get_unit_bundle("BASE-XQ-03")
                .map(|b| serde_json::to_string(&b["initialProgram"]).unwrap_or_else(|_| "[]".to_string()))
                .unwrap_or_else(|| "[]".to_string());
            let xq03_seed = get_unit_bundle("BASE-XQ-03")
                .and_then(|b| b.pointer("/task/seed").and_then(|v| v.as_i64()))
                .unwrap_or(1003);
            let ref48_dur = runs["xq03_ref_48"]["duration_s"].as_f64().unwrap_or(48.0);

            let _ = conn.execute(
                r#"INSERT INTO run_records (
                  run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json,
                  seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
                  photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
                ) VALUES ('run_07_1', 'ses_live_01', 7, '["20230207","20230208"]', 'BASE-XQ-03', ?1, '{"safety_distance":1.0,"speed":0.2}', ?2, ?3, 120, 'timeout', 'E204', 20, NULL, 2, '[]', 1, 1510, 56)"#,
                params![&ref_prog_xq03, xq03_seed, &t1],
            );

            let demo_seats: &[(i64, &[&str], &str, i64, bool)] = &[
                (1, &["20230201"], "editing", 4, true),
                (2, &["20230202", "20230203"], "editing", 2, false),
                (4, &["20230205"], "submitted", 2, true),
                (5, &["20230206"], "editing", 3, false),
                (7, &["20230207", "20230208"], "editing", 0, true),
                (11, &["20230213"], "editing", 2, false),
                (12, &["20230214"], "editing", 3, true),
                (17, &["20230219"], "submitted", 2, true),
            ];
            for &(sno, nos, wstatus, run_cnt, is_done) in demo_seats {
                let nos_json = serde_json::to_string(nos).unwrap();
                let _ = conn.execute(
                    r#"INSERT OR REPLACE INTO works (work_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json, saved_at, status, auto_submitted)
                       VALUES (?1, 'ses_live_01', ?2, ?3, 'BASE-XQ-03', ?4, ?5, ?6, ?7, 0)"#,
                    params![
                        format!("work_live_{sno}"),
                        sno,
                        &nos_json,
                        if is_done { &ref_prog_xq03 } else { &init_prog_xq03 },
                        json!({ "safety_distance": 0.5, "speed": if sno == 4 { 0.6 } else { 0.5 } }).to_string(),
                        &t3,
                        wstatus,
                    ],
                );
                for r in 1..=run_cnt {
                    let ok = is_done && r == run_cnt;
                    let _ = conn.execute(
                        r#"INSERT INTO run_records (
                          run_id, session_id, seat_no, student_nos_json, unit_id, program_json, params_json,
                          seed, started_at, duration_s, outcome, error_code, auto_score, collision_pos_json,
                          photos_count, events_json, speed_multiplier, load_time_ms, avg_fps
                        ) VALUES (?1, 'ses_live_01', ?2, ?3, 'BASE-XQ-03', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, '[]', 1, ?13, ?14)"#,
                        params![
                            format!("run_s{sno}_{r}"),
                            sno,
                            &nos_json,
                            &ref_prog_xq03,
                            json!({ "safety_distance": 0.5, "speed": if ok && sno == 4 { 0.6 } else { 0.5 } }).to_string(),
                            xq03_seed,
                            &t2,
                            if ok { if sno == 4 { 40.5 } else { ref48_dur } } else { 26.4 },
                            if ok { "completed" } else { "incomplete" },
                            if ok { "E200" } else { "E206" },
                            if ok { 92.0 } else { 35.0 },
                            if ok { 3 } else { 1 },
                            1450 + sno * 30,
                            (54 + (sno % 6)) as f64,
                        ],
                    );
                }
            }

            let h5 = (Utc::now() - Duration::seconds(95)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let h11 = (Utc::now() - Duration::seconds(32)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let _ = conn.execute(
                "INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status) VALUES ('hlp_05', 'ses_live_01', 5, '[\"20230206\"]', ?1, 'open')",
                params![&h5],
            );
            let _ = conn.execute(
                "INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status) VALUES ('hlp_11', 'ses_live_01', 11, '[\"20230213\"]', ?1, 'open')",
                params![&h11],
            );
            let _ = conn.execute(
                "INSERT INTO help_records (help_id, session_id, seat_no, student_nos_json, created_at, status, resolved_at) VALUES ('hlp_07_old', 'ses_past_01', 7, '[\"20230207\",\"20230208\"]', ?1, 'resolved', ?1)",
                params![&past_time],
            );

            let _ = conn.execute(
                "INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at) VALUES ('ev_01', '20230207', 'cls_3_2', 'BASE-XQ-03', ?1, 'good', '会主动比较三次结果，下次试着先预测再运行。', '陈老师', ?2)",
                params![r#"[{"item":"能说清机器人要去哪里","weight":0.4,"grade":"good"},{"item":"一次只改一个参数再试","weight":0.3,"grade":"good"},{"item":"碰撞后能找到原因","weight":0.3,"grade":"good"}]"#, &now],
            );
            let _ = conn.execute(
                "INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at) VALUES ('ev_02', '20230207', 'cls_3_2', 'BASE-XQ-02', ?1, 'excellent', '绕开快递箱路线非常清晰，能向同桌讲清楚安全距离。', '陈老师', ?2)",
                params![r#"[{"item":"能说清机器人要去哪里","weight":0.4,"grade":"excellent"},{"item":"一次只改一个参数再试","weight":0.3,"grade":"excellent"},{"item":"碰撞后能找到原因","weight":0.3,"grade":"good"}]"#, &past_time],
            );
            let _ = conn.execute(
                "INSERT INTO evaluations (eval_id, student_no, class_id, unit_id, rubric_scores_json, overall_grade, comment, teacher_name, updated_at) VALUES ('ev_03', '20230207', 'cls_3_2', 'BASE-XQ-01', ?1, 'good', '顺利完成门岗到车棚任务。', '陈老师', ?2)",
                params![r#"[{"item":"能说清机器人要去哪里","weight":0.4,"grade":"good"},{"item":"一次只改一个参数再试","weight":0.3,"grade":"good"},{"item":"碰撞后能找到原因","weight":0.3,"grade":"good"}]"#, &past_time],
            );
        }

        let _ = self.create_encrypted_backup("auto");
        self.log_audit(
            "system",
            "admin",
            "factory_seed",
            "预装服务器初始化完成，已加载基础课程库与试点测试班级",
        );
        Ok(())
    }
}
