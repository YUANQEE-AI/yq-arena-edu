-- V3: Distributed scheduler locks (ShedLock), persistent Outbox retry queue,
--     tamper-evident audit hash chain, and TOTP MFA columns (PostgreSQL 16 + H2 compatible)

CREATE TABLE IF NOT EXISTS shedlock (
    name VARCHAR(64) PRIMARY KEY,
    lock_until TIMESTAMP NOT NULL,
    locked_at TIMESTAMP NOT NULL,
    locked_by VARCHAR(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS hq_async_outbox (
    event_id VARCHAR(64) PRIMARY KEY,
    topic VARCHAR(48) NOT NULL,
    dedupe_key VARCHAR(128),
    severity VARCHAR(16) NOT NULL,
    source VARCHAR(64) NOT NULL,
    title TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status VARCHAR(24) NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_retry_at VARCHAR(40),
    last_error TEXT,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outbox_status_retry ON hq_async_outbox (status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_outbox_created ON hq_async_outbox (created_at);

ALTER TABLE hq_audit_logs ADD COLUMN IF NOT EXISTS chain_seq BIGINT;
ALTER TABLE hq_audit_logs ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64);
ALTER TABLE hq_audit_logs ADD COLUMN IF NOT EXISTS entry_hash VARCHAR(64);
CREATE INDEX IF NOT EXISTS idx_audit_chain_seq ON hq_audit_logs (chain_seq);

ALTER TABLE hq_admin_users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE hq_admin_users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
ALTER TABLE hq_admin_users ADD COLUMN IF NOT EXISTS mfa_verified_at VARCHAR(40);
