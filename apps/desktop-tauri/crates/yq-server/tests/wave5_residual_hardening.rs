use axum::extract::State as AxumState;
use axum::http::{HeaderMap as AxumHeaderMap, HeaderValue};
use axum::routing::post as axum_post;
use axum::{Json as AxumJson, Router as AxumRouter};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use ed25519_dalek::pkcs8::EncodePublicKey;
use ed25519_dalek::{Signer, SigningKey};
use reqwest::Client;
use rusqlite::params;
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use yq_server::cloud_control::PublicIpValidatingResolver;
use yq_server::crypto::{canonical_json, encrypt_buffer};
use yq_server::db::{ArenaDb, ArenaDbOptions};
use yq_server::routes::ws::is_same_origin_ws_with_config;
use yq_server::{start_server, RunningServer, ServerOptions};

fn make_temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("yq-w5-{tag}-{}", rand::random::<u64>()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn spawn_test_server(
    data_dir: PathBuf,
    fresh_install: bool,
    production_mode: bool,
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
        fresh_install,
        production_mode,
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
    let r = client
        .post(format!("{base}/api/v1/auth/login"))
        .json(&json!({ "username": username, "password": password, "role": role }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200, "login {username} failed");
    r.json::<Value>().await.unwrap()["token"]
        .as_str()
        .unwrap()
        .to_string()
}

struct TestWsClient {
    stream: TcpStream,
    buf: Vec<u8>,
}

impl TestWsClient {
    async fn connect_with_host(
        addr: SocketAddr,
        path_and_query: &str,
        host_header: &str,
        origin: Option<&str>,
    ) -> Result<Self, u16> {
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let origin_hdr = origin
            .map(|o| format!("Origin: {o}\r\n"))
            .unwrap_or_default();
        let req = format!(
            "GET {path_and_query} HTTP/1.1\r\n\
             Host: {host_header}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
             Sec-WebSocket-Version: 13\r\n\
             {origin_hdr}\r\n"
        );
        stream.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        let mut tmp = [0u8; 1024];
        let header_end = loop {
            let n = stream.read(&mut tmp).await.unwrap();
            assert!(n > 0, "EOF before HTTP response headers");
            buf.extend_from_slice(&tmp[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break pos + 4;
            }
        };
        let header_str = String::from_utf8_lossy(&buf[..header_end]);
        let status: u16 = header_str
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        if status != 101 {
            return Err(status);
        }
        let leftover = buf.split_off(header_end);
        Ok(Self {
            stream,
            buf: leftover,
        })
    }

    async fn read_exact_buf(&mut self, len: usize, timeout_ms: u64) -> Option<Vec<u8>> {
        while self.buf.len() < len {
            let mut tmp = [0u8; 1024];
            let n = tokio::time::timeout(
                std::time::Duration::from_millis(timeout_ms),
                self.stream.read(&mut tmp),
            )
            .await
            .ok()?
            .ok()?;
            if n == 0 {
                return None;
            }
            self.buf.extend_from_slice(&tmp[..n]);
        }
        let rest = self.buf.split_off(len);
        let out = std::mem::replace(&mut self.buf, rest);
        Some(out)
    }

    async fn read_frame(&mut self, timeout_ms: u64) -> Option<(u8, Vec<u8>)> {
        let hdr = self.read_exact_buf(2, timeout_ms).await?;
        let opcode = hdr[0] & 0x0f;
        let len7 = (hdr[1] & 0x7f) as usize;
        let plen = if len7 < 126 {
            len7
        } else if len7 == 126 {
            let ext = self.read_exact_buf(2, timeout_ms).await?;
            u16::from_be_bytes([ext[0], ext[1]]) as usize
        } else {
            let ext = self.read_exact_buf(8, timeout_ms).await?;
            u64::from_be_bytes(ext.try_into().unwrap()) as usize
        };
        let payload = self.read_exact_buf(plen, timeout_ms).await?;
        Some((opcode, payload))
    }

    async fn expect_close_code(&mut self) -> u16 {
        for _ in 0..128 {
            let (op, payload) = self
                .read_frame(3000)
                .await
                .expect("expected WS close frame");
            if op == 8 {
                assert!(payload.len() >= 2, "close frame missing status code");
                return u16::from_be_bytes([payload[0], payload[1]]);
            }
        }
        panic!("never saw WS close frame");
    }

    async fn read_text_events_until(&mut self, stop_event: &str, stop_session_id: Option<&str>) -> Vec<Value> {
        let mut events = Vec::new();
        for _ in 0..16 {
            let Some((op, payload)) = self.read_frame(2000).await else {
                break;
            };
            if op == 1 {
                let v: Value = serde_json::from_slice(&payload).unwrap();
                let ev_match = v.get("event").and_then(|e| e.as_str()) == Some(stop_event);
                let sid_match = stop_session_id
                    .is_none_or(|sid| v.get("session_id").and_then(|s| s.as_str()) == Some(sid));
                events.push(v);
                if ev_match && sid_match {
                    break;
                }
            }
        }
        events
    }
}

#[tokio::test]
async fn p0_1_same_origin_ws_allows_public_and_school_domains_and_blocks_cross_origin() {
    let dir = make_temp_dir("p0-1-ws-origin");
    let srv = spawn_test_server(dir.clone(), false, false, None, None).await;

    // Public domain matching Host -> ALLOWED (101)
    assert!(
        TestWsClient::connect_with_host(
            srv.local_addr,
            "/ws?role=student",
            "edu.arena.yuanqee.cn",
            Some("https://edu.arena.yuanqee.cn"),
        )
        .await
        .is_ok()
    );

    // School DNS domain with non-default port matching Host -> ALLOWED (101)
    assert!(
        TestWsClient::connect_with_host(
            srv.local_addr,
            "/ws?role=student",
            "lab01.school.edu.cn:8780",
            Some("http://lab01.school.edu.cn:8780"),
        )
        .await
        .is_ok()
    );

    // Absent / empty Origin -> ALLOWED (101)
    assert!(
        TestWsClient::connect_with_host(
            srv.local_addr,
            "/ws?role=student",
            "edu.arena.yuanqee.cn",
            None,
        )
        .await
        .is_ok()
    );
    assert!(
        TestWsClient::connect_with_host(
            srv.local_addr,
            "/ws?role=student",
            "edu.arena.yuanqee.cn",
            Some(""),
        )
        .await
        .is_ok()
    );

    // Cross-origin attacker -> FORBIDDEN (403)
    assert_eq!(
        TestWsClient::connect_with_host(
            srv.local_addr,
            "/ws?role=student",
            "edu.arena.yuanqee.cn",
            Some("https://evil.example.com"),
        )
        .await
        .err(),
        Some(403)
    );

    // Mismatched port -> FORBIDDEN (403)
    assert_eq!(
        TestWsClient::connect_with_host(
            srv.local_addr,
            "/ws?role=student",
            "lab01.school.edu.cn:8780",
            Some("http://lab01.school.edu.cn:9999"),
        )
        .await
        .err(),
        Some(403)
    );

    // Unit-level verification of X-Forwarded-Host trust boundary
    let mut hdrs = AxumHeaderMap::new();
    hdrs.insert("host", HeaderValue::from_static("127.0.0.1:8780"));
    hdrs.insert("x-forwarded-host", HeaderValue::from_static("edu.arena.yuanqee.cn"));
    let origin = HeaderValue::from_static("https://edu.arena.yuanqee.cn");
    let loopback: SocketAddr = "127.0.0.1:44444".parse().unwrap();
    let untrusted: SocketAddr = "192.168.10.50:44444".parse().unwrap();

    assert!(!is_same_origin_ws_with_config(&origin, &hdrs, Some(loopback), false, None));
    assert!(!is_same_origin_ws_with_config(&origin, &hdrs, Some(untrusted), true, Some("127.0.0.1,::1")));
    assert!(is_same_origin_ws_with_config(&origin, &hdrs, Some(loopback), true, Some("127.0.0.1,::1")));

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p1_3_p1_7_p2_6_p2_9_showcase_teacher_only_handoff_student_ws_isolation_and_saturated_close() {
    let dir = make_temp_dir("showcase-ws");
    let srv = spawn_test_server(dir.clone(), false, false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();

    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // P1-3: Admin rejected on BOTH /ws?role=showcase (1008) and GET /api/v1/showcase/live (403)
    let mut admin_showcase_ws = TestWsClient::connect_with_host(
        srv.local_addr,
        &format!("/ws?role=showcase&token={admin_tok}"),
        &srv.local_addr.to_string(),
        None,
    )
    .await
    .unwrap();
    assert_eq!(admin_showcase_ws.expect_close_code().await, 1008);

    let admin_live = client
        .get(format!("{base}/api/v1/showcase/live"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(admin_live.status(), 403);

    // P1-7: Handoff ticket requires teacher role, is single-use, and invalidates on password change
    let admin_handoff = client
        .post(format!("{base}/api/v1/showcase/handoff"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(admin_handoff.status(), 403);

    let ho1: Value = client
        .post(format!("{base}/api/v1/showcase/handoff"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(ho1["ok"], true);
    assert_eq!(ho1["expires_in"], 60);
    let ticket1 = ho1["ticket"].as_str().unwrap().to_string();
    assert_eq!(ticket1.len(), 64);

    let ex1 = client
        .post(format!("{base}/api/v1/showcase/handoff/exchange"))
        .json(&json!({ "ticket": &ticket1 }))
        .send()
        .await
        .unwrap();
    assert_eq!(ex1.status(), 200);
    let ex1_body: Value = ex1.json().await.unwrap();
    assert_eq!(ex1_body["ok"], true);
    assert_eq!(ex1_body["token"].as_str(), Some(teacher_tok.as_str()));

    // Single-use replay MUST return 401 E107
    let ex1_replay = client
        .post(format!("{base}/api/v1/showcase/handoff/exchange"))
        .json(&json!({ "ticket": &ticket1 }))
        .send()
        .await
        .unwrap();
    assert_eq!(ex1_replay.status(), 401);
    assert_eq!(ex1_replay.json::<Value>().await.unwrap()["code"], "E107");

    // P2-6: Unauthenticated student WS passing seat_no=5 without session_id/claim_token must NEVER receive pause_all/seat_lock
    let mut snooping_student = TestWsClient::connect_with_host(
        srv.local_addr,
        "/ws?role=student&seat_no=5",
        &srv.local_addr.to_string(),
        None,
    )
    .await
    .unwrap();
    let mut teacher_showcase_ws = TestWsClient::connect_with_host(
        srv.local_addr,
        &format!("/ws?role=showcase&token={teacher_tok}"),
        &srv.local_addr.to_string(),
        None,
    )
    .await
    .unwrap();
    // Allow upgraded WS tasks to register in RuntimeTrackers before broadcasting session_started
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;

    // Start session
    let start_res: Value = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": "cls_3_2", "plan_id": "plan_xq_lesson2" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let session_id = start_res["session_id"].as_str().unwrap().to_string();
    let class_code = start_res["class_code"].as_str().unwrap().to_string();

    // P1-3: Teacher showcase WS receives session_started cleanly
    let teacher_showcase_events = teacher_showcase_ws
        .read_text_events_until("session_started", Some(&session_id))
        .await;
    assert!(
        teacher_showcase_events
            .iter()
            .any(|e| e.get("event").and_then(|v| v.as_str()) == Some("session_started")),
        "teacher showcase WS should receive session_started, got {teacher_showcase_events:?}"
    );
    let teacher_live = client
        .get(format!("{base}/api/v1/showcase/live"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(teacher_live.status(), 200);

    // Issue classroom & seat-5 control commands
    client
        .post(format!("{base}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "action": "pause" }))
        .send()
        .await
        .unwrap();
    client
        .post(format!("{base}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "action": "lock_seat", "seat_no": 5 }))
        .send()
        .await
        .unwrap();

    // P2-9: Authenticated student WS on seat 5 still receives Close(1008) even after flooding >80 broadcasts before force_reclaim
    let join5: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 5, "class_code": &class_code }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let claim5 = join5["claim_token"].as_str().unwrap().to_string();
    let mut sat_student = TestWsClient::connect_with_host(
        srv.local_addr,
        &format!("/ws?role=student&session_id={session_id}&seat_no=5&claim_token={claim5}"),
        &srv.local_addr.to_string(),
        None,
    )
    .await
    .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;

    for _ in 0..80 {
        let _ = client
            .post(format!("{base}/api/v1/sessions/{session_id}/control"))
            .bearer_auth(&teacher_tok)
            .json(&json!({ "action": "recall_seat", "seat_no": 5 }))
            .send()
            .await
            .unwrap();
    }
    let reclaim = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 5, "class_code": &class_code, "force_reclaim": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(reclaim.status(), 200);
    assert_eq!(sat_student.expect_close_code().await, 1008);

    // End session so snooping_student receives session_ended, then verify it got NO classroom commands
    client
        .post(format!("{base}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "action": "end" }))
        .send()
        .await
        .unwrap();

    let snoop_events = snooping_student
        .read_text_events_until("session_ended", Some(&session_id))
        .await;
    let names: Vec<&str> = snoop_events
        .iter()
        .filter_map(|e| e.get("event").and_then(|v| v.as_str()))
        .collect();
    assert!(names.contains(&"session_started"), "expected session_started in {names:?}");
    assert!(names.contains(&"session_ended"), "expected session_ended in {names:?}");
    assert!(!names.contains(&"pause_all"), "unauth waiting WS leaked pause_all: {names:?}");
    assert!(!names.contains(&"seat_lock"), "unauth waiting WS leaked seat_lock: {names:?}");
    assert!(!names.contains(&"force_recall"), "unauth waiting WS leaked force_recall: {names:?}");

    // P1-7: Changing teacher password invalidates pending handoff tickets
    let ho2: Value = client
        .post(format!("{base}/api/v1/showcase/handoff"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let ticket2 = ho2["ticket"].as_str().unwrap().to_string();

    let ch_pw = client
        .post(format!("{base}/api/v1/auth/change-password"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "old_password": "teacher123", "new_password": "teacher_new_999" }))
        .send()
        .await
        .unwrap();
    assert_eq!(ch_pw.status(), 200);

    let ex2_after_revocation = client
        .post(format!("{base}/api/v1/showcase/handoff/exchange"))
        .json(&json!({ "ticket": &ticket2 }))
        .send()
        .await
        .unwrap();
    assert_eq!(ex2_after_revocation.status(), 401);
    assert_eq!(ex2_after_revocation.json::<Value>().await.unwrap()["code"], "E107");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p1_5_wrong_current_password_returns_400_invalid_current_password() {
    // 1. Completed setup (demo server)
    let dir = make_temp_dir("p1-5-pw");
    let srv = spawn_test_server(dir.clone(), false, false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();

    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    let bad_ch = client
        .post(format!("{base}/api/v1/auth/change-password"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "old_password": "wrong_current", "new_password": "newpass123" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ch.status(), 400);
    let bad_ch_body: Value = bad_ch.json().await.unwrap();
    assert_eq!(bad_ch_body["code"], "INVALID_CURRENT_PASSWORD");
    assert_eq!(bad_ch_body["message"], "当前密码不正确");

    let bad_wiz = client
        .post(format!("{base}/api/v1/admin/setup-wizard"))
        .bearer_auth(&admin_tok)
        .json(&json!({
            "initial_password": "wrong_admin_current",
            "school_name": "测试小学",
            "venue_name": "信息教室 1"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_wiz.status(), 400);
    let bad_wiz_body: Value = bad_wiz.json().await.unwrap();
    assert_eq!(bad_wiz_body["code"], "INVALID_CURRENT_PASSWORD");
    assert_eq!(bad_wiz_body["message"], "当前管理员密码不正确");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);

    // 2. Fresh install (setup_completed == false) keeps 401 E107 for wrong first-run OTP
    let dir_fresh = make_temp_dir("p1-5-fresh");
    let srv_fresh = spawn_test_server(dir_fresh.clone(), true, false, None, None).await;
    let base_fresh = format!("http://{}", srv_fresh.local_addr);

    let bad_otp = client
        .post(format!("{base_fresh}/api/v1/admin/setup-wizard"))
        .json(&json!({
            "initial_password": "WRONG-OTP",
            "school_name": "新学校",
            "venue_name": "新教室"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_otp.status(), 401);
    assert_eq!(bad_otp.json::<Value>().await.unwrap()["code"], "E107");

    srv_fresh.shutdown();
    let _ = std::fs::remove_dir_all(&dir_fresh);
}

#[tokio::test]
async fn p0_3_p1_4_backup_restore_lockdown_concurrency_staging_chain_and_security_preservation() {
    let dir = make_temp_dir("p0-3-p1-4-bak");
    let sk = SigningKey::from_bytes(&[74u8; 32]);
    let pub_pem = sk
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();
    let srv = spawn_test_server(dir.clone(), false, false, Some(pub_pem.clone()), None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;
    let serial = srv.db.get_config().server_serial;

    // Take baseline clean backup before pinning security fields
    let base_bak = srv.db.create_encrypted_backup("manual").unwrap();
    let base_bak_fname = base_bak["filename"].as_str().unwrap().to_string();

    // 1. P0-3: Monotonic preservation of cloud security fields on legitimate restore
    let pinned_pem = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n-----END PUBLIC KEY-----";
    let newer_signed_at = "2026-12-24T18:00:00.000Z";
    srv.db.with_conn(|c| {
        c.execute(
            "UPDATE server_config SET hq_public_key_pem = ?1, hq_api_url = 'https://edu.arena.yuanqee.cn/master/api/v1', hq_sync_enabled = 1, cloud_last_signed_policy_at = ?2 WHERE id = 1",
            params![pinned_pem, newer_signed_at],
        )
        .unwrap();
    });

    let restore_ok = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "filename": &base_bak_fname }))
        .send()
        .await
        .unwrap();
    assert_eq!(restore_ok.status(), 200);
    assert_eq!(srv.db.get_hq_public_key_pem().as_deref(), Some(pinned_pem));
    assert_eq!(
        srv.db.get_persisted_cloud_policy().last_signed_policy_at.as_deref(),
        Some(newer_signed_at)
    );
    assert_eq!(
        srv.db.get_cloud_config().hq_api_url,
        "https://edu.arena.yuanqee.cn/master/api/v1"
    );
    assert!(srv.db.get_cloud_config().hq_sync_enabled);

    // 2. P1-4: Concurrent restore returns 409 Conflict RESTORE_IN_PROGRESS instead of blocking
    {
        let (locked_tx, locked_rx) = std::sync::mpsc::channel::<()>();
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let db_for_lock = srv.db.clone();
        let holder = std::thread::spawn(move || {
            let _hold = db_for_lock.restore_lock.lock().unwrap();
            let _ = locked_tx.send(());
            let _ = release_rx.recv();
        });
        locked_rx.recv().unwrap();

        let conflict = client
            .post(format!("{base}/api/v1/admin/backups/restore"))
            .bearer_auth(&admin_tok)
            .json(&json!({ "filename": &base_bak_fname }))
            .send()
            .await
            .unwrap();
        assert_eq!(conflict.status(), 409);
        assert_eq!(conflict.json::<Value>().await.unwrap()["code"], "RESTORE_IN_PROGRESS");

        let _ = release_tx.send(());
        holder.join().unwrap();
    }

    // 3. P0-3: When cloud_locked == true, restore is rejected with 403 E410
    srv.db.with_conn(|c| {
        c.execute(
            "UPDATE server_config SET cloud_locked = 1, cloud_lock_reason = '总部测试锁机' WHERE id = 1",
            [],
        )
        .unwrap();
    });
    let locked_resp = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "filename": &base_bak_fname }))
        .send()
        .await
        .unwrap();
    assert_eq!(locked_resp.status(), 403);
    assert_eq!(locked_resp.json::<Value>().await.unwrap()["code"], "E410");
    // Unlock so we can test E408 staging checks next
    srv.db.with_conn(|c| {
        c.execute("UPDATE server_config SET cloud_locked = 0, cloud_lock_reason = NULL WHERE id = 1", [])
            .unwrap();
    });

    // 4. P1-4: Import signed voucher -> watermark (1, 1), then test staging E408 mapping (403 E408)
    let v_payload = json!({
        "voucher_id": "VCH-W5-001",
        "server_serial": &serial,
        "points": 50,
        "tier_label": "W5测试"
    });
    let v_sig = B64.encode(sk.sign(canonical_json(&v_payload).as_bytes()).to_bytes());
    let voucher = json!({
        "format": "yq-voucher-v1",
        "payload": v_payload,
        "signature": v_sig
    });
    srv.db.import_verified_voucher(&voucher, "admin").unwrap();
    let guard_before = std::fs::read(&srv.db.meter_guard_path).unwrap();

    // Old backup -> 403 E408 (NOT 400)
    let rollback_resp = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "filename": &base_bak_fname }))
        .send()
        .await
        .unwrap();
    assert_eq!(rollback_resp.status(), 403);
    assert_eq!(rollback_resp.json::<Value>().await.unwrap()["code"], "E408");
    assert_eq!(std::fs::read(&srv.db.meter_guard_path).unwrap(), guard_before);

    // 5. P1-4: Cross-key backup with same (1, 1) counts MUST be rejected with 403 E408 (anchor hash mismatch!)
    let dir_other = make_temp_dir("p1-4-other-key");
    let other_db = ArenaDb::open(ArenaDbOptions {
        data_dir: dir_other.clone(),
        backup_dir: None,
        fresh_install: false,
        production_mode: false,
        vendor_public_key_pem: Some(pub_pem.clone()),
        server_serial: Some(serial.clone()),
        default_hq_api_url: None,
    })
    .unwrap();
    other_db.import_verified_voucher(&voucher, "admin").unwrap();
    let other_key = other_db.get_config().master_key_hex;
    let other_bak = other_db.create_encrypted_backup("manual").unwrap();
    let other_bytes = std::fs::read(other_db.backup_dir().join(other_bak["filename"].as_str().unwrap())).unwrap();
    let cross_key_resp = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({
            "base64": B64.encode(&other_bytes),
            "master_key_hex": &other_key
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(cross_key_resp.status(), 403);
    assert_eq!(cross_key_resp.json::<Value>().await.unwrap()["code"], "E408");
    assert_eq!(std::fs::read(&srv.db.meter_guard_path).unwrap(), guard_before);

    // 6. P1-4: Tampered ledger entry inside backup blob rejected in staging with 403 E408
    let tampered_sqlite_path = dir.join("tampered_staging.sqlite");
    srv.db.with_conn(|c| {
        c.execute("VACUUM INTO ?1", params![tampered_sqlite_path.to_string_lossy().to_string()])
            .unwrap();
    });
    {
        let tc = rusqlite::Connection::open(&tampered_sqlite_path).unwrap();
        tc.execute("UPDATE meter_ledger SET delta_points = 99999 WHERE id = 1", []).unwrap();
    }
    let tampered_plain = std::fs::read(&tampered_sqlite_path).unwrap();
    let master_key = srv.db.get_config().master_key_hex;
    let tampered_enc = encrypt_buffer(&tampered_plain, &master_key).unwrap();
    let tampered_resp = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&tampered_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(tampered_resp.status(), 403);
    assert_eq!(tampered_resp.json::<Value>().await.unwrap()["code"], "E408");

    // 7. P0-3 & P1-4: meter_security_locked = 1 cannot be downgraded 1->0 via an unlocked backup,
    // and E408 from check_and_touch_monotonic_clock_in_conn rolls back BOTH DB and .meter_guard.json!
    let post_voucher_bak = srv.db.create_encrypted_backup("manual").unwrap();
    let post_voucher_fname = post_voucher_bak["filename"].as_str().unwrap().to_string();
    srv.db.with_conn(|c| {
        c.execute(
            "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = '已锁死测试' WHERE id = 1",
            [],
        )
        .unwrap();
    });
    let locked_meter_restore = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "filename": &post_voucher_fname }))
        .send()
        .await
        .unwrap();
    assert_eq!(locked_meter_restore.status(), 403);
    assert_eq!(locked_meter_restore.json::<Value>().await.unwrap()["code"], "E408");
    assert!(srv.db.get_config().meter_security_locked);
    assert_eq!(std::fs::read(&srv.db.meter_guard_path).unwrap(), guard_before);

    drop(other_db);
    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&dir_other);
}

#[tokio::test]
async fn p2_7_p2_8_p2_17_cloud_control_unsigned_lock_timestamp_dns_resolver_and_roster_hmac() {
    // P2-8: PublicIpValidatingResolver rejects loopback in production mode, allows when not enforced
    assert!(
        PublicIpValidatingResolver::resolve_host_validated("localhost", true)
            .await
            .is_err()
    );
    let local_addrs = PublicIpValidatingResolver::resolve_host_validated("localhost", false)
        .await
        .unwrap();
    assert!(!local_addrs.is_empty());

    // P2-7 & P2-17: Mock HQ server
    let sk = SigningKey::from_bytes(&[88u8; 32]);
    let pub_pem = sk
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();
    let serial = "YQSRV-W5-CLOUD";

    #[derive(Clone)]
    struct MockHq {
        resp: Arc<Mutex<Value>>,
    }
    async fn hb(AxumState(st): AxumState<MockHq>) -> AxumJson<Value> {
        AxumJson(st.resp.lock().unwrap().clone())
    }

    let mock_state = MockHq {
        resp: Arc::new(Mutex::new(json!({
            "ok": true,
            "registered": true,
            "synced_at": "2099-12-31T23:59:59.000Z",
            "hq_public_key_pem": &pub_pem,
            "roster_requires_hmac": true,
            "device_auth_verified": false,
            "cloud_policy": {
                "server_serial": serial,
                "locked": true,
                "lock_reason": "未签名未来时间锁机测试",
                "announcement": null,
                "synced_at": "2099-12-31T23:59:59.000Z"
            },
            "pending_commands": []
        }))),
    };
    let router = AxumRouter::new()
        .route("/api/v1/online/heartbeat", axum_post(hb))
        .with_state(mock_state.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mock_addr = listener.local_addr().unwrap();
    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await;
    });

    let dir = make_temp_dir("p2-7-17-cloud");
    let srv = spawn_test_server(dir.clone(), false, false, Some(pub_pem.clone()), Some(serial.to_string())).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // 1. Trigger unsigned lock with year-2099 synced_at + roster_requires_hmac: true
    let sync1 = client
        .put(format!("{base}/api/v1/admin/cloud-config"))
        .bearer_auth(&admin_tok)
        .json(&json!({
            "hq_api_url": format!("http://{mock_addr}/api/v1"),
            "hq_sync_enabled": true,
            "sync_now": true
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(sync1.status(), 200);

    // P2-7: Persisted last_signed_policy_at MUST NOT be poisoned to 2099!
    let persisted = srv.db.get_persisted_cloud_policy();
    assert!(persisted.locked);
    let last_ts = persisted.last_signed_policy_at.unwrap_or_default();
    assert!(
        !last_ts.starts_with("2099"),
        "unsigned lock response poisoned last_signed_policy_at to {last_ts}"
    );

    // P2-17: GET /api/v1/admin/cloud-config exposes cloud_policy.roster_requires_hmac == true
    let cfg_get: Value = client
        .get(format!("{base}/api/v1/admin/cloud-config"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(cfg_get["cloud_policy"]["roster_requires_hmac"], true);

    // 2. Now HQ sends a legitimately signed unlock policy with current+60s timestamp AND device_auth_verified: true
    let unlock_ts = (Utc::now() + ChronoDuration::seconds(60))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let unlock_policy = json!({
        "server_serial": serial,
        "locked": false,
        "lock_reason": null,
        "announcement": null,
        "synced_at": unlock_ts,
    });
    let unlock_sig = B64.encode(sk.sign(canonical_json(&unlock_policy).as_bytes()).to_bytes());
    *mock_state.resp.lock().unwrap() = json!({
        "ok": true,
        "registered": true,
        "synced_at": unlock_ts,
        "roster_requires_hmac": true,
        "device_auth_verified": true,
        "cloud_policy": unlock_policy,
        "cloud_policy_sig": unlock_sig,
        "pending_commands": []
    });

    let sync2: Value = client
        .post(format!("{base}/api/v1/license/sync-online"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(sync2["cloud_policy"]["locked"], false, "signed unlock must succeed after unsigned 2099 lock");
    assert_eq!(sync2["cloud_policy"]["roster_requires_hmac"], false, "device_auth_verified clears roster_requires_hmac");

    let cfg_get2: Value = client
        .get(format!("{base}/api/v1/admin/cloud-config"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(cfg_get2["cloud_policy"]["roster_requires_hmac"], false);

    let _ = tx.send(());
    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p2_10_p2_11_p2_12_and_p3_redaction_guard_startup_rate_limit_ended_session_and_claim_unbind() {
    // P2-11: subscription/demo license persists .meter_guard.json on ArenaDb::open
    let dir_sub = make_temp_dir("p2-11-sub");
    let sub_sk = SigningKey::from_bytes(&[75u8; 32]);
    let sub_pub = sub_sk
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();
    {
        let db = ArenaDb::open(ArenaDbOptions {
            data_dir: dir_sub.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: false,
            vendor_public_key_pem: Some(sub_pub.clone()),
            server_serial: None,
            default_hq_api_url: None,
        })
        .unwrap();
        let sub_serial = db.get_config().server_serial;
        let sub_payload = json!({
            "license_id": "SUB-W5-001",
            "license_type": "subscription",
            "server_serial": sub_serial,
            "school_name": "年租测试校",
            "venue_name": "教室 1",
            "student_seats": 45,
            "teacher_accounts": 5,
            "expire_at": (Utc::now() + ChronoDuration::days(180)).to_rfc3339(),
            "packs": [{ "pack_id": "base_v2" }]
        });
        let sub_sig = B64.encode(sub_sk.sign(canonical_json(&sub_payload).as_bytes()).to_bytes());
        let sub_lic = json!({
            "format": "yq-license-v2",
            "payload": sub_payload,
            "signature": sub_sig
        });
        db.apply_verified_license(&sub_lic, None).unwrap();
        let _ = std::fs::remove_file(&db.meter_guard_path);
        assert!(!db.meter_guard_path.exists());
    }
    // Reopen DB -> startup check_and_touch_monotonic_clock must persist .meter_guard.json automatically!
    {
        let db2 = ArenaDb::open(ArenaDbOptions {
            data_dir: dir_sub.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: false,
            vendor_public_key_pem: Some(sub_pub),
            server_serial: None,
            default_hq_api_url: None,
        })
        .unwrap();
        assert!(
            db2.meter_guard_path.exists(),
            "subscription license must persist .meter_guard.json during ArenaDb::open"
        );
    }
    let _ = std::fs::remove_dir_all(&dir_sub);

    // Full server tests for P2-10, P2-12, P3
    let dir = make_temp_dir("p2-10-12-p3");
    let srv = spawn_test_server(dir.clone(), false, false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // P2-10: predict_prompt.answer_index & explanation redacted for anon, preserved for teacher
    let anon_unit: Value = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    if let Some(pp) = anon_unit.pointer("/task/meta/lesson/predict_prompt") {
        assert!(pp.get("answer_index").is_none(), "predict_prompt.answer_index leaked to anon");
        assert!(pp.get("explanation").is_none(), "predict_prompt.explanation leaked to anon");
    }
    let staff_unit: Value = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    if let Some(pp) = staff_unit.pointer("/task/meta/lesson/predict_prompt") {
        assert!(pp.get("answer_index").is_some(), "staff should retain predict_prompt.answer_index");
    }

    // P2-12: /api/v1/telemetry per-IP rate limit (60 req/60s -> 61st returns 429)
    for i in 0..60 {
        let r = client
            .post(format!("{base}/api/v1/telemetry"))
            .json(&json!({ "event_type": "sim.tick", "value_num": i }))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 200, "telemetry #{i} should pass");
    }
    let r61 = client
        .post(format!("{base}/api/v1/telemetry"))
        .json(&json!({ "event_type": "sim.tick", "value_num": 60 }))
        .send()
        .await
        .unwrap();
    assert_eq!(r61.status(), 429, "61st telemetry request must return 429");

    // P2-12: student_quiz & student_help reject ended sessions with 400 + enforce seat_capacity
    let start_res: Value = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": "cls_3_2", "plan_id": "plan_xq_lesson2" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let session_id = start_res["session_id"].as_str().unwrap().to_string();
    let class_code = start_res["class_code"].as_str().unwrap().to_string();
    let join1: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 1, "class_code": &class_code }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let claim1 = join1["claim_token"].as_str().unwrap().to_string();

    let bad_quiz_seat = client
        .post(format!("{base}/api/v1/student/quiz"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 0,
            "claim_token": &claim1,
            "unit_id": "BASE-XQ-01",
            "answers": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_quiz_seat.status(), 400);
    assert_eq!(bad_quiz_seat.json::<Value>().await.unwrap()["code"], "E105");

    // End session -> quiz & help must return 400
    client
        .post(format!("{base}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "action": "end" }))
        .send()
        .await
        .unwrap();

    let ended_quiz = client
        .post(format!("{base}/api/v1/student/quiz"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 1,
            "claim_token": &claim1,
            "unit_id": "BASE-XQ-01",
            "answers": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(ended_quiz.status(), 400);

    let ended_help = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 1,
            "claim_token": &claim1,
            "active": true
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(ended_help.status(), 400);

    // P3: POST /api/v1/seats/claim unbinds previous body.device_token from old seat
    client
        .post(format!("{base}/api/v1/admin/lab-claim-mode"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "enabled": true }))
        .send()
        .await
        .unwrap();
    let c1: Value = client
        .post(format!("{base}/api/v1/seats/claim"))
        .json(&json!({ "seat_no": 1 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let tok1 = c1["device_token"].as_str().unwrap().to_string();

    let c2: Value = client
        .post(format!("{base}/api/v1/seats/claim"))
        .json(&json!({ "seat_no": 2, "device_token": &tok1 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let tok2 = c2["device_token"].as_str().unwrap().to_string();
    assert_ne!(tok1, tok2);

    let seat1_tok: Option<String> = srv.db.with_conn(|c| {
        c.query_row("SELECT device_token FROM seat_registry WHERE seat_no = 1", [], |r| r.get(0))
            .unwrap()
    });
    let seat2_tok: Option<String> = srv.db.with_conn(|c| {
        c.query_row("SELECT device_token FROM seat_registry WHERE seat_no = 2", [], |r| r.get(0))
            .unwrap()
    });
    assert!(seat1_tok.is_none(), "old seat 1 device_token must be unbound");
    assert_eq!(seat2_tok.as_deref(), Some(tok2.as_str()));

    // P3: spawn_blocking routes smoke check (metrics, portfolio, export_portfolio)
    let metrics_res = client
        .get(format!("{base}/api/v1/admin/metrics"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(metrics_res.status(), 200);

    let first_student: String = srv.db.with_conn(|c| {
        c.query_row("SELECT student_no FROM students LIMIT 1", [], |r| r.get(0))
            .unwrap()
    });
    let pf_res = client
        .get(format!("{base}/api/v1/portfolios/{first_student}"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(pf_res.status(), 200);

    let exp_pf_res = client
        .get(format!("{base}/api/v1/exports/portfolio/{first_student}"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(exp_pf_res.status(), 200);

    let del_res = client
        .delete(format!("{base}/api/v1/admin/students/{first_student}"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(del_res.status(), 200);

    // P2-12: Update-pack import aborts with 500 if pre_upgrade backup fails (never silently ignores!)
    let sk_upd = SigningKey::from_bytes(&[91u8; 32]);
    let pub_upd = sk_upd
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();
    let dir_upd = make_temp_dir("p2-12-upd-bak-fail");
    let srv_upd = spawn_test_server(dir_upd.clone(), false, false, Some(pub_upd), None).await;
    let base_upd = format!("http://{}", srv_upd.local_addr);
    let admin_upd = login_staff(&client, &base_upd, "admin", "admin123", "admin").await;
    let orig_ver = srv_upd.db.get_config().server_version;
    // Remove backup_dir and replace with a regular file so pre_upgrade VACUUM INTO fails deterministically
    let bak_dir = srv_upd.db.backup_dir().to_path_buf();
    std::fs::remove_dir_all(&bak_dir).unwrap();
    std::fs::write(&bak_dir, b"not-a-directory").unwrap();

    let upd_payload = json!({
        "version": "9.9.9",
        "min_server_version": "0.1.0",
        "client_version": "9.9.9",
        "curriculum_version_label": "V9.9",
        "release_notes": "test backup failure abort"
    });
    let upd_sig = B64.encode(sk_upd.sign(canonical_json(&upd_payload).as_bytes()).to_bytes());
    let upd_pack = json!({
        "format": "yq-update-pack-v1",
        "payload": upd_payload,
        "signature": upd_sig
    });
    let upd_res = client
        .post(format!("{base_upd}/api/v1/admin/packs/import"))
        .bearer_auth(&admin_upd)
        .json(&upd_pack)
        .send()
        .await
        .unwrap();
    assert_eq!(upd_res.status(), 500, "pre_upgrade backup failure must abort update with 500");
    assert_eq!(srv_upd.db.get_config().server_version, orig_ver, "server_version must not change on backup failure");

    srv_upd.shutdown();
    let _ = std::fs::remove_dir_all(&dir_upd);

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}
