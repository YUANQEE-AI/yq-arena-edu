ALTER TABLE hq_encrypted_files
    ADD COLUMN IF NOT EXISTS storage_backend VARCHAR(24) NOT NULL DEFAULT 'postgres';

ALTER TABLE hq_encrypted_files
    ADD COLUMN IF NOT EXISTS storage_object_key VARCHAR(256);

CREATE INDEX IF NOT EXISTS idx_encrypted_files_backend
    ON hq_encrypted_files (storage_backend, updated_at DESC);
