-- V7: P0 enterprise security & data integrity constraints
-- (PostgreSQL 16 + H2 MODE=PostgreSQL compatible)

-- 1. Force password change flag for bootstrapped production accounts
ALTER TABLE hq_admin_users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Optimistic locking + DB-enforced single pending application per server_serial
ALTER TABLE hq_license_applications
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE hq_license_applications
    ADD COLUMN IF NOT EXISTS pending_serial_hash VARCHAR(64);

-- Deduplicate any legacy duplicate pending rows (keep only latest per server_serial_hash) before enforcing unique index
UPDATE hq_license_applications
SET status = 'superseded', pending_serial_hash = NULL
WHERE status = 'pending'
  AND application_id NOT IN (
      SELECT keep_id FROM (
          SELECT MAX(application_id) AS keep_id
          FROM hq_license_applications
          WHERE status = 'pending'
          GROUP BY server_serial_hash
      ) t
  );

UPDATE hq_license_applications
SET pending_serial_hash = CASE WHEN status = 'pending' THEN server_serial_hash ELSE NULL END;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lic_apps_pending_serial
    ON hq_license_applications (pending_serial_hash);

-- 3. Idempotent external batch tracking for EDU-Y1 metered point consumption sync
ALTER TABLE hq_meter_ledger
    ADD COLUMN IF NOT EXISTS external_batch_id VARCHAR(96);

CREATE UNIQUE INDEX IF NOT EXISTS uq_meter_ledger_org_batch
    ON hq_meter_ledger (org_id, external_batch_id);

-- 4. Domain integrity CHECK constraints
ALTER TABLE hq_organizations DROP CONSTRAINT IF EXISTS chk_org_point_balance_nonneg;
ALTER TABLE hq_organizations ADD CONSTRAINT chk_org_point_balance_nonneg CHECK (point_balance >= 0);

ALTER TABLE hq_organizations DROP CONSTRAINT IF EXISTS chk_org_online_seats_nonneg;
ALTER TABLE hq_organizations ADD CONSTRAINT chk_org_online_seats_nonneg CHECK (online_seats >= 0);

ALTER TABLE hq_licenses DROP CONSTRAINT IF EXISTS chk_lic_seats_pos;
ALTER TABLE hq_licenses ADD CONSTRAINT chk_lic_seats_pos CHECK (student_seats > 0 AND teacher_accounts > 0);

ALTER TABLE hq_vouchers DROP CONSTRAINT IF EXISTS chk_voucher_points_pos;
ALTER TABLE hq_vouchers ADD CONSTRAINT chk_voucher_points_pos CHECK (points > 0);

ALTER TABLE hq_license_applications DROP CONSTRAINT IF EXISTS chk_lic_app_seats_pos;
ALTER TABLE hq_license_applications ADD CONSTRAINT chk_lic_app_seats_pos CHECK (requested_seats > 0 AND requested_teachers > 0);
