-- V9: Wave 4 hardening - optimistic locking & monotonic token_version on hq_admin_users,
-- plus composite keyset-pagination index on hq_audit_logs (PostgreSQL 16 + H2 MODE=PostgreSQL compatible)

ALTER TABLE hq_admin_users
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE hq_admin_users
    ADD COLUMN IF NOT EXISTS token_version BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_audit_created_log_id
    ON hq_audit_logs (created_at DESC, log_id DESC);
