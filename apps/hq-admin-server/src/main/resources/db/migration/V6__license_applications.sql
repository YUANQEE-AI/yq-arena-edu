CREATE TABLE IF NOT EXISTS hq_license_applications (
    application_id VARCHAR(64) PRIMARY KEY,
    server_serial_hash VARCHAR(64) NOT NULL,
    server_serial TEXT NOT NULL,
    school_name TEXT NOT NULL,
    venue_name TEXT NOT NULL,
    org_type VARCHAR(32) NOT NULL DEFAULT 'primary_school',
    region TEXT NOT NULL,
    country_code VARCHAR(16) NOT NULL DEFAULT 'CN',
    contact_name TEXT,
    contact_phone TEXT,
    requested_license_type VARCHAR(24) NOT NULL DEFAULT 'perpetual',
    requested_seats INTEGER NOT NULL DEFAULT 45,
    requested_teachers INTEGER NOT NULL DEFAULT 5,
    requested_packs_json TEXT NOT NULL,
    client_version VARCHAR(32),
    note TEXT,
    status VARCHAR(24) NOT NULL DEFAULT 'pending',
    org_id VARCHAR(64),
    issued_license_id VARCHAR(64),
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at VARCHAR(40),
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lic_apps_status_created
    ON hq_license_applications (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lic_apps_serial_hash
    ON hq_license_applications (server_serial_hash, created_at DESC);
