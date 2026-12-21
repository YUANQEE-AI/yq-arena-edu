-- V4: P0 high-concurrency, multi-replica consistency & scalability upgrades
-- (PostgreSQL 16 + H2 MODE=PostgreSQL compatible)

-- 1. Single-row distributed lock/head table for tamper-evident audit hash chain
CREATE TABLE IF NOT EXISTS hq_audit_chain_head (
    id INTEGER PRIMARY KEY,
    last_seq BIGINT NOT NULL DEFAULT 0,
    last_hash VARCHAR(64) NOT NULL
);

INSERT INTO hq_audit_chain_head (id, last_seq, last_hash)
SELECT 1,
       COALESCE((SELECT MAX(chain_seq) FROM hq_audit_logs WHERE chain_seq IS NOT NULL), 0),
       COALESCE(
           (SELECT entry_hash FROM hq_audit_logs WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1),
           '0000000000000000000000000000000000000000000000000000000000000000'
       )
WHERE NOT EXISTS (SELECT 1 FROM hq_audit_chain_head WHERE id = 1);

-- 2. Enforce strict uniqueness on non-null audit chain sequence numbers (multiple NULLs allowed for legacy rows)
CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_chain_seq ON hq_audit_logs (chain_seq);

-- 3. Optimistic locking version columns on high-contention entities
ALTER TABLE hq_organizations ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE hq_licenses ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE hq_school_teachers ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

-- 4. Operational index for current-license-only lookups (avoids scanning full license history)
CREATE INDEX IF NOT EXISTS idx_licenses_current_issued ON hq_licenses (is_current, issued_at);
