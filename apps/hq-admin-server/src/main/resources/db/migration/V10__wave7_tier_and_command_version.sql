-- V10: Wave 7 hardening - unify license tier to maker_classroom and add optimistic locking version on hq_control_commands
-- (PostgreSQL 16 + H2 MODE=PostgreSQL compatible)

UPDATE hq_licenses
   SET tier = 'maker_classroom'
 WHERE tier = 'maker_room';

ALTER TABLE hq_control_commands
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;
