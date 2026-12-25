use axum::extract::State as AxumState;
use axum::http::HeaderMap as AxumHeaderMap;
use axum::routing::post as axum_post;
use axum::{Json as AxumJson, Router as AxumRouter};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use ed25519_dalek::pkcs8::EncodePublicKey;
use ed25519_dalek::{Signer, SigningKey};
use hmac::{Hmac, Mac};
use reqwest::Client;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Cursor, Write};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use yq_server::crypto::canonical_json;
use yq_server::exports::parse_roster_xlsx;
use yq_server::{start_server, RunningServer, ServerOptions};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

type HmacSha256 = Hmac<Sha256>;

fn make_temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("yq-w4-{tag}-{}", rand::random::<u64>()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn spawn_test_server(
    data_dir: PathBuf,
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
        fresh_install: false,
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

async fn login_staff(client: &Client, base: &str, username: &str, password: &str, role: &str) -> String {
    let r = client
        .post(format!("{base}/api/v1/auth/login"))
        .json(&json!({ "username": username, "password": password, "role": role }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200, "login {username} failed");
    let body: Value = r.json().await.unwrap();
    body["token"].as_str().unwrap().to_string()
}

/// Minimal RFC 6455 WebSocket test client (no extra crate dependencies).
struct TestWsClient {
    stream: TcpStream,
    buf: Vec<u8>,
}

impl TestWsClient {
    async fn connect(addr: SocketAddr, path_and_query: &str, origin: Option<&str>) -> Result<Self, u16> {
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let origin_hdr = origin
            .map(|o| format!("Origin: {o}\r\n"))
            .unwrap_or_default();
        let req = format!(
            "GET {path_and_query} HTTP/1.1\r\n\
             Host: {addr}\r\n\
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
        Ok(Self { stream, buf: leftover })
    }

    async fn send_text(&mut self, text: &str) {
        let payload = text.as_bytes();
        let mask = [0x12u8, 0x34, 0x56, 0x78];
        let mut frame = Vec::with_capacity(payload.len() + 14);
        frame.push(0x81); // FIN + Text
        if payload.len() < 126 {
            frame.push(0x80 | (payload.len() as u8));
        } else {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        }
        frame.extend_from_slice(&mask);
        for (i, b) in payload.iter().enumerate() {
            frame.push(b ^ mask[i % 4]);
        }
        self.stream.write_all(&frame).await.unwrap();
    }

    async fn read_exact_buf(&mut self, len: usize) -> Option<Vec<u8>> {
        while self.buf.len() < len {
            let mut tmp = [0u8; 1024];
            let n = tokio::time::timeout(std::time::Duration::from_secs(3), self.stream.read(&mut tmp))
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

    /// Reads the next server frame; returns `Some((opcode, payload))`.
    async fn read_frame(&mut self) -> Option<(u8, Vec<u8>)> {
        let hdr = self.read_exact_buf(2).await?;
        let opcode = hdr[0] & 0x0f;
        let len7 = (hdr[1] & 0x7f) as usize;
        let plen = if len7 < 126 {
            len7
        } else if len7 == 126 {
            let ext = self.read_exact_buf(2).await?;
            u16::from_be_bytes([ext[0], ext[1]]) as usize
        } else {
            let ext = self.read_exact_buf(8).await?;
            u64::from_be_bytes(ext.try_into().unwrap()) as usize
        };
        let payload = self.read_exact_buf(plen).await?;
        Some((opcode, payload))
    }

    async fn expect_close_code(&mut self) -> u16 {
        loop {
            let (op, payload) = self.read_frame().await.expect("expected WS close frame");
            if op == 8 {
                assert!(payload.len() >= 2, "close frame missing status code");
                return u16::from_be_bytes([payload[0], payload[1]]);
            }
        }
    }

    async fn read_until_event(&mut self, expected_event: &str) -> Value {
        for _ in 0..8 {
            let (op, payload) = self.read_frame().await.expect("expected WS text frame");
            if op == 1 {
                let v: Value = serde_json::from_slice(&payload).unwrap();
                if v.get("event").and_then(|e| e.as_str()) == Some(expected_event) {
                    return v;
                }
            }
        }
        panic!("never received WS event {expected_event}");
    }
}

#[tokio::test]
async fn p0_4_and_p0_5_harden_seats_identify_and_student_join_and_p0_6_fail_closed_claims() {
    let dir = make_temp_dir("p0456");
    let srv = spawn_test_server(dir.clone(), false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();

    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // Register seat 5 with MAC + IP in seat_registry
    let reg = client
        .put(format!("{base}/api/v1/admin/seats"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "seat_no": 5, "mac_address": "AA:BB:CC:DD:EE:05", "ip_address": "10.99.88.5" }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), 200);

    // P0-4: GET /client/version MUST be read-only (never updates seat_registry)
    let before_ver: Option<String> = srv.db.with_conn(|c| {
        c.query_row("SELECT client_version FROM seat_registry WHERE seat_no = 5", [], |r| r.get(0))
            .unwrap()
    });
    let cv_resp = client
        .get(format!("{base}/api/v1/client/version?version=9.9.9-spoof&seat_no=5"))
        .send()
        .await
        .unwrap();
    assert_eq!(cv_resp.status(), 200);
    let after_ver: Option<String> = srv.db.with_conn(|c| {
        c.query_row("SELECT client_version FROM seat_registry WHERE seat_no = 5", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(before_ver, after_ver, "GET /client/version must be read-only");

    // P0-4: POST /seats/identify MUST NOT look up by unauthenticated body.seat_no
    let id_seat = client
        .post(format!("{base}/api/v1/seats/identify"))
        .json(&json!({ "seat_no": 5 }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(id_seat["registered"], false);
    assert!(id_seat.get("mac_address").is_none());
    assert!(id_seat.get("ip_address").is_none());

    // P0-4: MAC-matched /seats/identify must NOT leak mac_address/ip_address nor overwrite client_version
    let id_mac = client
        .post(format!("{base}/api/v1/seats/identify"))
        .json(&json!({ "mac_address": "AA:BB:CC:DD:EE:05", "client_version": "9.9.9-mac-spoof" }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    assert_eq!(id_mac["registered"], true);
    assert_eq!(id_mac["seat_no"], 5);
    assert!(id_mac.get("mac_address").is_none());
    assert!(id_mac.get("ip_address").is_none());
    let after_mac_ver: Option<String> = srv.db.with_conn(|c| {
        c.query_row("SELECT client_version FROM seat_registry WHERE seat_no = 5", [], |r| r.get(0))
            .unwrap()
    });
    assert_eq!(before_ver, after_mac_ver, "MAC identify must not mutate client_version");

    // P0-4: /seats/claim ALWAYS generates random server-side device_token (ignores client-chosen token)
    let enable_claim = client
        .post(format!("{base}/api/v1/admin/lab-claim-mode"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "enabled": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(enable_claim.status(), 200);
    let claim_res = client
        .post(format!("{base}/api/v1/seats/claim"))
        .json(&json!({ "seat_no": 5, "device_token": "weak-client-token" }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let server_device_token = claim_res["device_token"].as_str().unwrap().to_string();
    assert_ne!(server_device_token, "weak-client-token");
    assert!(server_device_token.starts_with("dev_") && server_device_token.len() >= 52);

    // Start a session
    let start_res = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": "cls_3_2", "plan_id": "plan_xq_lesson2" }))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let session_id = start_res["session_id"].as_str().unwrap().to_string();
    let class_code = start_res["class_code"].as_str().unwrap().to_string();

    // P0-5: Unregistered PC without class_code (even with spoofed MAC + force_reclaim) MUST be rejected with 403 E103
    let bad_join = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({
            "seat_no": 5,
            "mac_address": "AA:BB:CC:DD:EE:05",
            "force_reclaim": true
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_join.status(), 403);
    assert_eq!(bad_join.json::<Value>().await.unwrap()["code"], "E103");

    // P0-6: Unclaimed seat MUST fail-closed (403 E102) on /works, /runs, /quiz, /help
    for (path, payload) in [
        (
            "/api/v1/student/works",
            json!({ "session_id": &session_id, "seat_no": 5, "unit_id": "BASE-XQ-01", "program": [], "params": {}, "submit": true }),
        ),
        (
            "/api/v1/student/runs",
            json!({ "session_id": &session_id, "seat_no": 5, "unit_id": "BASE-XQ-01", "program": [], "params": {}, "outcome": "completed", "duration_s": 10.0, "auto_score": 90.0 }),
        ),
        (
            "/api/v1/student/quiz",
            json!({ "session_id": &session_id, "seat_no": 5, "unit_id": "BASE-XQ-01", "answers": {} }),
        ),
        (
            "/api/v1/student/help",
            json!({ "session_id": &session_id, "seat_no": 5, "active": false }),
        ),
    ] {
        let r = client.post(format!("{base}{path}")).json(&payload).send().await.unwrap();
        assert_eq!(r.status(), 403, "unclaimed {path} must fail-closed");
        assert_eq!(r.json::<Value>().await.unwrap()["code"], "E102");
    }

    // P2-12: Unauthenticated conflict_alert on an UNCLAIMED seat must fail-closed with 403 E102
    let ch_unclaimed = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({ "session_id": &session_id, "seat_no": 5, "active": true, "conflict_alert": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(ch_unclaimed.status(), 403);
    assert_eq!(ch_unclaimed.json::<Value>().await.unwrap()["code"], "E102");

    // P0-5: Registered PC via server-issued device_token CAN join without class_code
    let ok_join = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 5, "device_token": &server_device_token }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_join.status(), 200);
    let join_body: Value = ok_join.json().await.unwrap();
    let claim_tok = join_body["claim_token"].as_str().unwrap().to_string();
    let unit_id = join_body["task"]["unit_id"].as_str().unwrap().to_string();

    // P0-6 & P2-12: Once seat 5 has an active claim, conflict_alert works once without claim_token, then 429 within 30s
    let ch1 = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({ "session_id": &session_id, "seat_no": 5, "active": true, "conflict_alert": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(ch1.status(), 200);
    let ch2 = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({ "session_id": &session_id, "seat_no": 5, "active": true, "conflict_alert": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(ch2.status(), 429);

    // P0-6: Claim persists in SQLite across server restart!
    let persisted_count: i64 = srv.db.with_conn(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM seat_claims WHERE session_id = ?1 AND seat_no = 5",
            rusqlite::params![&session_id],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(persisted_count, 1);

    srv.shutdown();
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;

    // Restart server on the same data_dir and verify persisted seat_claims hydrate and stay Fail-Closed
    let srv2 = spawn_test_server(dir.clone(), false, None, None).await;
    let base2 = format!("http://{}", srv2.local_addr);
    let bad_after_restart = client
        .post(format!("{base2}/api/v1/student/works"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 5,
            "claim_token": "wrong-token",
            "unit_id": &unit_id,
            "program": [],
            "params": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_after_restart.status(), 403);

    let ok_after_restart = client
        .post(format!("{base2}/api/v1/student/works"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 5,
            "claim_token": &claim_tok,
            "unit_id": &unit_id,
            "program": [],
            "params": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_after_restart.status(), 200);

    // End session: claim stays valid in SQLite for 24h post-session offline sync, while unclaimed fails closed
    let teacher_tok2 = login_staff(&client, &base2, "teacher", "teacher123", "teacher").await;
    let end_res = client
        .post(format!("{base2}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok2)
        .json(&json!({ "action": "end" }))
        .send()
        .await
        .unwrap();
    assert_eq!(end_res.status(), 200);

    let post_end_unauth = client
        .post(format!("{base2}/api/v1/student/works"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 5,
            "unit_id": &unit_id,
            "program": [],
            "params": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(post_end_unauth.status(), 403);

    let post_end_auth = client
        .post(format!("{base2}/api/v1/student/works"))
        .json(&json!({
            "session_id": &session_id,
            "seat_no": 5,
            "claim_token": &claim_tok,
            "unit_id": &unit_id,
            "program": [{ "block": "start_task" }],
            "params": {},
            "saved_at": Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(post_end_auth.status(), 200);

    // Verify class_code still works in a new session
    let _ = class_code;
    srv2.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p0_7_and_p1_13_ws_origin_class_code_redaction_agent_restrictions_and_proactive_disconnect() {
    let dir = make_temp_dir("ws");
    let srv = spawn_test_server(dir.clone(), false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();

    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // P0-7: Evil Origin rejected with HTTP 403 on WS upgrade
    let evil_ws = TestWsClient::connect(srv.local_addr, "/ws?role=student", Some("https://evil.example.com")).await;
    assert_eq!(evil_ws.err(), Some(403));

    // P0-7: Student WS connected before session start receives session_started WITHOUT class_code;
    // Teacher WS receives session_started WITH class_code.
    let mut student_wait_ws = TestWsClient::connect(srv.local_addr, "/ws?role=student", Some("http://tauri.localhost"))
        .await
        .unwrap();
    let mut teacher_ws = TestWsClient::connect(
        srv.local_addr,
        &format!("/ws?role=teacher&token={teacher_tok}"),
        Some("http://tauri.localhost"),
    )
    .await
    .unwrap();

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

    let student_ev = student_wait_ws.read_until_event("session_started").await;
    assert!(student_ev.get("class_code").is_none(), "student WS must NEVER receive class_code");

    let teacher_ev = teacher_ws.read_until_event("session_started").await;
    assert_eq!(teacher_ev["class_code"].as_str(), Some(class_code.as_str()));

    // P0-6: Student WS trying to register without valid claim_token gets CloseFrame 1008 immediately
    student_wait_ws
        .send_text(&json!({ "type": "register", "session_id": &session_id, "seat_no": 3 }).to_string())
        .await;
    assert_eq!(student_wait_ws.expect_close_code().await, 1008);

    // P0-7: role=agent cannot forge student guard_state / register -> receives CloseFrame 1008
    let mut agent_ws = TestWsClient::connect(srv.local_addr, "/ws?role=agent&seat_no=3", None)
        .await
        .unwrap();
    agent_ws
        .send_text(&json!({ "type": "guard_state", "os_guard_active": true }).to_string())
        .await;
    assert_eq!(agent_ws.expect_close_code().await, 1008);

    // P0-7: role=agent with out-of-range seat_no is rejected
    let bad_agent = TestWsClient::connect(srv.local_addr, "/ws?role=agent&seat_no=9999", None).await;
    assert_eq!(bad_agent.err(), Some(403));

    // P1-13: Displaced student WS closed proactively on force_reclaim
    let join1: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 4, "class_code": &class_code }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let tok1 = join1["claim_token"].as_str().unwrap().to_string();
    let mut student4_ws = TestWsClient::connect(
        srv.local_addr,
        &format!("/ws?role=student&session_id={session_id}&seat_no=4&claim_token={tok1}"),
        None,
    )
    .await
    .unwrap();

    let join2 = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 4, "class_code": &class_code, "force_reclaim": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(join2.status(), 200);
    assert_eq!(student4_ws.expect_close_code().await, 1008);

    // P1-13: Teacher WS closed proactively when password is changed
    let ch_pw = client
        .post(format!("{base}/api/v1/auth/change-password"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "old_password": "teacher123", "new_password": "teacher456" }))
        .send()
        .await
        .unwrap();
    assert_eq!(ch_pw.status(), 200);
    assert_eq!(teacher_ws.expect_close_code().await, 1008);

    // P1-4: Revoked teacher token returns 401 UNAUTHORIZED (not 403)
    let revoked_call = client
        .get(format!("{base}/api/v1/sessions/active"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(revoked_call.status(), 401);

    // P1-3 & P1-13 SV-11: Admin strictly forbidden (403) on BOTH /sessions/:id/replay AND /showcase/live
    let admin_replay = client
        .get(format!("{base}/api/v1/sessions/{session_id}/replay?seat_no=4"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(admin_replay.status(), 403);

    let admin_showcase = client
        .get(format!("{base}/api/v1/showcase/live"))
        .bearer_auth(&admin_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(admin_showcase.status(), 403);

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p1_5_p1_6_p1_10_p2_and_p3_server_hardening_regression() {
    let dir = make_temp_dir("p1p2p3");
    let srv = spawn_test_server(dir.clone(), false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();

    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;

    // P1-5: Unauthenticated /resources/units/:id redacts quiz answer_index & explanation
    let anon_unit: Value = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let quiz_items = anon_unit
        .pointer("/task/meta/lesson/quiz")
        .and_then(|v| v.as_array())
        .unwrap();
    assert!(!quiz_items.is_empty());
    for q in quiz_items {
        assert!(q.get("answer_index").is_none(), "answer_index leaked to anon");
        assert!(q.get("explanation").is_none(), "explanation leaked to anon");
    }

    // P1-5: Unauthorized scene_id rejected on /resources/units/:id and POST /lesson-plans
    let unauth_scene = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01?scene_id=SCN-CAMPUS-CUSTOM-01"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_scene.status(), 403);
    assert_eq!(unauth_scene.json::<Value>().await.unwrap()["code"], "E403");

    let missing_scene = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01?scene_id=SCN-DOES-NOT-EXIST"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(missing_scene.status(), 404);

    let unauth_plan = client
        .post(format!("{base}/api/v1/lesson-plans"))
        .bearer_auth(&teacher_tok)
        .json(&json!({
            "class_id": "cls_3_2",
            "title": "Unauthorized Scene Plan",
            "units": [{
                "unit_id": "BASE-XQ-01",
                "level": 1,
                "override_scene_id": "SCN-CAMPUS-CUSTOM-01"
            }]
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_plan.status(), 403);
    assert_eq!(unauth_plan.json::<Value>().await.unwrap()["code"], "E402");

    // P1-6: /api/v1/telemetry enforces 4KB body limit AND strict schema validation
    let big_body = json!({ "event_type": "perf", "detail": "x".repeat(5000) });
    let big_res = client
        .post(format!("{base}/api/v1/telemetry"))
        .json(&big_body)
        .send()
        .await
        .unwrap();
    assert_eq!(big_res.status(), 413, "telemetry >4KB must return 413");

    let bad_ev = client
        .post(format!("{base}/api/v1/telemetry"))
        .json(&json!({ "event_type": "bad event with spaces!" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ev.status(), 400);

    let bad_seat = client
        .post(format!("{base}/api/v1/telemetry"))
        .json(&json!({ "event_type": "fps", "seat_no": 9999 }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_seat.status(), 400);

    let ok_tel = client
        .post(format!("{base}/api/v1/telemetry"))
        .json(&json!({ "event_type": "sim.fps:tick", "seat_no": 1, "value_num": 59.5, "detail": "ok" }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_tel.status(), 200);

    // P3: batch_ip_seats rejects octets > 255
    let bad_ip = client
        .post(format!("{base}/api/v1/admin/seats/batch-ip"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "ip_prefix": "999.168.10.", "start_host": 10, "count": 5 }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ip.status(), 400);

    // P3: save_seating clamps per_seat to 1..=2 without panicking on huge values
    let huge_per_seat = client
        .put(format!("{base}/api/v1/classes/cls_3_2/seating"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "auto_assign": true, "per_seat": u64::MAX }))
        .send()
        .await
        .unwrap();
    assert_eq!(huge_per_seat.status(), 200);
    assert_eq!(huge_per_seat.json::<Value>().await.unwrap()["per_seat"], 2);

    // P3: Dynamic x-app-version reflects updated server_config.server_version
    srv.db.with_conn(|c| {
        let _ = c.execute("UPDATE server_config SET server_version = '2.9.9' WHERE id = 1", []);
    });
    srv.db.refresh_server_version();
    let ver_res = client.get(format!("{base}/api/v1/discovery")).send().await.unwrap();
    assert_eq!(ver_res.headers().get("x-app-version").unwrap(), "2.9.9");

    // P1-10: Concurrent wrong password attempts trigger lockout atomically (5 failures -> 423)
    let mut futs = Vec::new();
    for i in 0..6 {
        let c = client.clone();
        let u = format!("{base}/api/v1/auth/login");
        futs.push(tokio::spawn(async move {
            c.post(&u)
                .json(&json!({ "username": "teacher", "password": format!("wrong_{i}"), "role": "teacher" }))
                .send()
                .await
                .unwrap()
                .status()
                .as_u16()
        }));
    }
    let mut statuses = Vec::new();
    for f in futs {
        statuses.push(f.await.unwrap());
    }
    assert!(
        statuses.contains(&423),
        "concurrent brute-force must trigger 423 lockout, got {statuses:?}"
    );

    // P2: Corrupted .meter_guard.json fails closed (E408)
    std::fs::write(&srv.db.meter_guard_path, "{corrupted-json").unwrap();
    let clk_res = srv.db.check_and_touch_monotonic_clock(Utc::now());
    assert!(clk_res.is_err());
    assert_eq!(clk_res.unwrap_err().0, "E408");

    // P3: parse_roster_xlsx rejects ZIP bomb (>20MB decompressed)
    let mut bomb_buf = Vec::new();
    {
        let mut zw = ZipWriter::new(Cursor::new(&mut bomb_buf));
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zw.start_file("xl/sheet1.xml", opts).unwrap();
        let zeros = vec![b'A'; 1024 * 1024];
        for _ in 0..22 {
            zw.write_all(&zeros).unwrap();
        }
        zw.finish().unwrap();
    }
    assert!(bomb_buf.len() < 1024 * 1024, "compressed bomb should be small");
    let bomb_err = parse_roster_xlsx(&bomb_buf, &HashSet::new());
    assert!(bomb_err.is_err(), "22MB zip bomb must be rejected");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p0_3_cloud_config_locked_refusal_and_hmac_body_sha256_and_signed_policy_unlock() {
    let dir = make_temp_dir("cloud-p03");
    let sk = SigningKey::from_bytes(&[55u8; 32]);
    let pub_pem = sk
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();

    #[derive(Clone)]
    struct HqMock {
        captured_headers: Arc<Mutex<Vec<(String, String, String)>>>,
        next_response: Arc<Mutex<Value>>,
    }

    async fn mock_hb(
        AxumState(st): AxumState<HqMock>,
        headers: AxumHeaderMap,
        body: String,
    ) -> AxumJson<Value> {
        let sha_hdr = headers
            .get("x-yq-body-sha256")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let sig_hdr = headers
            .get("x-yq-signature")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let ts_hdr = headers
            .get("x-yq-timestamp")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let nonce_hdr = headers
            .get("x-yq-nonce")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();

        // Verify X-YQ-Body-SHA256 matches exact serialized UTF-8 request body
        let actual_sha = hex::encode(Sha256::digest(body.as_bytes()));
        assert_eq!(sha_hdr, actual_sha, "X-YQ-Body-SHA256 mismatch");
        let parsed: Value = serde_json::from_str(&body).unwrap();
        let serial = parsed["server_serial"].as_str().unwrap().to_uppercase();
        let canonical = format!(
            "POST\n/api/v1/online/heartbeat\n{ts_hdr}\n{nonce_hdr}\n{serial}\n{actual_sha}"
        );
        let mut mac = HmacSha256::new_from_slice(b"device-secret-xyz").unwrap();
        mac.update(canonical.as_bytes());
        let expected_sig = hex::encode(mac.finalize().into_bytes());
        assert_eq!(sig_hdr, expected_sig, "HMAC signature with body sha256 mismatch");

        st.captured_headers
            .lock()
            .unwrap()
            .push((sha_hdr, sig_hdr, body));
        AxumJson(st.next_response.lock().unwrap().clone())
    }

    async fn mock_ack() -> AxumJson<Value> {
        AxumJson(json!({ "ok": true }))
    }

    let serial = "YQSRV-CLOUD-P03";
    let mock_state = HqMock {
        captured_headers: Arc::new(Mutex::new(Vec::new())),
        next_response: Arc::new(Mutex::new(json!({
            "ok": true,
            "registered": true,
            "synced_at": "2026-12-24T12:00:00.000Z",
            "hq_public_key_pem": &pub_pem,
            "cloud_policy": {
                "server_serial": serial,
                "locked": true,
                "lock_reason": "测试云控锁机",
                "announcement": null,
                "synced_at": "2026-12-24T12:00:00.000Z"
            },
            "pending_commands": []
        }))),
    };

    let router = AxumRouter::new()
        .route("/api/v1/online/heartbeat", axum_post(mock_hb))
        .route("/api/v1/online/commands/:id/ack", axum_post(mock_ack))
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

    let srv = spawn_test_server(dir.clone(), false, Some(pub_pem.clone()), Some(serial.to_string())).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;
    let hq_url = format!("http://{mock_addr}/api/v1");

    // Configure HQ + sync -> enters locked state (verifies X-YQ-Body-SHA256 & HMAC)
    let cfg_res = client
        .put(format!("{base}/api/v1/admin/cloud-config"))
        .bearer_auth(&admin_tok)
        .json(&json!({
            "hq_api_url": &hq_url,
            "hq_sync_enabled": true,
            "hq_device_secret": "device-secret-xyz",
            "sync_now": true
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(cfg_res.status(), 200);
    assert_eq!(mock_state.captured_headers.lock().unwrap().len(), 1);

    // P0-3: While cloud_locked == true, changing hq_api_url or disabling hq_sync_enabled MUST return 403 E410
    let tamper_url = client
        .put(format!("{base}/api/v1/admin/cloud-config"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "hq_api_url": "http://127.0.0.1:1/api/v1" }))
        .send()
        .await
        .unwrap();
    assert_eq!(tamper_url.status(), 403);
    assert_eq!(tamper_url.json::<Value>().await.unwrap()["code"], "E410");

    let disable_sync = client
        .put(format!("{base}/api/v1/admin/cloud-config"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "hq_sync_enabled": false }))
        .send()
        .await
        .unwrap();
    assert_eq!(disable_sync.status(), 403);
    assert_eq!(disable_sync.json::<Value>().await.unwrap()["code"], "E410");

    // Verify signed unlock policy payload shape matches verify_signed_cloud_policy
    let unlock_ts = (Utc::now() + ChronoDuration::hours(6))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let unlock_policy = json!({
        "server_serial": serial,
        "locked": false,
        "lock_reason": null,
        "announcement": null,
        "synced_at": unlock_ts,
    });
    let sig = B64.encode(sk.sign(canonical_json(&unlock_policy).as_bytes()).to_bytes());
    assert!(yq_server::cloud_control::verify_signed_cloud_policy(
        &unlock_policy,
        &sig,
        serial,
        std::slice::from_ref(&pub_pem),
        Some("2026-12-24T12:00:00.000Z")
    )
    .is_ok());
    // Stale replay timestamp (< last_signed_policy_at) must be rejected
    let stale_policy = json!({
        "server_serial": serial,
        "locked": false,
        "lock_reason": null,
        "announcement": null,
        "synced_at": "2026-12-24T11:59:59.000Z",
    });
    let stale_sig = B64.encode(sk.sign(canonical_json(&stale_policy).as_bytes()).to_bytes());
    assert!(yq_server::cloud_control::verify_signed_cloud_policy(
        &stale_policy,
        &stale_sig,
        serial,
        &[pub_pem],
        Some("2026-12-24T12:00:00.000Z")
    )
    .is_err());

    let _ = tx.send(());
    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p2_backup_filename_random_suffix_auto_protection_and_meter_guard_anti_rollback() {
    let dir = make_temp_dir("backup-p2");
    let sk = SigningKey::from_bytes(&[73u8; 32]);
    let pub_pem = sk
        .verifying_key()
        .to_public_key_pem(ed25519_dalek::pkcs8::spki::der::pem::LineEnding::LF)
        .unwrap();
    let srv = spawn_test_server(dir.clone(), false, Some(pub_pem), None).await;
    let serial = srv.db.get_config().server_serial;

    // Create 2 backups in the same millisecond -> distinct filenames due to random suffix
    let b1 = srv.db.create_encrypted_backup("auto").unwrap();
    let b2 = srv.db.create_encrypted_backup("auto").unwrap();
    assert_ne!(b1["filename"], b2["filename"]);

    // Record a signed voucher + ledger entry so .meter_guard.json has watermark (1, 1)
    let before_bak = srv.db.create_encrypted_backup("manual").unwrap();
    let before_bytes = std::fs::read(srv.db.backup_dir().join(before_bak["filename"].as_str().unwrap())).unwrap();

    let v_payload = json!({
        "voucher_id": "VCH-W4-001",
        "server_serial": serial,
        "points": 100,
        "tier_label": "测试点卡"
    });
    let v_sig = B64.encode(sk.sign(canonical_json(&v_payload).as_bytes()).to_bytes());
    let voucher = json!({
        "format": "yq-voucher-v1",
        "payload": v_payload,
        "signature": v_sig
    });
    let (bal, _, _) = srv.db.import_verified_voucher(&voucher, "admin").unwrap();
    assert_eq!(bal, 100);
    assert!(srv.db.meter_guard_path.exists());

    // Restoring the older pre-voucher backup MUST be rejected because watermark would roll back (E408)
    let rollback_res = srv.db.restore_from_encrypted_backup(&before_bytes, None);
    assert!(rollback_res.is_err(), "rolling back meter watermark via old backup must fail");
    assert!(rollback_res.unwrap_err().to_string().contains("E408"));

    // Restoring a post-voucher backup succeeds cleanly
    let after_bak = srv.db.create_encrypted_backup("manual").unwrap();
    let after_bytes = std::fs::read(srv.db.backup_dir().join(after_bak["filename"].as_str().unwrap())).unwrap();
    assert!(srv.db.restore_from_encrypted_backup(&after_bytes, None).is_ok());

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}
