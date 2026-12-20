-- V1: Enterprise encrypted schema with blind indexes and composite operational indexes

CREATE TABLE IF NOT EXISTS hq_admin_users (
    uid VARCHAR(64) PRIMARY KEY,
    username_hash VARCHAR(64) NOT NULL UNIQUE,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role VARCHAR(32) NOT NULL,
    password_hash VARCHAR(256) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until VARCHAR(40),
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_organizations (
    org_id VARCHAR(64) PRIMARY KEY,
    org_code_hash VARCHAR(64) NOT NULL UNIQUE,
    org_code TEXT NOT NULL,
    school_name TEXT NOT NULL,
    org_type VARCHAR(32) NOT NULL,
    region TEXT NOT NULL,
    country_code VARCHAR(16) NOT NULL,
    venue_name TEXT NOT NULL,
    server_serial_hash VARCHAR(64) NOT NULL UNIQUE,
    server_serial TEXT NOT NULL,
    contact_name TEXT,
    contact_phone TEXT,
    network_status VARCHAR(24) NOT NULL,
    client_version VARCHAR(32),
    online_seats INTEGER NOT NULL DEFAULT 0,
    last_heartbeat_at VARCHAR(40),
    status VARCHAR(24) NOT NULL,
    cloud_locked BOOLEAN NOT NULL DEFAULT FALSE,
    cloud_lock_reason TEXT,
    cloud_announcement TEXT,
    last_control_sync_at VARCHAR(40),
    point_balance INTEGER NOT NULL DEFAULT 0,
    total_recharged_points INTEGER NOT NULL DEFAULT 0,
    total_consumed_points INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_licenses (
    license_id VARCHAR(64) PRIMARY KEY,
    org_id VARCHAR(64) NOT NULL,
    school_name TEXT NOT NULL,
    venue_name TEXT NOT NULL,
    server_serial TEXT NOT NULL,
    license_type VARCHAR(24) NOT NULL,
    sku VARCHAR(32) NOT NULL,
    tier VARCHAR(32) NOT NULL,
    tier_label TEXT NOT NULL,
    student_seats INTEGER NOT NULL,
    teacher_accounts INTEGER NOT NULL,
    authorized_packs_json TEXT NOT NULL,
    service_start_date VARCHAR(20) NOT NULL,
    service_end_date VARCHAR(20) NOT NULL,
    expire_at VARCHAR(20),
    watermark_text TEXT,
    meter_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    country_code VARCHAR(16) NOT NULL,
    locale VARCHAR(16) NOT NULL,
    status VARCHAR(24) NOT NULL,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    revoked_reason TEXT,
    signed_json TEXT NOT NULL,
    issued_by TEXT NOT NULL,
    issued_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_vouchers (
    voucher_id VARCHAR(64) PRIMARY KEY,
    org_id VARCHAR(64) NOT NULL,
    school_name TEXT NOT NULL,
    server_serial TEXT NOT NULL,
    points INTEGER NOT NULL,
    tier_label TEXT,
    note TEXT,
    signed_json TEXT NOT NULL,
    issued_by TEXT NOT NULL,
    issued_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_meter_ledger (
    entry_id VARCHAR(64) PRIMARY KEY,
    org_id VARCHAR(64) NOT NULL,
    school_name TEXT NOT NULL,
    entry_type VARCHAR(32) NOT NULL,
    delta_points INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    billing_mode VARCHAR(32),
    detail TEXT,
    actor TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_school_teachers (
    uid VARCHAR(64) PRIMARY KEY,
    org_id VARCHAR(64) NOT NULL,
    school_name TEXT NOT NULL,
    username_hash VARCHAR(64) NOT NULL,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    subject TEXT,
    phone TEXT,
    password_hash VARCHAR(256) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_course_packs (
    pack_id VARCHAR(64) PRIMARY KEY,
    name TEXT NOT NULL,
    pack_type VARCHAR(32) NOT NULL,
    version VARCHAR(32) NOT NULL,
    min_runtime_version VARCHAR(32) NOT NULL,
    unit_count INTEGER NOT NULL,
    grade_band TEXT,
    description TEXT,
    status VARCHAR(24) NOT NULL,
    published_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_audit_logs (
    log_id VARCHAR(64) PRIMARY KEY,
    org_id VARCHAR(64),
    school_name TEXT,
    actor TEXT NOT NULL,
    role VARCHAR(32) NOT NULL,
    action VARCHAR(64) NOT NULL,
    detail TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_control_commands (
    command_id VARCHAR(64) PRIMARY KEY,
    org_id VARCHAR(64) NOT NULL,
    server_serial_hash VARCHAR(64) NOT NULL,
    school_name TEXT NOT NULL,
    server_serial TEXT NOT NULL,
    command_type VARCHAR(32) NOT NULL,
    payload_json TEXT NOT NULL,
    status VARCHAR(24) NOT NULL,
    issued_by TEXT NOT NULL,
    issued_at VARCHAR(40) NOT NULL,
    delivered_at VARCHAR(40),
    acked_at VARCHAR(40),
    ack_message TEXT
);

CREATE TABLE IF NOT EXISTS hq_encrypted_files (
    file_id VARCHAR(96) PRIMARY KEY,
    file_category VARCHAR(32) NOT NULL,
    org_id VARCHAR(64),
    ref_id VARCHAR(96),
    file_name TEXT NOT NULL,
    mime_type VARCHAR(64) NOT NULL,
    plaintext_bytes BIGINT NOT NULL,
    encrypted_bytes BIGINT NOT NULL,
    sha256_hex VARCHAR(64) NOT NULL,
    cipher_algo VARCHAR(32) NOT NULL,
    encrypted_blob BYTEA NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

-- Composite operational indexes for pagination and hot-path lookups
CREATE INDEX IF NOT EXISTS idx_orgs_status_created ON hq_organizations (status, created_at);
CREATE INDEX IF NOT EXISTS idx_licenses_org_current_issued ON hq_licenses (org_id, is_current, issued_at);
CREATE INDEX IF NOT EXISTS idx_licenses_type_issued ON hq_licenses (license_type, issued_at);
CREATE INDEX IF NOT EXISTS idx_vouchers_org_issued ON hq_vouchers (org_id, issued_at);
CREATE INDEX IF NOT EXISTS idx_ledger_org_created ON hq_meter_ledger (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_teachers_org_active ON hq_school_teachers (org_id, active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_org_userhash ON hq_school_teachers (org_id, username_hash);
CREATE INDEX IF NOT EXISTS idx_audit_org_created ON hq_audit_logs (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_created ON hq_audit_logs (created_at);
CREATE INDEX IF NOT EXISTS idx_cmd_serial_status_issued ON hq_control_commands (server_serial_hash, status, issued_at);
CREATE INDEX IF NOT EXISTS idx_cmd_org_issued ON hq_control_commands (org_id, issued_at);
CREATE INDEX IF NOT EXISTS idx_files_cat_updated ON hq_encrypted_files (file_category, updated_at);
