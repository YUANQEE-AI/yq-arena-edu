use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use ed25519_dalek::pkcs8::EncodePublicKey;
use ed25519_dalek::{Signer, SigningKey};
use reqwest::Client;
use rusqlite::params;
use serde_json::{json, Value};
use std::path::PathBuf;
use yq_server::crypto::{canonical_json, pseudonymize_student_key};
use yq_server::{start_server, RunningServer, ServerOptions};

fn make_temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("yq-w7-{tag}-{}", rand::random::<u64>()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn gen_keypair(seed: u8) -> (SigningKey, String) {
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let pub_pem = sk
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();
    (sk, pub_pem)
}

fn sign_license(sk: &SigningKey, payload: Value) -> Value {
    let sig = B64.encode(sk.sign(canonical_json(&payload).as_bytes()).to_bytes());
    json!({
        "format": "yq-license-v2",
        "payload": payload,
        "signature": sig
    })
}

fn sign_voucher(sk: &SigningKey, voucher_id: &str, serial: &str, points: i64) -> Value {
    let payload = json!({
        "voucher_id": voucher_id,
        "server_serial": serial,
        "points": points,
        "tier_label": "Wave7点卡"
    });
    let sig = B64.encode(sk.sign(canonical_json(&payload).as_bytes()).to_bytes());
    json!({
        "format": "yq-voucher-v1",
        "payload": payload,
        "signature": sig
    })
}

async fn spawn_test_server(
    data_dir: PathBuf,
    vendor_pub: Option<String>,
    serial: Option<String>,
) -> RunningServer {
    start_server(ServerOptions {
        host: "127.0.0.1".to_string(),
        port: 0,
        udp_port: 0,
        enable_udp_discovery: false,
        enable_cloud_timer: false,
        data_dir,
        backup_dir: None,
        fresh_install: false,
        production_mode: false,
        vendor_public_key_pem: vendor_pub,
        server_serial: serial,
        default_hq_api_url: None,
        static_client_dir: None,
        embedded_asset_resolver: None,
    })
    .await
    .unwrap()
}

async fn login_staff(
    client: &Client,
    base: &str,
    username: &str,
    password: &str,
    role: &str,
) -> String {
    let resp: Value = client
        .post(format!("{base}/api/v1/auth/login"))
        .json(&json!({ "username": username, "password": password, "role": role }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    resp["token"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn p1_6_json_get_routes_reject_url_query_token_and_p1_7_perpetual_e408_lock() {
    let (sk, pub_pem) = gen_keypair(71);
    let serial = "YQSRV-W7-P167";
    let dir = make_temp_dir("p167");
    let srv = spawn_test_server(dir.clone(), Some(pub_pem), Some(serial.to_string())).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // P1-6: JSON GET routes MUST reject ?token= without Authorization: Bearer header
    for (path, tok) in [
        ("/api/v1/classes", &teacher_tok),
        ("/api/v1/lesson-plans", &teacher_tok),
        ("/api/v1/sessions/active", &teacher_tok),
        ("/api/v1/showcase/live", &teacher_tok),
        ("/api/v1/records", &teacher_tok),
        ("/api/v1/curriculum/catalog", &teacher_tok),
        ("/api/v1/curriculum/semester-templates", &teacher_tok),
        ("/api/v1/license/status", &admin_tok),
        ("/api/v1/metering/status", &admin_tok),
        ("/api/v1/admin/teachers", &admin_tok),
        ("/api/v1/admin/seats", &admin_tok),
        ("/api/v1/admin/backups", &admin_tok),
        ("/api/v1/admin/logs", &admin_tok),
        ("/api/v1/admin/metrics", &admin_tok),
        ("/api/v1/admin/cloud-config", &admin_tok),
        ("/api/v1/admin/license/apply-status", &admin_tok),
    ] {
        let r = client
            .get(format!("{base}{path}?token={tok}"))
            .send()
            .await
            .unwrap();
        assert_eq!(
            r.status().as_u16(),
            401,
            "JSON GET {path} must reject ?token= query parameter"
        );
    }

    // Bearing token succeeds and /curriculum/catalog exposes goal_type
    let cat: Value = client
        .get(format!("{base}/api/v1/curriculum/catalog"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(
        cat["units"]
            .as_array()
            .unwrap()
            .iter()
            .all(|u| !u["goal_type"].as_str().unwrap_or("").is_empty()),
        "every catalog unit must include goal_type"
    );

    // P1-7: Even on perpetual license, meter_security_locked=1 blocks start_session & resource_unit with E408
    let perp = sign_license(
        &sk,
        json!({
            "license_id": "LIC-W7-PERP",
            "server_serial": serial,
            "school_name": "永久锁测试校",
            "venue_name": "教室 1",
            "tier": "maker_classroom",
            "license_type": "perpetual",
            "sku": "EDU-H1",
            "student_seats": 45,
            "teacher_accounts": 5,
            "packs": [{ "pack_id": "PACK-BASE-1.0" }],
            "country_code": "CN",
            "locale": "zh-CN"
        }),
    );
    srv.db.apply_verified_license(&perp, None).unwrap();
    srv.db.with_conn(|c| {
        let _ = c.execute(
            "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = 'Wave7 E408 test' WHERE id = 1",
            [],
        );
    });

    let blocked_res = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(blocked_res.status().as_u16(), 403);
    let blocked_body: Value = blocked_res.json().await.unwrap();
    assert_eq!(blocked_body["code"].as_str(), Some("E408"));

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p1_5_p2_1_p2_2_p2_4_p2_6_metered_grace_pack_recheck_ended_works_430_and_teacher_rename() {
    let (sk, pub_pem) = gen_keypair(72);
    let serial = "YQSRV-W7-BIZ";
    let dir = make_temp_dir("biz");
    let srv = spawn_test_server(dir.clone(), Some(pub_pem), Some(serial.to_string())).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;

    // P2-6: sync_hq_teachers updates teacher cleanly when HQ renames username for an existing uid
    let (changed1, _, _) = srv.db.sync_hq_teachers(&[json!({
        "uid": "t_rename_1",
        "username": "old_teacher_name",
        "display_name": "原名教师",
        "password_hash": "pbkdf2$120000$c2FsdA==$aGFzaA==",
        "active": true
    })]);
    assert_eq!(changed1, 1);
    let (changed2, _, revoked) = srv.db.sync_hq_teachers(&[json!({
        "uid": "t_rename_1",
        "username": "new_teacher_name",
        "display_name": "改名教师",
        "password_hash": "pbkdf2$120000$c2FsdA==$aGFzaA==",
        "active": true
    })]);
    assert_eq!(changed2, 1);
    assert_eq!(revoked.len(), 1);
    let renamed_uname: String = srv.db.with_conn(|c| {
        c.query_row(
            "SELECT username FROM users WHERE uid = 'hq_t_rename_1'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(renamed_uname, "new_teacher_name");

    // P2-1: Authorize PACK-BOT-MICRODUCK-1.0, create a lesson plan with DUCK-01, then downgrade to BASE-only license
    let lic_with_duck = sign_license(
        &sk,
        json!({
            "license_id": "LIC-W7-FULL",
            "server_serial": serial,
            "school_name": "计次测试校",
            "venue_name": "大厅",
            "tier": "maker_classroom",
            "license_type": "perpetual",
            "sku": "EDU-H1",
            "student_seats": 45,
            "teacher_accounts": 5,
            "packs": [
                { "pack_id": "PACK-BASE-1.0" },
                { "pack_id": "PACK-BOT-MICRODUCK-1.0" }
            ],
            "country_code": "CN",
            "locale": "zh-CN"
        }),
    );
    srv.db.apply_verified_license(&lic_with_duck, None).unwrap();

    let cls_resp: Value = client
        .post(format!("{base}/api/v1/classes"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "name": "W7测试班", "is_batch": true, "billing_mode": "study_tour" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let class_id = cls_resp["class_id"].as_str().unwrap().to_string();

    let exp_plan: Value = client
        .post(format!("{base}/api/v1/lesson-plans"))
        .bearer_auth(&teacher_tok)
        .json(&json!({
            "class_id": &class_id,
            "title": "扩展包计划",
            "units": [{ "unit_id": "DUCK-01", "level": 1, "open_params": [] }]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let exp_plan_id = exp_plan["plan_id"].as_str().unwrap().to_string();

    // Switch to BASE-only metered EDU-Y1 license
    let lic_base_y1 = sign_license(
        &sk,
        json!({
            "license_id": "LIC-W7-Y1",
            "server_serial": serial,
            "school_name": "计次测试校",
            "venue_name": "大厅",
            "tier": "maker_classroom",
            "license_type": "metered",
            "sku": "EDU-Y1",
            "meter_enabled": true,
            "student_seats": 45,
            "teacher_accounts": 5,
            "packs": [{ "pack_id": "PACK-BASE-1.0" }],
            "country_code": "CN",
            "locale": "zh-CN"
        }),
    );
    srv.db.apply_verified_license(&lic_base_y1, None).unwrap();
    let voucher = sign_voucher(&sk, "YQVCH-W7-100", serial, 100);
    srv.db.import_verified_voucher(&voucher, "admin").unwrap();

    // Starting session with unauthorized expansion unit MUST return 403 E402
    let blocked_start = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": &class_id, "plan_id": &exp_plan_id, "billing_mode": "study_tour" }))
        .send()
        .await
        .unwrap();
    assert_eq!(blocked_start.status().as_u16(), 403);
    let blocked_start_j: Value = blocked_start.json().await.unwrap();
    assert_eq!(blocked_start_j["code"].as_str(), Some("E402"));

    // Start a BASE-XQ-01 study-tour session
    let base_plan: Value = client
        .post(format!("{base}/api/v1/lesson-plans"))
        .bearer_auth(&teacher_tok)
        .json(&json!({
            "class_id": &class_id,
            "title": "基础课",
            "units": [{ "unit_id": "BASE-XQ-01", "level": 1 }]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let base_plan_id = base_plan["plan_id"].as_str().unwrap().to_string();
    let start_ok: Value = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": &class_id, "plan_id": &base_plan_id, "billing_mode": "study_tour" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let session_id = start_ok["session_id"].as_str().unwrap().to_string();
    let class_code = start_ok["class_code"].as_str().unwrap().to_string();

    // P1-5: Seat 1 joins, submits work, leaves within 10 min -> MUST NOT refund
    let join1: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 1, "class_code": &class_code, "client_version": "0.0.1" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(join1["version_mismatch"], json!(true), "P3-5 version_mismatch must detect mismatch");
    let tok1 = join1["claim_token"].as_str().unwrap().to_string();

    let work1 = client
        .post(format!("{base}/api/v1/student/works"))
        .header("X-YQ-Claim-Token", &tok1)
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 1,
            "unit_id": "BASE-XQ-01",
            "program": [],
            "params": {},
            "submit": true
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(work1.status().as_u16(), 200);

    let leave1: Value = client
        .post(format!("{base}/api/v1/student/leave"))
        .header("X-YQ-Claim-Token", &tok1)
        .json(&json!({ "session_id": &session_id, "seat_no": 1 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(leave1["grace_refunded"], json!(false));

    // P2-2: Join seat 2 (editing), end session, verify post-end catch-up is one-shot and rejects >120s future timestamp
    let join2: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 2, "class_code": &class_code }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let tok2 = join2["claim_token"].as_str().unwrap().to_string();

    let t_before_end = (Utc::now() - ChronoDuration::seconds(10)).to_rfc3339();
    client
        .post(format!("{base}/api/v1/student/works"))
        .header("X-YQ-Claim-Token", &tok2)
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 2,
            "unit_id": "BASE-XQ-01",
            "program": [{"type": "move_to"}],
            "params": {},
            "saved_at": &t_before_end,
            "submit": false
        }))
        .send()
        .await
        .unwrap();

    client
        .post(format!("{base}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "action": "end" }))
        .send()
        .await
        .unwrap();

    // Post-end timestamp > ended_at + 120s MUST be rejected with 409
    let t_way_after = (Utc::now() + ChronoDuration::seconds(300)).to_rfc3339();
    let late_res = client
        .post(format!("{base}/api/v1/student/works"))
        .header("X-YQ-Claim-Token", &tok2)
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 2,
            "unit_id": "BASE-XQ-01",
            "program": [{"type": "cheating"}],
            "params": {},
            "saved_at": &t_way_after
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(late_res.status().as_u16(), 409);

    // One-shot valid catch-up succeeds, second catch-up returns skipped_stale = true
    let t_catch1 = (Utc::now() - ChronoDuration::seconds(2)).to_rfc3339();
    let catch1: Value = client
        .post(format!("{base}/api/v1/student/works"))
        .header("X-YQ-Claim-Token", &tok2)
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 2,
            "unit_id": "BASE-XQ-01",
            "program": [{"type": "valid_catchup"}],
            "params": {},
            "saved_at": &t_catch1
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(catch1["ok"], json!(true));
    assert!(catch1.get("skipped_stale").is_none());

    let t_catch2 = (Utc::now() - ChronoDuration::seconds(1)).to_rfc3339();
    let catch2: Value = client
        .post(format!("{base}/api/v1/student/works"))
        .header("X-YQ-Claim-Token", &tok2)
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 2,
            "unit_id": "BASE-XQ-01",
            "program": [{"type": "second_overwrite"}],
            "params": {},
            "saved_at": &t_catch2
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(catch2["skipped_stale"], json!(true));

    // P2-4 & P2-11: 430-checkin pseudonymizes student_key in meter_ledger and rejects archived class
    for idx in 1..=4 {
        let r = client
            .post(format!("{base}/api/v1/metering/430-checkin"))
            .bearer_auth(&teacher_tok)
            .json(&json!({
                "class_id": &class_id,
                "session_id": format!("club_w7_{idx}"),
                "student_nos": ["20269999"]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status().as_u16(), 200);
    }
    let cfg = srv.db.get_config();
    let expected_pseudo = pseudonymize_student_key("20269999", &cfg.master_key_hex);
    assert!(expected_pseudo.starts_with("stu_"));
    let all_entries = srv.db.get_all_meter_ledger_entries();
    assert!(all_entries
        .iter()
        .any(|e| e["student_key"].as_str() == Some(expected_pseudo.as_str())));
    assert!(!all_entries
        .iter()
        .any(|e| e["detail"].as_str().unwrap_or("").contains("20269999")));

    srv.db.with_conn(|c| {
        let _ = c.execute("UPDATE classes SET archived = 1 WHERE class_id = ?1", params![&class_id]);
    });
    let archived_430 = client
        .post(format!("{base}/api/v1/metering/430-checkin"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": &class_id, "student_nos": ["20269999"] }))
        .send()
        .await
        .unwrap();
    assert_eq!(archived_430.status().as_u16(), 400);

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}
