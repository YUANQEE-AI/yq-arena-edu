use axum::extract::State as AxumState;
use axum::http::{HeaderMap as AxumHeaderMap, HeaderValue, StatusCode as AxumStatusCode};
use axum::routing::post as axum_post;
use axum::{Json as AxumJson, Router as AxumRouter};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{Duration as ChronoDuration, Utc};
use ed25519_dalek::pkcs8::EncodePublicKey;
use ed25519_dalek::{Signer, SigningKey};
use reqwest::Client;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use yq_server::cloud_control::verify_signed_cloud_policy;
use yq_server::crypto::{
    canonical_json, compute_meter_ledger_hash, encrypt_buffer, hash_voucher_id,
};
use yq_server::db::backup::BackupRestoreError;
use yq_server::db::{ArenaDb, ArenaDbOptions};
use yq_server::machine_id::get_machine_server_serial_with_container;
use yq_server::routes::ws::is_same_origin_ws_with_config;
use yq_server::state::extract_client_ip_with_config;
use yq_server::{start_server, RunningServer, ServerOptions};

fn make_temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("yq-w6-{tag}-{}", rand::random::<u64>()));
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
        "tier_label": "Wave6测试点卡"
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
    async fn connect(addr: SocketAddr, path_and_query: &str) -> Result<Self, u16> {
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let req = format!(
            "GET {path_and_query} HTTP/1.1\r\n\
             Host: {addr}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        stream.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        let mut tmp = [0u8; 1024];
        let header_end = loop {
            let n = stream.read(&mut tmp).await.unwrap();
            assert!(n > 0, "EOF before WS upgrade headers");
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

    async fn send_text(&mut self, text: &str) {
        let payload = text.as_bytes();
        let mask = [0x31u8, 0x42, 0x53, 0x64];
        let mut frame = Vec::with_capacity(payload.len() + 14);
        frame.push(0x81);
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

    async fn read_until_event(&mut self, expected_event: &str) -> Value {
        for _ in 0..16 {
            let (op, payload) = self
                .read_frame(3000)
                .await
                .unwrap_or_else(|| panic!("timed out waiting for WS event {expected_event}"));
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

fn export_sqlite_snapshot(db: &ArenaDb, path: &PathBuf) {
    let _ = std::fs::remove_file(path);
    db.with_conn(|c| {
        c.execute(
            "VACUUM INTO ?1",
            params![path.to_string_lossy().to_string()],
        )
        .unwrap();
    });
}

#[tokio::test]
async fn p0_1_and_p1_1_backup_restore_blocks_license_forgery_hq_pubkey_injection_and_serial_cloning() {
    let (vendor_sk, vendor_pub) = gen_keypair(11);
    let (attacker_sk, attacker_pub) = gen_keypair(99);
    let serial = "YQSRV-W6-P01A";
    let dir = make_temp_dir("p0-1");
    let srv = spawn_test_server(
        dir.clone(),
        false,
        false,
        Some(vendor_pub.clone()),
        Some(serial.to_string()),
    )
    .await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;
    let master_key = srv.db.get_config().master_key_hex;

    // 1. P0-1: Forged license signed by attacker key + injected attacker hq_public_key_pem MUST be rejected with 403 E408!
    let snap1 = dir.join("forged_lic_and_pub.sqlite");
    export_sqlite_snapshot(&srv.db, &snap1);
    {
        let tc = Connection::open(&snap1).unwrap();
        let forged_lic = sign_license(
            &attacker_sk,
            json!({
                "license_id": "FORGED-200",
                "server_serial": serial,
                "school_name": "伪造名校",
                "venue_name": "教室",
                "student_seats": 200,
                "teacher_accounts": 50,
                "license_type": "perpetual",
                "country_code": "CN",
                "packs": [{ "pack_id": "PACK-BASE-1.0" }]
            }),
        );
        tc.execute(
            "UPDATE server_config SET hq_public_key_pem = ?1 WHERE id = 1",
            params![&attacker_pub],
        )
        .unwrap();
        tc.execute("UPDATE licenses SET is_current = 0", []).unwrap();
        tc.execute(
            "INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES ('FORGED-200', ?1, '2026-12-24T00:00:00.000Z', 1)",
            params![forged_lic.to_string()],
        )
        .unwrap();
    }
    let forged_enc = encrypt_buffer(&std::fs::read(&snap1).unwrap(), &master_key).unwrap();
    let r1 = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&forged_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(r1.status(), 403);
    assert_eq!(r1.json::<Value>().await.unwrap()["code"], "E408");
    assert!(
        srv.db.get_hq_public_key_pem().is_none(),
        "attacker hq_public_key_pem must never be adopted"
    );

    // 2. P0-1 & P1-1: Backup injecting attacker hq_public_key_pem + cloning server_serial (same key, valid DEMO_LOCAL_SEED)
    // MUST drop injected hq_public_key_pem AND unconditionally restore local server_serial!
    let snap2 = dir.join("clone_serial_and_pub.sqlite");
    export_sqlite_snapshot(&srv.db, &snap2);
    {
        let tc = Connection::open(&snap2).unwrap();
        tc.execute(
            "UPDATE server_config SET server_serial = 'YQSRV-CLONED-99', hq_public_key_pem = ?1 WHERE id = 1",
            params![&attacker_pub],
        )
        .unwrap();
    }
    let clone_enc = encrypt_buffer(&std::fs::read(&snap2).unwrap(), &master_key).unwrap();
    let r2 = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&clone_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(r2.status(), 200);
    assert_eq!(
        srv.db.get_config().server_serial,
        serial,
        "P1-1: server_serial must ALWAYS be restored to local_serial even when key_changed == false"
    );
    assert!(
        srv.db.get_hq_public_key_pem().is_none(),
        "P0-1: restored_sec.hq_public_key_pem must NEVER be adopted when pre_sec had None"
    );

    // 3. P0-1: Wrong region in backup license rejected with 403 E408
    let snap_region = dir.join("wrong_region.sqlite");
    export_sqlite_snapshot(&srv.db, &snap_region);
    {
        let tc = Connection::open(&snap_region).unwrap();
        let us_lic = sign_license(
            &vendor_sk,
            json!({
                "license_id": "LIC-US-01",
                "server_serial": serial,
                "school_name": "海外校",
                "venue_name": "Lab",
                "student_seats": 30,
                "teacher_accounts": 3,
                "license_type": "perpetual",
                "country_code": "US",
                "packs": [{ "pack_id": "PACK-BASE-1.0" }]
            }),
        );
        tc.execute("UPDATE licenses SET is_current = 0", []).unwrap();
        tc.execute(
            "INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES ('LIC-US-01', ?1, '2026-12-24T00:00:00.000Z', 1)",
            params![us_lic.to_string()],
        )
        .unwrap();
    }
    let region_enc = encrypt_buffer(&std::fs::read(&snap_region).unwrap(), &master_key).unwrap();
    let r_region = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&region_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_region.status(), 403);
    assert_eq!(r_region.json::<Value>().await.unwrap()["code"], "E408");

    // 4. P0-1: Valid vendor-signed license bound to ANOTHER serial:
    //    - same key (key_changed == false) -> REJECTED with 403 E408
    //    - different key (key_changed == true, legitimate cross-machine migration) -> SUCCEEDS and sets licenses.is_current = 0!
    let dir_other = make_temp_dir("p0-1-other");
    let other_db = ArenaDb::open(ArenaDbOptions {
        data_dir: dir_other.clone(),
        backup_dir: None,
        fresh_install: false,
        production_mode: false,
        vendor_public_key_pem: Some(vendor_pub.clone()),
        server_serial: Some("YQSRV-OTHER-8888".to_string()),
        default_hq_api_url: None,
    })
    .unwrap();
    let foreign_lic = sign_license(
        &vendor_sk,
        json!({
            "license_id": "LIC-OTHER-8888",
            "server_serial": "YQSRV-OTHER-8888",
            "school_name": "旧机学校",
            "venue_name": "旧机教室",
            "student_seats": 40,
            "teacher_accounts": 5,
            "license_type": "perpetual",
            "country_code": "CN",
            "packs": [{ "pack_id": "PACK-BASE-1.0" }]
        }),
    );
    other_db.apply_verified_license(&foreign_lic, None).unwrap();
    let other_key = other_db.get_config().master_key_hex;
    let other_snap = dir_other.join("other.sqlite");
    export_sqlite_snapshot(&other_db, &other_snap);
    let other_plain = std::fs::read(&other_snap).unwrap();

    // Same-key restore of foreign-serial license -> 403 E408
    let same_key_foreign = encrypt_buffer(&other_plain, &master_key).unwrap();
    let r_same = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&same_key_foreign) }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_same.status(), 403);
    assert_eq!(r_same.json::<Value>().await.unwrap()["code"], "E408");

    // Cross-machine migration (key_changed == true) -> 200 OK, local_serial preserved, foreign license deactivated!
    let diff_key_foreign = encrypt_buffer(&other_plain, &other_key).unwrap();
    let r_mig = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({
            "base64": B64.encode(&diff_key_foreign),
            "master_key_hex": &other_key
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_mig.status(), 200);
    assert_eq!(srv.db.get_config().server_serial, serial);
    assert!(
        srv.db.get_current_license().is_none(),
        "cross-machine migration must deactivate foreign-hardware license (is_current = 0)"
    );
    assert_eq!(srv.db.evaluate_current_license().sku, "UNLICENSED");

    // 5. P0-1: Direct SQLite tamper of licenses row -> get_current_license() MUST return None (even in demo mode for non-DEMO_LOCAL_SEED)
    let valid_local_lic = sign_license(
        &vendor_sk,
        json!({
            "license_id": "LIC-LOCAL-01",
            "server_serial": serial,
            "school_name": "测试校",
            "venue_name": "机房1",
            "student_seats": 30,
            "teacher_accounts": 3,
            "license_type": "perpetual",
            "country_code": "CN",
            "packs": [{ "pack_id": "PACK-BASE-1.0" }]
        }),
    );
    srv.db.apply_verified_license(&valid_local_lic, None).unwrap();
    assert!(srv.db.get_current_license().is_some());

    // Tamper student_seats from 30 to 200 directly in SQLite
    srv.db.with_conn(|c| {
        let tampered = valid_local_lic.to_string().replace("30", "200");
        c.execute(
            "UPDATE licenses SET signed_json = ?1 WHERE is_current = 1",
            params![tampered],
        )
        .unwrap();
    });
    assert!(
        srv.db.get_current_license().is_none(),
        "tampered license row in SQLite must fail signature re-verification"
    );
    assert!(!srv.db.evaluate_current_license().can_start_session);

    // 6. P0-1: Production mode rejects DEMO_LOCAL_SEED both in get_current_license AND backup restore
    let dir_prod = make_temp_dir("p0-1-prod");
    let prod_db = ArenaDb::open(ArenaDbOptions {
        data_dir: dir_prod.clone(),
        backup_dir: None,
        fresh_install: true,
        production_mode: true,
        vendor_public_key_pem: None,
        server_serial: None,
        default_hq_api_url: None,
    })
    .unwrap();
    let prod_serial = prod_db.get_config().server_serial;
    let prod_key = prod_db.get_config().master_key_hex;
    let demo_seed_lic = json!({
        "format": "yq-license-v2",
        "payload": {
            "license_id": "DEMO-SEED-SPOOF",
            "server_serial": &prod_serial,
            "school_name": "冒充学校",
            "venue_name": "教室",
            "student_seats": 100,
            "teacher_accounts": 10,
            "license_type": "perpetual",
            "packs": [{ "pack_id": "PACK-BASE-1.0" }]
        },
        "signature": "DEMO_LOCAL_SEED"
    });
    // Inject into backup blob and try to restore in production_mode
    let prod_snap = dir_prod.join("prod_demo_seed.sqlite");
    export_sqlite_snapshot(&prod_db, &prod_snap);
    {
        let tc = Connection::open(&prod_snap).unwrap();
        tc.execute(
            "INSERT INTO licenses (license_id, signed_json, imported_at, is_current) VALUES ('DEMO-SEED-SPOOF', ?1, '2026-12-24T00:00:00.000Z', 1)",
            params![demo_seed_lic.to_string()],
        )
        .unwrap();
    }
    let prod_enc = encrypt_buffer(&std::fs::read(&prod_snap).unwrap(), &prod_key).unwrap();
    let prod_restore_res = prod_db.restore_from_encrypted_backup(&prod_enc, None);
    assert!(
        matches!(prod_restore_res, Err(BackupRestoreError::SecurityViolation(ref m)) if m.contains("E408")),
        "production restore must reject DEMO_LOCAL_SEED with E408, got {prod_restore_res:?}"
    );
    // Also inject directly into prod SQLite -> get_current_license MUST return None
    prod_db.apply_verified_license(&demo_seed_lic, None).unwrap();
    assert!(
        prod_db.get_current_license().is_none(),
        "production get_current_license must reject DEMO_LOCAL_SEED"
    );

    drop(prod_db);
    drop(other_db);
    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&dir_other);
    let _ = std::fs::remove_dir_all(&dir_prod);
}

#[tokio::test]
async fn p0_2_p1_2_p2_7_metered_point_forgery_provenance_toctou_and_fail_closed_ledger() {
    let (vendor_sk, vendor_pub) = gen_keypair(22);
    let (attacker_sk, _) = gen_keypair(88);
    let serial = "YQSRV-W6-P02M";
    let dir = make_temp_dir("p0-2");
    let srv = spawn_test_server(
        dir.clone(),
        false,
        false,
        Some(vendor_pub.clone()),
        Some(serial.to_string()),
    )
    .await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let admin_tok = login_staff(&client, &base, "admin", "admin123", "admin").await;
    let master_key = srv.db.get_config().master_key_hex;

    // 1. Legitimate signed voucher import persists signed_json and passes verification + backup/restore
    let legit_v = sign_voucher(&vendor_sk, "VCH-W6-LEGIT-1", serial, 10);
    let (bal, _, _) = srv.db.import_verified_voucher(&legit_v, "admin").unwrap();
    assert_eq!(bal, 10);
    let stored_sj: Option<String> = srv.db.with_conn(|c| {
        c.query_row(
            "SELECT signed_json FROM meter_vouchers WHERE voucher_id = 'VCH-W6-LEGIT-1'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert!(stored_sj.is_some_and(|s| s.contains("yq-voucher-v1")));
    assert!(srv.db.check_and_touch_monotonic_clock(Utc::now()).is_ok());

    // 2. P0-2 Attack A: Export master_key_hex + .yqbak, append validly HMAC-chained #2 (+100000 recharge) WITHOUT signed voucher -> REJECTED 403 E408!
    let snap_a = dir.join("forged_recharge.sqlite");
    export_sqlite_snapshot(&srv.db, &snap_a);
    {
        let tc = Connection::open(&snap_a).unwrap();
        let prev_hash: String = tc
            .query_row(
                "SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let ts = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let entry = json!({
            "entry_type": "recharge",
            "delta_points": 100000,
            "balance_after": 100010,
            "billing_mode": null,
            "class_id": null,
            "session_id": null,
            "seat_no": null,
            "student_key": null,
            "voucher_id": "VCH-FAKE-999",
            "detail": "伪造点卡",
            "created_at": &ts,
        });
        let entry_hash = compute_meter_ledger_hash(&prev_hash, &entry, &master_key);
        tc.execute(
            "INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, imported_at, actor, signed_json) VALUES (?1, 'VCH-FAKE-999', 100000, '伪造', ?2, 'admin', NULL)",
            params![hash_voucher_id("VCH-FAKE-999"), &ts],
        )
        .unwrap();
        tc.execute(
            "INSERT INTO meter_ledger (entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at) VALUES ('recharge', 100000, 100010, NULL, NULL, NULL, NULL, NULL, 'VCH-FAKE-999', '伪造点卡', ?1, ?2, ?3)",
            params![&prev_hash, &entry_hash, &ts],
        )
        .unwrap();
    }
    let forged_a_enc = encrypt_buffer(&std::fs::read(&snap_a).unwrap(), &master_key).unwrap();
    let ra = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&forged_a_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(ra.status(), 403);
    assert_eq!(ra.json::<Value>().await.unwrap()["code"], "E408");

    // 3. P0-2 Attack B: Attacker-signed voucher in backup -> REJECTED 403 E408!
    let snap_b = dir.join("attacker_signed_voucher.sqlite");
    export_sqlite_snapshot(&srv.db, &snap_b);
    {
        let tc = Connection::open(&snap_b).unwrap();
        let prev_hash: String = tc
            .query_row(
                "SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let fake_v = sign_voucher(&attacker_sk, "VCH-ATK-1", serial, 5000);
        let ts = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let entry = json!({
            "entry_type": "recharge",
            "delta_points": 5000,
            "balance_after": 5010,
            "billing_mode": null,
            "class_id": null,
            "session_id": null,
            "seat_no": null,
            "student_key": null,
            "voucher_id": "VCH-ATK-1",
            "detail": "攻击者签名点卡",
            "created_at": &ts,
        });
        let entry_hash = compute_meter_ledger_hash(&prev_hash, &entry, &master_key);
        tc.execute(
            "INSERT INTO meter_vouchers (voucher_hash, voucher_id, points, tier_label, imported_at, actor, signed_json) VALUES (?1, 'VCH-ATK-1', 5000, '伪造', ?2, 'admin', ?3)",
            params![hash_voucher_id("VCH-ATK-1"), &ts, fake_v.to_string()],
        )
        .unwrap();
        tc.execute(
            "INSERT INTO meter_ledger (entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at) VALUES ('recharge', 5000, 5010, NULL, NULL, NULL, NULL, NULL, 'VCH-ATK-1', '攻击者签名点卡', ?1, ?2, ?3)",
            params![&prev_hash, &entry_hash, &ts],
        )
        .unwrap();
    }
    let forged_b_enc = encrypt_buffer(&std::fs::read(&snap_b).unwrap(), &master_key).unwrap();
    let rb = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&forged_b_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(rb.status(), 403);
    assert_eq!(rb.json::<Value>().await.unwrap()["code"], "E408");

    // 4. P0-2 Attack C: Forged study_tour_grace_refund without prior deduct -> REJECTED 403 E408!
    let snap_c = dir.join("forged_refund.sqlite");
    export_sqlite_snapshot(&srv.db, &snap_c);
    {
        let tc = Connection::open(&snap_c).unwrap();
        let prev_hash: String = tc
            .query_row(
                "SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let ts = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let entry = json!({
            "entry_type": "study_tour_grace_refund",
            "delta_points": 1,
            "balance_after": 11,
            "billing_mode": "study_tour",
            "class_id": "cls_3_2",
            "session_id": "ses_fake_refund",
            "seat_no": 1,
            "student_key": null,
            "voucher_id": null,
            "detail": "无扣点伪造退点",
            "created_at": &ts,
        });
        let entry_hash = compute_meter_ledger_hash(&prev_hash, &entry, &master_key);
        tc.execute(
            "INSERT INTO meter_ledger (entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at) VALUES ('study_tour_grace_refund', 1, 11, 'study_tour', 'cls_3_2', 'ses_fake_refund', 1, NULL, NULL, '无扣点伪造退点', ?1, ?2, ?3)",
            params![&prev_hash, &entry_hash, &ts],
        )
        .unwrap();
    }
    let forged_c_enc = encrypt_buffer(&std::fs::read(&snap_c).unwrap(), &master_key).unwrap();
    let rc = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&forged_c_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(rc.status(), 403);
    assert_eq!(rc.json::<Value>().await.unwrap()["code"], "E408");

    // 5. P0-2 Attack D: Unknown positive entry_type -> REJECTED 403 E408!
    let snap_d = dir.join("unknown_pos.sqlite");
    export_sqlite_snapshot(&srv.db, &snap_d);
    {
        let tc = Connection::open(&snap_d).unwrap();
        let prev_hash: String = tc
            .query_row(
                "SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let ts = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let entry = json!({
            "entry_type": "admin_bonus",
            "delta_points": 50,
            "balance_after": 60,
            "billing_mode": null,
            "class_id": null,
            "session_id": null,
            "seat_no": null,
            "student_key": null,
            "voucher_id": null,
            "detail": "未知正向类型",
            "created_at": &ts,
        });
        let entry_hash = compute_meter_ledger_hash(&prev_hash, &entry, &master_key);
        tc.execute(
            "INSERT INTO meter_ledger (entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at) VALUES ('admin_bonus', 50, 60, NULL, NULL, NULL, NULL, NULL, NULL, '未知正向类型', ?1, ?2, ?3)",
            params![&prev_hash, &entry_hash, &ts],
        )
        .unwrap();
    }
    let forged_d_enc = encrypt_buffer(&std::fs::read(&snap_d).unwrap(), &master_key).unwrap();
    let rd = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&forged_d_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(rd.status(), 403);
    assert_eq!(rd.json::<Value>().await.unwrap()["code"], "E408");

    // 5b. P0-2 Attack E: Duplicate recharge crediting the same valid voucher_id twice -> REJECTED 403 E408!
    let snap_e = dir.join("dup_voucher_recharge.sqlite");
    export_sqlite_snapshot(&srv.db, &snap_e);
    {
        let tc = Connection::open(&snap_e).unwrap();
        let prev_hash: String = tc
            .query_row(
                "SELECT entry_hash FROM meter_ledger ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let ts = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let entry = json!({
            "entry_type": "recharge",
            "delta_points": 10,
            "balance_after": 20,
            "billing_mode": null,
            "class_id": null,
            "session_id": null,
            "seat_no": null,
            "student_key": null,
            "voucher_id": "VCH-W6-LEGIT-1",
            "detail": "重复入账同一合法点卡",
            "created_at": &ts,
        });
        let entry_hash = compute_meter_ledger_hash(&prev_hash, &entry, &master_key);
        tc.execute(
            "INSERT INTO meter_ledger (entry_type, delta_points, balance_after, billing_mode, class_id, session_id, seat_no, student_key, voucher_id, detail, prev_hash, entry_hash, created_at) VALUES ('recharge', 10, 20, NULL, NULL, NULL, NULL, NULL, 'VCH-W6-LEGIT-1', '重复入账同一合法点卡', ?1, ?2, ?3)",
            params![&prev_hash, &entry_hash, &ts],
        )
        .unwrap();
    }
    let forged_e_enc = encrypt_buffer(&std::fs::read(&snap_e).unwrap(), &master_key).unwrap();
    let re = client
        .post(format!("{base}/api/v1/admin/backups/restore"))
        .bearer_auth(&admin_tok)
        .json(&json!({ "base64": B64.encode(&forged_e_enc) }))
        .send()
        .await
        .unwrap();
    assert_eq!(re.status(), 403);
    assert_eq!(re.json::<Value>().await.unwrap()["code"], "E408");

    // 6. P1-2: create_encrypted_backup respects restore_lock
    {
        let _hold = srv.db.restore_lock.lock().unwrap();
        assert!(
            srv.db.create_encrypted_backup("manual").is_err(),
            "create_encrypted_backup must fail fast while restore_lock is held"
        );
    }

    // 7. P2-7: Corrupted SQLite column type in meter_ledger fails closed with E408 and locks meter_security_locked = 1!
    srv.db.with_conn(|c| {
        c.execute(
            "UPDATE meter_ledger SET delta_points = 'CORRUPT_NON_INT' WHERE id = 1",
            [],
        )
        .unwrap();
    });
    let fail_closed = srv.db.check_and_touch_monotonic_clock(Utc::now());
    assert!(
        matches!(fail_closed, Err(("E408", _))),
        "P2-7: corrupted ledger row must fail closed with E408, got {fail_closed:?}"
    );
    assert!(
        srv.db.get_config().meter_security_locked,
        "P2-7: fail-closed ledger error must persist meter_security_locked = 1"
    );

    // 8. P1-2: meter_security_locked == true fails fast upfront on restore_from_encrypted_backup even with bogus blob
    let fast_fail = srv.db.restore_from_encrypted_backup(b"not-a-valid-blob", None);
    assert!(
        matches!(fast_fail, Err(BackupRestoreError::SecurityViolation(ref m)) if m.contains("E408")),
        "P1-2: meter_security_locked must fail fast upfront with SecurityViolation(E408), got {fast_fail:?}"
    );

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p1_4_and_p2_8_cloud_control_serialization_monotonic_lock_and_cross_message_check() {
    let (sk, pub_pem) = gen_keypair(33);
    let serial = "YQSRV-W6-CLOUD";

    // P2-8: Signed teacher roster payload (lacking boolean `locked`) MUST be rejected by verify_signed_cloud_policy!
    let roster_payload = json!({
        "org_id": "org_1",
        "server_serial": serial,
        "synced_at": "2099-12-31T23:59:59.000Z",
        "teachers": []
    });
    let roster_sig = B64.encode(sk.sign(canonical_json(&roster_payload).as_bytes()).to_bytes());
    let cross_err = verify_signed_cloud_policy(
        &roster_payload,
        &roster_sig,
        serial,
        std::slice::from_ref(&pub_pem),
        None,
    );
    assert_eq!(cross_err, Err("missing_policy_locked_bool"));

    // P1-4 & P3: Mock HQ serving:
    //   call 1 -> signed lockdown @ T2 (with 120ms delay)
    //   call 2 -> older signed unlock @ T1 < T2 (cannot overwrite T2 lockdown!)
    //   call 3 -> HTTP 429 rate-limited response omitting `registered` (must NOT wipe registered=true!)
    #[derive(Clone)]
    struct MockSeqHq {
        call_no: Arc<AtomicUsize>,
        in_flight: Arc<AtomicUsize>,
        max_in_flight: Arc<AtomicUsize>,
        t1_unlock: Value,
        t1_sig: String,
        t2_lock: Value,
        t2_sig: String,
    }
    async fn seq_hb(
        AxumState(st): AxumState<MockSeqHq>,
    ) -> (AxumStatusCode, AxumJson<Value>) {
        let cur = st.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        st.max_in_flight.fetch_max(cur, Ordering::SeqCst);
        let n = st.call_no.fetch_add(1, Ordering::SeqCst) + 1;
        let out = match n {
            1 => {
                tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                (
                    AxumStatusCode::OK,
                    AxumJson(json!({
                        "ok": true,
                        "registered": true,
                        "synced_at": st.t2_lock["synced_at"],
                        "cloud_policy": st.t2_lock,
                        "cloud_policy_sig": st.t2_sig,
                        "pending_commands": []
                    })),
                )
            }
            2 => {
                tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                (
                    AxumStatusCode::OK,
                    AxumJson(json!({
                        "ok": true,
                        "registered": true,
                        "synced_at": st.t1_unlock["synced_at"],
                        "cloud_policy": st.t1_unlock,
                        "cloud_policy_sig": st.t1_sig,
                        "pending_commands": []
                    })),
                )
            }
            _ => (
                AxumStatusCode::TOO_MANY_REQUESTS,
                AxumJson(json!({
                    "ok": false,
                    "message": "rate limited"
                })),
            ),
        };
        st.in_flight.fetch_sub(1, Ordering::SeqCst);
        out
    }

    let t1_ts = (Utc::now() + ChronoDuration::seconds(10))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let t2_ts = (Utc::now() + ChronoDuration::seconds(60))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let t1_unlock = json!({
        "server_serial": serial,
        "locked": false,
        "lock_reason": null,
        "announcement": null,
        "synced_at": t1_ts
    });
    let t2_lock = json!({
        "server_serial": serial,
        "locked": true,
        "lock_reason": "T2云锁",
        "announcement": null,
        "synced_at": t2_ts
    });
    let t1_sig = B64.encode(sk.sign(canonical_json(&t1_unlock).as_bytes()).to_bytes());
    let t2_sig = B64.encode(sk.sign(canonical_json(&t2_lock).as_bytes()).to_bytes());

    let max_in_flight = Arc::new(AtomicUsize::new(0));
    let mock_st = MockSeqHq {
        call_no: Arc::new(AtomicUsize::new(0)),
        in_flight: Arc::new(AtomicUsize::new(0)),
        max_in_flight: max_in_flight.clone(),
        t1_unlock: t1_unlock.clone(),
        t1_sig: t1_sig.clone(),
        t2_lock,
        t2_sig,
    };
    let router = AxumRouter::new()
        .route("/api/v1/online/heartbeat", axum_post(seq_hb))
        .with_state(mock_st);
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

    let dir = make_temp_dir("p1-4-cloud");
    let db = Arc::new(
        ArenaDb::open(ArenaDbOptions {
            data_dir: dir.clone(),
            backup_dir: None,
            fresh_install: false,
            production_mode: false,
            vendor_public_key_pem: Some(pub_pem.clone()),
            server_serial: Some(serial.to_string()),
            default_hq_api_url: None,
        })
        .unwrap(),
    );
    let hq_url = format!("http://{mock_addr}/api/v1");
    db.update_cloud_config(Some(Some(&hq_url)), Some(true), None, false, Some(Some(&pub_pem)));

    let app_state = yq_server::state::AppState::new(db.clone());
    // Fire two concurrent sync_with_hq calls: sync_lock MUST strictly serialize them (max_in_flight == 1)!
    let cc1 = app_state.cloud_control.clone();
    let cc2 = app_state.cloud_control.clone();
    let (r1, r2) = tokio::join!(
        async move { cc1.sync_with_hq(true, None, None).await },
        async move {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            cc2.sync_with_hq(true, None, None).await
        }
    );
    assert_eq!(r1["hq_connected"], true);
    assert_eq!(r2["hq_connected"], true);
    assert_eq!(
        max_in_flight.load(Ordering::SeqCst),
        1,
        "P1-4: sync_lock must serialize concurrent HQ sync calls"
    );
    assert_eq!(
        db.get_persisted_cloud_policy().last_signed_policy_at.as_deref(),
        Some(t2_ts.as_str()),
        "P1-4: older T1 policy must NEVER regress monotonic last_signed_policy_at below T2"
    );
    assert_eq!(
        verify_signed_cloud_policy(
            &t1_unlock,
            &t1_sig,
            serial,
            std::slice::from_ref(&pub_pem),
            Some(t2_ts.as_str()),
        ),
        Err("non_monotonic_policy_synced_at")
    );
    assert!(app_state.cloud_control.get_state().registered);

    // Call 3: HTTP 429 response omitting `registered` must preserve `registered == true`!
    let r3 = app_state.cloud_control.sync_with_hq(true, None, None).await;
    assert_eq!(
        r3["registered"], true,
        "P3: HTTP 429 omitting `registered` must NOT reset registered to false"
    );
    assert!(app_state.cloud_control.get_state().registered);

    let _ = tx.send(());
    drop(app_state);
    drop(db);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn p1_5_multi_header_xff_and_x_forwarded_host_and_p3_cors_and_machine_seed() {
    // 1. Multi-header X-Forwarded-For: attacker sends first header, trusted proxy appends second header
    let mut h_xff = AxumHeaderMap::new();
    h_xff.append("x-forwarded-for", HeaderValue::from_static("192.168.10.5"));
    h_xff.append(
        "x-forwarded-for",
        HeaderValue::from_static("203.0.113.42, 10.0.0.5"),
    );
    let proxy_peer: SocketAddr = "127.0.0.1:40000".parse().unwrap();
    assert_eq!(
        extract_client_ip_with_config(
            &h_xff,
            Some(proxy_peer),
            true,
            Some("127.0.0.1,::1,10.0.0.0/8")
        ),
        "203.0.113.42",
        "multi-header XFF must read across ALL header lines from right to left"
    );

    // 2. Multi-header X-Forwarded-Host: attacker sends first header, proxy appends real host in second header
    let mut h_xfh = AxumHeaderMap::new();
    h_xfh.insert("host", HeaderValue::from_static("127.0.0.1:8780"));
    h_xfh.append("x-forwarded-host", HeaderValue::from_static("evil.example.com"));
    h_xfh.append(
        "x-forwarded-host",
        HeaderValue::from_static("spoof.local, edu.arena.yuanqee.cn"),
    );
    assert!(
        is_same_origin_ws_with_config(
            &HeaderValue::from_static("https://edu.arena.yuanqee.cn"),
            &h_xfh,
            Some(proxy_peer),
            true,
            Some("127.0.0.1,::1"),
        ),
        "rightmost X-Forwarded-Host across multiple headers must match"
    );
    assert!(
        !is_same_origin_ws_with_config(
            &HeaderValue::from_static("https://evil.example.com"),
            &h_xfh,
            Some(proxy_peer),
            true,
            Some("127.0.0.1,::1"),
        ),
        "attacker leftmost X-Forwarded-Host header must NOT pass same-origin check"
    );

    // 3. P1-4: Container machine_id prefers existing .machine_seed deterministically,
    // while bare-metal machines bind to OS hardware identity first (ignoring user-writable .machine_seed)
    let seed_dir = make_temp_dir("p3-machine-seed");
    std::fs::write(
        seed_dir.join(".machine_seed"),
        "0123456789abcdef0123456789abcdef",
    )
    .unwrap();
    let c1 = get_machine_server_serial_with_container(&seed_dir, true, true);
    let c2 = get_machine_server_serial_with_container(&seed_dir, true, true);
    assert_eq!(c1, c2, "container mode must use .machine_seed deterministically");
    let bare1 = get_machine_server_serial_with_container(&seed_dir, true, false);
    std::fs::write(
        seed_dir.join(".machine_seed"),
        "fedcba9876543210fedcba9876543210",
    )
    .unwrap();
    let bare2 = get_machine_server_serial_with_container(&seed_dir, true, false);
    assert_eq!(
        bare1, bare2,
        "bare-metal serial must stay pinned to OS hardware identity regardless of .machine_seed tampering"
    );
    let _ = std::fs::remove_dir_all(&seed_dir);
}

#[tokio::test]
async fn p1_7_e104_reachability_and_metered_resource_e408_and_p2_5_ended_grace_refund() {
    let (sk, pub_pem) = gen_keypair(44);
    let serial = "YQSRV-W6-P17";
    let dir = make_temp_dir("p1-7");
    let srv = spawn_test_server(
        dir.clone(),
        false,
        false,
        Some(pub_pem.clone()),
        Some(serial.to_string()),
    )
    .await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;

    // Install a 2-seat metered license (EDU-Y1) so seat 3 overflow triggers E104 when 2 seats are full!
    let lic_2 = sign_license(
        &sk,
        json!({
            "license_id": "LIC-2SEAT-Y1",
            "server_serial": serial,
            "school_name": "计次测试校",
            "venue_name": "研学厅",
            "student_seats": 2,
            "teacher_accounts": 2,
            "license_type": "metered",
            "meter_enabled": true,
            "country_code": "CN",
            "packs": [{ "pack_id": "PACK-BASE-1.0" }]
        }),
    );
    srv.db.apply_verified_license(&lic_2, None).unwrap();

    // Recharge 10 points with a signed voucher
    let v = sign_voucher(&sk, "VCH-W6-P17-1", serial, 10);
    srv.db.import_verified_voucher(&v, "admin").unwrap();

    // Start study_tour session
    let start: Value = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({
            "class_id": "cls_3_2",
            "plan_id": "plan_xq_lesson2",
            "billing_mode": "study_tour"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let session_id = start["session_id"].as_str().unwrap().to_string();
    let class_code = start["class_code"].as_str().unwrap().to_string();

    // Seat 3 before reaching 2-seat capacity -> 400 E105 (seat_no > seat_capacity)
    let r_over_cap = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 3, "class_code": &class_code }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_over_cap.status(), 400);
    assert_eq!(r_over_cap.json::<Value>().await.unwrap()["code"], "E105");

    // Join seat 1 and seat 2 -> fills the 2-seat license (balance: 10 -> 8)
    let j1: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 1, "class_code": &class_code }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let claim1 = j1["claim_token"].as_str().unwrap().to_string();
    let j2: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 2, "class_code": &class_code }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let claim2 = j2["claim_token"].as_str().unwrap().to_string();
    assert_eq!(srv.db.get_meter_state()["balance"], 8);

    // P1-7: Now all 2 licensed seats are occupied -> seat 3 MUST return 403 E104 (NOT 400 E105)!
    let r_e104 = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 3, "class_code": &class_code }))
        .send()
        .await
        .unwrap();
    assert_eq!(r_e104.status(), 403, "3rd seat when 2-seat license is full must return 403 E104");
    assert_eq!(r_e104.json::<Value>().await.unwrap()["code"], "E104");

    // P2-5: Leaving while session is ACTIVE within 10 min refunds +1 point (8 -> 9)
    let leave1: Value = client
        .post(format!("{base}/api/v1/student/leave"))
        .json(&json!({ "session_id": &session_id, "seat_no": 1, "claim_token": &claim1 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(leave1["grace_refunded"], true);
    assert_eq!(srv.db.get_meter_state()["balance"], 9);

    // End session -> leaving seat 2 within 10 min MUST NOT refund! (P2-5)
    let end_r = client
        .post(format!("{base}/api/v1/sessions/{session_id}/control"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "action": "end" }))
        .send()
        .await
        .unwrap();
    assert_eq!(end_r.status(), 200);

    let leave2: Value = client
        .post(format!("{base}/api/v1/student/leave"))
        .json(&json!({ "session_id": &session_id, "seat_no": 2, "claim_token": &claim2 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        leave2["grace_refunded"], false,
        "P2-5: ended study_tour session must NOT refund grace points"
    );
    assert!(
        !srv.db.refund_study_tour_grace_seat(&session_id, "cls_3_2", 2),
        "P2-5: direct refund_study_tour_grace_seat must reject ended session"
    );
    assert_eq!(srv.db.get_meter_state()["balance"], 9);

    // P1-7: Lock meter_security_locked = 1 -> GET /api/v1/resources/units/BASE-XQ-01 MUST return 403 E408!
    srv.db.with_conn(|c| {
        c.execute(
            "UPDATE server_config SET meter_security_locked = 1, meter_security_reason = '计次防篡改锁' WHERE id = 1",
            [],
        )
        .unwrap();
    });
    let res_e408 = client
        .get(format!("{base}/api/v1/resources/units/BASE-XQ-01"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap();
    assert_eq!(
        res_e408.status(),
        403,
        "P1-7: metered node with E408 lock must block /resources/units/:unitId"
    );
    assert_eq!(res_e408.json::<Value>().await.unwrap()["code"], "E408");

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn p1_13_p2_6_p2_10_p3_ws_state_sync_prejoin_help_stale_close_headers_and_change_pw_lockout() {
    let dir = make_temp_dir("p1-13-p2-6");
    let srv = spawn_test_server(dir.clone(), false, false, None, None).await;
    let base = format!("http://{}", srv.local_addr);
    let client = Client::new();
    let teacher_tok = login_staff(&client, &base, "teacher", "teacher123", "teacher").await;

    // P2-10: Defensive response headers + cached x-app-version present on responses
    let disc = client.get(format!("{base}/api/v1/discovery")).send().await.unwrap();
    assert_eq!(disc.status(), 200);
    assert_eq!(disc.headers().get("x-content-type-options").unwrap(), "nosniff");
    assert_eq!(disc.headers().get("referrer-policy").unwrap(), "no-referrer");
    assert_eq!(disc.headers().get("x-frame-options").unwrap(), "SAMEORIGIN");
    assert!(disc.headers().get("x-app-version").is_some());

    // Start session 1
    let start1: Value = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": "cls_3_2", "plan_id": "plan_xq_lesson2" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let sid1 = start1["session_id"].as_str().unwrap().to_string();
    let code1 = start1["class_code"].as_str().unwrap().to_string();

    // P1-13 (Help): Pre-join student on UNCLAIMED seat 6 with matching class_code CAN send conflict_alert: true
    let pre_help_ok = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({
            "session_id": &sid1,
            "seat_no": 6,
            "active": true,
            "conflict_alert": true,
            "class_code": &code1
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(pre_help_ok.status(), 200);

    // Second immediate pre-join conflict_alert on same (ip, sid1, seat 6) -> 429 E106
    let pre_help_rl = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({
            "session_id": &sid1,
            "seat_no": 6,
            "active": true,
            "conflict_alert": true,
            "class_code": &code1
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(pre_help_rl.status(), 429);
    assert_eq!(pre_help_rl.json::<Value>().await.unwrap()["code"], "E106");

    // Wrong class_code on unclaimed seat -> 403 E102
    let pre_help_bad = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({
            "session_id": &sid1,
            "seat_no": 8,
            "active": true,
            "conflict_alert": true,
            "class_code": "0000"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(pre_help_bad.status(), 403);
    assert_eq!(pre_help_bad.json::<Value>().await.unwrap()["code"], "E102");

    // Start session 2 -> rate-limit key includes session_id, so seat 6 in sid2 is NOT blocked by sid1's cooldown!
    let start2: Value = client
        .post(format!("{base}/api/v1/sessions/start"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "class_id": "cls_3_2", "plan_id": "plan_xq_lesson2" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let sid2 = start2["session_id"].as_str().unwrap().to_string();
    let code2 = start2["class_code"].as_str().unwrap().to_string();

    let pre_help_sid2 = client
        .post(format!("{base}/api/v1/student/help"))
        .json(&json!({
            "session_id": &sid2,
            "seat_no": 6,
            "active": true,
            "conflict_alert": true,
            "class_code": &code2
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(
        pre_help_sid2.status(),
        200,
        "conflict_alert rate limit key must include session_id"
    );

    // P1-13 (WS session_state_sync): Teacher engages all controls while student 2 is disconnected
    let join2: Value = client
        .post(format!("{base}/api/v1/student/join"))
        .json(&json!({ "seat_no": 2, "class_code": &code2 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let claim2 = join2["claim_token"].as_str().unwrap().to_string();

    for payload in [
        json!({ "action": "pause" }),
        json!({ "action": "focus_lock" }),
        json!({ "action": "lock_seat", "seat_no": 2 }),
        json!({ "action": "black_screen_all", "message": "请抬头听讲" }),
        json!({ "action": "lock_input_all" }),
    ] {
        let r = client
            .post(format!("{base}/api/v1/sessions/{sid2}/control"))
            .bearer_auth(&teacher_tok)
            .json(&payload)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 200);
    }

    // Reconnect A: Authenticated student WS via query params immediately receives session_state_sync!
    let mut ws_reconnect = TestWsClient::connect(
        srv.local_addr,
        &format!("/ws?role=student&session_id={sid2}&seat_no=2&claim_token={claim2}"),
    )
    .await
    .unwrap();
    let sync_a = ws_reconnect.read_until_event("session_state_sync").await;
    assert_eq!(sync_a["payload"]["session_id"], sid2);
    assert_eq!(sync_a["payload"]["status"], "active");
    assert_eq!(sync_a["payload"]["active_unit_index"], 0);
    assert_eq!(sync_a["payload"]["paused"], true);
    assert_eq!(sync_a["payload"]["focus_locked"], true);
    assert_eq!(sync_a["payload"]["seat_locked"], true);
    assert_eq!(sync_a["payload"]["black_screen"], true);
    assert_eq!(sync_a["payload"]["black_screen_message"], "请抬头听讲");
    assert_eq!(sync_a["payload"]["input_locked"], true);

    // Reconnect B: Waiting WS sends `register` frame -> ALSO immediately receives session_state_sync!
    let mut ws_register = TestWsClient::connect(srv.local_addr, "/ws?role=student")
        .await
        .unwrap();
    ws_register
        .send_text(
            &json!({
                "type": "register",
                "session_id": &sid2,
                "seat_no": 2,
                "claim_token": &claim2
            })
            .to_string(),
        )
        .await;
    let sync_b = ws_register.read_until_event("session_state_sync").await;
    assert_eq!(sync_b["payload"]["focus_locked"], true);
    assert_eq!(sync_b["payload"]["black_screen_message"], "请抬头听讲");
    assert_eq!(sync_b["payload"]["input_locked"], true);

    // P2-6: Stale socket close MUST NOT clear running state while newer live WS owns (sid2, seat 2)!
    ws_register
        .send_text(&json!({ "type": "running_state", "running": true }).to_string())
        .await;
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    // Drop the older ws_reconnect while ws_register remains connected
    drop(ws_reconnect);
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;

    let active_snap: Value = client
        .get(format!("{base}/api/v1/sessions/active"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let seat2_status = active_snap["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["seat_no"] == 2)
        .unwrap()["status"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        seat2_status, "running",
        "P2-6: stale WS close must not clear running state when a newer WS still owns seat 2"
    );

    // Drop the final live WS -> running state clears cleanly
    drop(ws_register);
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    let active_snap2: Value = client
        .get(format!("{base}/api/v1/sessions/active"))
        .bearer_auth(&teacher_tok)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let seat2_status2 = active_snap2["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["seat_no"] == 2)
        .unwrap()["status"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(seat2_status2, "running");

    // P3: change_password tracks failed old_password attempts toward 5-attempt lockout (423 E107)
    for i in 0..4 {
        let r = client
            .post(format!("{base}/api/v1/auth/change-password"))
            .bearer_auth(&teacher_tok)
            .json(&json!({ "old_password": format!("wrong_{i}"), "new_password": "newpass999" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 400);
        assert_eq!(r.json::<Value>().await.unwrap()["code"], "INVALID_CURRENT_PASSWORD");
    }
    let r5 = client
        .post(format!("{base}/api/v1/auth/change-password"))
        .bearer_auth(&teacher_tok)
        .json(&json!({ "old_password": "wrong_4", "new_password": "newpass999" }))
        .send()
        .await
        .unwrap();
    assert_eq!(r5.status(), 423, "5th wrong old_password must trigger 423 lockout");
    let r5_body: Value = r5.json().await.unwrap();
    assert_eq!(r5_body["code"], "E107");
    assert_eq!(r5_body["locked"], true);

    srv.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn p3_backup_retention_buckets_separate_manual_and_pre_upgrade() {
    let dir = make_temp_dir("p3-retention");
    let db = ArenaDb::open(ArenaDbOptions {
        data_dir: dir.clone(),
        backup_dir: None,
        fresh_install: false,
        production_mode: false,
        vendor_public_key_pem: None,
        server_serial: None,
        default_hq_api_url: None,
    })
    .unwrap();

    // Seed 12 pre_upgrade rows -> retention cap is 10
    for _ in 0..12 {
        db.create_encrypted_backup("pre_upgrade").unwrap();
    }
    let pre_cnt: i64 = db.with_conn(|c| {
        c.query_row(
            "SELECT COUNT(*) FROM backups WHERE kind = 'pre_upgrade'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    });
    assert_eq!(pre_cnt, 10, "pre_upgrade bucket must retain at most 10 backups");

    // Seed 22 manual rows -> retention cap is 20 and does NOT evict pre_upgrade or auto!
    for _ in 0..22 {
        db.create_encrypted_backup("manual").unwrap();
    }
    let (man_cnt, pre_after, auto_cnt): (i64, i64, i64) = db.with_conn(|c| {
        (
            c.query_row("SELECT COUNT(*) FROM backups WHERE kind = 'manual'", [], |r| r.get(0))
                .unwrap(),
            c.query_row(
                "SELECT COUNT(*) FROM backups WHERE kind = 'pre_upgrade'",
                [],
                |r| r.get(0),
            )
            .unwrap(),
            c.query_row("SELECT COUNT(*) FROM backups WHERE kind = 'auto'", [], |r| r.get(0))
                .unwrap(),
        )
    });
    assert_eq!(man_cnt, 20, "manual bucket must retain at most 20 backups");
    assert_eq!(pre_after, 10, "manual backups must not evict pre_upgrade backups");
    assert!(auto_cnt >= 1, "manual backups must not evict auto backups");

    drop(db);
    let _ = std::fs::remove_dir_all(&dir);
}
