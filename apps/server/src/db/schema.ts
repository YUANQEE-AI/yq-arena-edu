import type { DatabaseSync } from 'node:sqlite';

  export function initArenaSchema(db: DatabaseSync): void {
    db.exec(`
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
        token_version INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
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
        signed_json TEXT,
        imported_at TEXT NOT NULL,
        actor TEXT NOT NULL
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
        session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
        seat_no INTEGER NOT NULL,
        claim_token TEXT NOT NULL,
        client_version TEXT,
        claimed_at TEXT NOT NULL,
        PRIMARY KEY (session_id, seat_no)
      );
    `);

    const addColIfMissing = (table: string, col: string, ddl: string) => {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
      if (!cols.includes(col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      }
    };
    addColIfMissing('users', 'token_version', 'token_version INTEGER NOT NULL DEFAULT 1');
    addColIfMissing('help_records', 'unit_id', 'unit_id TEXT');
    addColIfMissing('works', 'synced_after_end', 'synced_after_end INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('works', 'revision_note', 'revision_note TEXT');
    addColIfMissing('sessions', 'focus_locked', 'focus_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('sessions', 'locked_seats_json', "locked_seats_json TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('sessions', 'black_screen', 'black_screen INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('sessions', 'black_screen_seats_json', "black_screen_seats_json TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('sessions', 'input_locked', 'input_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('sessions', 'input_locked_seats_json', "input_locked_seats_json TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('sessions', 'billing_mode', 'billing_mode TEXT');
    addColIfMissing('sessions', 'plan_title_snapshot', 'plan_title_snapshot TEXT');
    addColIfMissing('sessions', 'plan_units_snapshot_json', 'plan_units_snapshot_json TEXT');
    db.exec(`
      UPDATE sessions SET
        plan_title_snapshot = COALESCE(plan_title_snapshot, (SELECT title FROM lesson_plans WHERE plan_id = sessions.plan_id)),
        plan_units_snapshot_json = COALESCE(plan_units_snapshot_json, (SELECT units_json FROM lesson_plans WHERE plan_id = sessions.plan_id))
      WHERE plan_title_snapshot IS NULL OR plan_units_snapshot_json IS NULL
    `);
    addColIfMissing('server_config', 'lab_seat_claim_mode', 'lab_seat_claim_mode INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'last_monotonic_ts', 'last_monotonic_ts TEXT');
    addColIfMissing('server_config', 'meter_security_locked', 'meter_security_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'meter_security_reason', 'meter_security_reason TEXT');
    addColIfMissing('server_config', 'default_locale', "default_locale TEXT NOT NULL DEFAULT 'zh-CN'");
    addColIfMissing('server_config', 'hq_api_url', 'hq_api_url TEXT');
    addColIfMissing('server_config', 'hq_sync_enabled', 'hq_sync_enabled INTEGER NOT NULL DEFAULT 1');
    addColIfMissing('server_config', 'hq_device_secret_enc', 'hq_device_secret_enc TEXT');
    addColIfMissing('server_config', 'hq_public_key_pem', 'hq_public_key_pem TEXT');
    addColIfMissing('server_config', 'cloud_locked', 'cloud_locked INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'cloud_lock_reason', 'cloud_lock_reason TEXT');
    addColIfMissing('server_config', 'cloud_announcement', 'cloud_announcement TEXT');
    addColIfMissing('server_config', 'cloud_synced_at', 'cloud_synced_at TEXT');
    addColIfMissing('server_config', 'cloud_last_signed_policy_at', 'cloud_last_signed_policy_at TEXT');
    addColIfMissing('server_config', 'cloud_registered', 'cloud_registered INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('server_config', 'cloud_last_command_ack_json', 'cloud_last_command_ack_json TEXT');
    addColIfMissing('seat_registry', 'ip_address', 'ip_address TEXT');
    addColIfMissing('seat_registry', 'device_token', 'device_token TEXT');
    addColIfMissing('seat_registry', 'binding_source', "binding_source TEXT DEFAULT 'ip'");
    addColIfMissing('classes', 'billing_mode', 'billing_mode TEXT');
    addColIfMissing('classes', 'meter_settled', 'meter_settled INTEGER NOT NULL DEFAULT 0');
    addColIfMissing('meter_vouchers', 'signed_json', 'signed_json TEXT');

    db.exec(`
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
    `);
  }
