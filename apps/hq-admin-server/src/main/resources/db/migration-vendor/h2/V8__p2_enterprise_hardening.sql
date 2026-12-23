-- V8 (H2 MODE=PostgreSQL test equivalent): P2 enterprise hardening - cryptographic token revocation watermark
-- and generated-column unique index enforcing strictly one current license per organization.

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

-- 3. H2-compatible equivalent of PostgreSQL partial unique index (org_id) WHERE is_current = TRUE
ALTER TABLE hq_licenses
    ADD COLUMN IF NOT EXISTS current_org_id VARCHAR(64)
        GENERATED ALWAYS AS (CASE WHEN is_current THEN org_id ELSE NULL END);

CREATE UNIQUE INDEX IF NOT EXISTS uq_licenses_org_current
    ON hq_licenses (current_org_id);
