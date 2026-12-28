use rusqlite::Connection;

pub fn init_schema(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        r#"
      CREATE TABLE IF NOT EXISTS server_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        server_serial TEXT NOT NULL,
        school_name TEXT NOT NULL,
        venue_name TEXT NOT NULL,
        network_address TEXT NOT NULL,
        setup_completed INTEGER NOT NULL DEFAULT 0,
        server_version TEXT NOT NULL,
        runtime_version TEXT NOT NULL,
        client_version TEXT NOT NULL,
        curriculum_version_label TEXT NOT NULL,
        master_key_hex TEXT NOT NULL,
        token_secret_hex TEXT NOT NULL,
        remote_support_enabled INTEGER NOT NULL DEFAULT 0,
        remote_support_expires_at TEXT,
        remote_support_purpose TEXT,
        initial_admin_otp TEXT,
        last_backup_at TEXT,
        last_backup_status TEXT,
        lab_seat_claim_mode INTEGER NOT NULL DEFAULT 0,
        last_monotonic_ts TEXT,
        meter_security_locked INTEGER NOT NULL DEFAULT 0,
        meter_security_reason TEXT,
        default_locale TEXT NOT NULL DEFAULT 'zh-CN'
      );

      CREATE TABLE IF NOT EXISTS users (
        uid TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('teacher', 'admin')),
        password_hash TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS licenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        license_id TEXT NOT NULL,
        signed_json TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        is_current INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS installed_packs (
        pack_id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        imported_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seat_registry (
        seat_no INTEGER PRIMARY KEY,
        mac_address TEXT UNIQUE,
        ip_address TEXT,
        device_token TEXT,
        binding_source TEXT DEFAULT 'ip',
        label TEXT,
        last_seen_at TEXT,
        client_version TEXT,
        cache_synced INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS classes (
        class_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        grade TEXT NOT NULL,
        teacher_uid TEXT NOT NULL,
        teacher_name TEXT NOT NULL,
        display_mode TEXT NOT NULL DEFAULT 'name' CHECK (display_mode IN ('name', 'student_no')),
        semester TEXT NOT NULL DEFAULT '2027 春季学期',
        archived INTEGER NOT NULL DEFAULT 0,
        is_batch INTEGER NOT NULL DEFAULT 0,
        billing_mode TEXT,
        meter_settled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        student_no TEXT PRIMARY KEY,
        name_enc TEXT NOT NULL,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seat_maps (
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        PRIMARY KEY (class_id, seat_no)
      );

      CREATE TABLE IF NOT EXISTS lesson_plans (
        plan_id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        units_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        prep_duration_s INTEGER NOT NULL DEFAULT 180,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL,
        plan_title_snapshot TEXT,
        plan_units_snapshot_json TEXT,
        class_code TEXT NOT NULL,
        active_unit_index INTEGER NOT NULL DEFAULT 0,
        paused INTEGER NOT NULL DEFAULT 0,
        focus_locked INTEGER NOT NULL DEFAULT 0,
        locked_seats_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL CHECK (status IN ('active', 'ended')),
        billing_mode TEXT,
        temp_seating_json TEXT NOT NULL DEFAULT '{}',
        absent_nos_json TEXT NOT NULL DEFAULT '[]',
        started_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS works (
        work_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        program_json TEXT NOT NULL,
        params_json TEXT NOT NULL,
        weights_json TEXT,
        saved_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('editing', 'submitted', 'returned', 'pending_sync')),
        auto_submitted INTEGER NOT NULL DEFAULT 0,
        synced_after_end INTEGER NOT NULL DEFAULT 0,
        revision_note TEXT,
        UNIQUE(session_id, seat_no, unit_id)
      );

      CREATE TABLE IF NOT EXISTS work_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        program_json TEXT NOT NULL,
        params_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS run_records (
        run_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        program_json TEXT NOT NULL,
        params_json TEXT NOT NULL,
        weights_json TEXT,
        seed INTEGER NOT NULL,
        started_at TEXT NOT NULL,
        duration_s REAL NOT NULL,
        outcome TEXT NOT NULL,
        error_code TEXT NOT NULL,
        auto_score REAL NOT NULL,
        collision_pos_json TEXT,
        photos_count INTEGER NOT NULL DEFAULT 0,
        events_json TEXT NOT NULL,
        speed_multiplier REAL NOT NULL DEFAULT 1,
        load_time_ms INTEGER,
        avg_fps REAL
      );

      CREATE TABLE IF NOT EXISTS help_records (
        help_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS evaluations (
        eval_id TEXT PRIMARY KEY,
        student_no TEXT NOT NULL,
        class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
        unit_id TEXT NOT NULL,
        rubric_scores_json TEXT NOT NULL,
        overall_grade TEXT NOT NULL,
        comment TEXT NOT NULL,
        teacher_name TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(student_no, unit_id)
      );

      CREATE TABLE IF NOT EXISTS portfolio_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL,
        student_no TEXT NOT NULL,
        semester TEXT NOT NULL,
        payload_enc TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS remote_support_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        purpose TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS backups (
        backup_id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telemetry_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seat_no INTEGER,
        event_type TEXT NOT NULL,
        value_num REAL,
        detail TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meter_vouchers (
        voucher_hash TEXT PRIMARY KEY,
        voucher_id TEXT NOT NULL,
        points INTEGER NOT NULL,
        tier_label TEXT,
        imported_at TEXT NOT NULL,
        actor TEXT NOT NULL,
        signed_json TEXT
      );

      CREATE TABLE IF NOT EXISTS meter_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_type TEXT NOT NULL,
        delta_points INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        billing_mode TEXT,
        class_id TEXT,
        session_id TEXT,
        seat_no INTEGER,
        student_key TEXT,
        voucher_id TEXT,
        detail TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS afterschool_attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        class_id TEXT NOT NULL,
        student_no TEXT NOT NULL,
        session_id TEXT NOT NULL,
        credited INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(class_id, student_no, session_id)
      );

      CREATE TABLE IF NOT EXISTS lesson_quiz_records (
        quiz_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        student_nos_json TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        answers_json TEXT NOT NULL,
        correct_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0,
        passed INTEGER NOT NULL DEFAULT 0,
        badge_name TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(session_id, seat_no, unit_id)
      );

      CREATE TABLE IF NOT EXISTS seat_claims (
        session_id TEXT NOT NULL,
        seat_no INTEGER NOT NULL,
        claim_token TEXT NOT NULL,
        client_version TEXT,
        claimed_at TEXT NOT NULL,
        PRIMARY KEY (session_id, seat_no)
      );
    "#,
    )?;

    let add_col = |table: &str, col: &str, ddl: &str| -> Result<(), rusqlite::Error> {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let names: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .filter_map(|x| x.ok())
            .collect();
        if !names.iter().any(|n| n == col) {
            conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {ddl};"))?;
        }
        Ok(())
    };

    add_col("users", "token_version", "token_version INTEGER NOT NULL DEFAULT 1")?;
    add_col("help_records", "unit_id", "unit_id TEXT")?;
    add_col("sessions", "focus_locked", "focus_locked INTEGER NOT NULL DEFAULT 0")?;
    add_col("sessions", "locked_seats_json", "locked_seats_json TEXT NOT NULL DEFAULT '[]'")?;
    add_col("sessions", "black_screen", "black_screen INTEGER NOT NULL DEFAULT 0")?;
    add_col("sessions", "black_screen_seats_json", "black_screen_seats_json TEXT NOT NULL DEFAULT '[]'")?;
    add_col("sessions", "input_locked", "input_locked INTEGER NOT NULL DEFAULT 0")?;
    add_col("sessions", "input_locked_seats_json", "input_locked_seats_json TEXT NOT NULL DEFAULT '[]'")?;
    add_col("sessions", "billing_mode", "billing_mode TEXT")?;
    add_col("sessions", "plan_title_snapshot", "plan_title_snapshot TEXT")?;
    add_col("sessions", "plan_units_snapshot_json", "plan_units_snapshot_json TEXT")?;
    add_col("works", "synced_after_end", "synced_after_end INTEGER NOT NULL DEFAULT 0")?;
    add_col("works", "revision_note", "revision_note TEXT")?;
    conn.execute(
        "UPDATE sessions SET
            plan_title_snapshot = COALESCE(plan_title_snapshot, (SELECT title FROM lesson_plans WHERE plan_id = sessions.plan_id)),
            plan_units_snapshot_json = COALESCE(plan_units_snapshot_json, (SELECT units_json FROM lesson_plans WHERE plan_id = sessions.plan_id))
         WHERE plan_title_snapshot IS NULL OR plan_units_snapshot_json IS NULL",
        [],
    )?;
    add_col("server_config", "lab_seat_claim_mode", "lab_seat_claim_mode INTEGER NOT NULL DEFAULT 0")?;
    add_col("server_config", "last_monotonic_ts", "last_monotonic_ts TEXT")?;
    add_col("server_config", "meter_security_locked", "meter_security_locked INTEGER NOT NULL DEFAULT 0")?;
    add_col("server_config", "meter_security_reason", "meter_security_reason TEXT")?;
    add_col("server_config", "default_locale", "default_locale TEXT NOT NULL DEFAULT 'zh-CN'")?;
    add_col("server_config", "hq_api_url", "hq_api_url TEXT")?;
    add_col("server_config", "hq_sync_enabled", "hq_sync_enabled INTEGER NOT NULL DEFAULT 1")?;
    add_col("server_config", "hq_device_secret_enc", "hq_device_secret_enc TEXT")?;
    add_col("server_config", "hq_public_key_pem", "hq_public_key_pem TEXT")?;
    add_col("server_config", "cloud_locked", "cloud_locked INTEGER NOT NULL DEFAULT 0")?;
    add_col("server_config", "cloud_lock_reason", "cloud_lock_reason TEXT")?;
    add_col("server_config", "cloud_announcement", "cloud_announcement TEXT")?;
    add_col("server_config", "cloud_synced_at", "cloud_synced_at TEXT")?;
    add_col("server_config", "cloud_last_signed_policy_at", "cloud_last_signed_policy_at TEXT")?;
    add_col("server_config", "cloud_registered", "cloud_registered INTEGER NOT NULL DEFAULT 0")?;
    add_col("server_config", "cloud_last_command_ack_json", "cloud_last_command_ack_json TEXT")?;
    add_col("seat_registry", "ip_address", "ip_address TEXT")?;
    add_col("seat_registry", "device_token", "device_token TEXT")?;
    add_col("seat_registry", "binding_source", "binding_source TEXT DEFAULT 'ip'")?;
    add_col("classes", "billing_mode", "billing_mode TEXT")?;
    add_col("classes", "meter_settled", "meter_settled INTEGER NOT NULL DEFAULT 0")?;
    add_col("meter_vouchers", "signed_json", "signed_json TEXT")?;

    conn.execute_batch(
        r#"
      CREATE INDEX IF NOT EXISTS idx_sessions_status_started ON sessions(status, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_students_class_id ON students(class_id);
      CREATE INDEX IF NOT EXISTS idx_lesson_plans_class_id ON lesson_plans(class_id);
      CREATE INDEX IF NOT EXISTS idx_works_session_unit ON works(session_id, unit_id);
      CREATE INDEX IF NOT EXISTS idx_run_records_session_unit_started ON run_records(session_id, unit_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_run_records_session_seat_unit ON run_records(session_id, seat_no, unit_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_help_records_session_status ON help_records(session_id, status, created_at);
      CREATE INDEX IF NOT EXISTS idx_evaluations_class_id ON evaluations(class_id);
      CREATE INDEX IF NOT EXISTS idx_meter_ledger_session_seat ON meter_ledger(session_id, seat_no, entry_type);
      CREATE INDEX IF NOT EXISTS idx_afterschool_class_student ON afterschool_attendance(class_id, student_no, credited);
      CREATE INDEX IF NOT EXISTS idx_seat_registry_device_token ON seat_registry(device_token);
      CREATE INDEX IF NOT EXISTS idx_seat_registry_ip_address ON seat_registry(ip_address);
      CREATE INDEX IF NOT EXISTS idx_seat_claims_claimed_at ON seat_claims(claimed_at);
    "#,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_legacy_works_twice_without_changing_existing_submissions() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE works(work_id TEXT PRIMARY KEY, session_id TEXT, seat_no INTEGER, unit_id TEXT,
             student_nos_json TEXT, program_json TEXT, params_json TEXT, weights_json TEXT,
             saved_at TEXT, status TEXT, auto_submitted INTEGER, UNIQUE(session_id, seat_no, unit_id));
             INSERT INTO works VALUES ('w', 's', 7, 'BASE-XQ-03', '[]', '{}', '{}', NULL,
             '2026-10-01T00:00:00.000Z', 'submitted', 1);",
        ).unwrap();
        init_schema(&db).unwrap();
        init_schema(&db).unwrap();
        let retained: i64 = db.query_row(
            "SELECT COUNT(*) FROM works WHERE work_id = 'w' AND status = 'submitted'
             AND auto_submitted = 1 AND synced_after_end = 0 AND revision_note IS NULL",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(retained, 1);
    }
}
