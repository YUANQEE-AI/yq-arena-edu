-- V8 (PostgreSQL 16): P2 enterprise hardening - cryptographic token revocation watermark
-- and native partial unique index guaranteeing strictly one current license per organization.

-- 1. Cryptographic per-user token revocation watermark (ISO-8601 UTC timestamp)
ALTER TABLE hq_admin_users
    ADD COLUMN IF NOT EXISTS tokens_invalid_before VARCHAR(64);

-- 2. Safely deduplicate any duplicate is_current = TRUE license rows per org (keeping latest issued_at, then license_id)
UPDATE hq_licenses
SET is_current = FALSE
WHERE is_current = TRUE
  AND license_id NOT IN (
      SELECT keep_id FROM (
          SELECT MAX(l1.license_id) AS keep_id
          FROM hq_licenses l1
          WHERE l1.is_current = TRUE
            AND l1.issued_at = (
                SELECT MAX(l2.issued_at)
                FROM hq_licenses l2
                WHERE l2.org_id = l1.org_id AND l2.is_current = TRUE
            )
          GROUP BY l1.org_id
      ) t
  );

-- 3. Native PostgreSQL partial unique index enforcing strictly one current license per org
CREATE UNIQUE INDEX IF NOT EXISTS uq_licenses_org_current
    ON hq_licenses (org_id) WHERE is_current = TRUE;
