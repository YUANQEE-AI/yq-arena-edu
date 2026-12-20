-- V2: Enterprise school device HMAC authentication + encrypted file key versioning

ALTER TABLE hq_organizations ADD COLUMN IF NOT EXISTS device_secret TEXT;
ALTER TABLE hq_organizations ADD COLUMN IF NOT EXISTS device_auth_mode VARCHAR(24) NOT NULL DEFAULT 'hybrid';

ALTER TABLE hq_encrypted_files ADD COLUMN IF NOT EXISTS key_version VARCHAR(16) NOT NULL DEFAULT 'v1';
