-- V14: Enterprise Multi-Tenant Workspace, White-Label Branding, Per-Tenant Quotas,
--      Per-Tenant Payment Channel Configs & Row-Level Isolation Schema
-- (PostgreSQL 16 + H2 MODE=PostgreSQL compatible; PostgreSQL RLS policies are enabled
--  automatically & idempotently at runtime by PostgresRlsBootstrap on PostgreSQL 16.)

-- 1. Core tenant directory (encrypted sensitive branding/contact fields; table #21 in encrypted vault)
CREATE TABLE IF NOT EXISTS hq_tenants (
    tenant_id VARCHAR(64) PRIMARY KEY,
    tenant_code VARCHAR(48) NOT NULL UNIQUE,
    tenant_name TEXT NOT NULL,
    tenant_type VARCHAR(32) NOT NULL DEFAULT 'city_agent',
    status VARCHAR(24) NOT NULL DEFAULT 'active',
    linked_partner_id VARCHAR(64),
    brand_name TEXT NOT NULL,
    brand_subtitle TEXT,
    brand_logo_url TEXT,
    brand_primary_color VARCHAR(24) NOT NULL DEFAULT '#0E3386',
    province VARCHAR(64),
    city VARCHAR(64),
    contact_name TEXT,
    contact_phone TEXT,
    contact_email TEXT,
    max_orgs INTEGER NOT NULL DEFAULT 50,
    max_student_seats INTEGER NOT NULL DEFAULT 2500,
    max_admin_users INTEGER NOT NULL DEFAULT 10,
    allow_custom_payment_channels BOOLEAN NOT NULL DEFAULT TRUE,
    fallback_to_platform_payment BOOLEAN NOT NULL DEFAULT TRUE,
    notes TEXT,
    created_by TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT chk_tenant_quotas_pos CHECK (
        max_orgs > 0
        AND max_student_seats > 0
        AND max_admin_users > 0
    )
);

CREATE INDEX IF NOT EXISTS idx_tenants_type_status
    ON hq_tenants (tenant_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenants_linked_partner
    ON hq_tenants (linked_partner_id);

-- 2. Admin users: tenant membership + platform-level super-admin scope flag
ALTER TABLE hq_admin_users
    ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';

ALTER TABLE hq_admin_users
    ADD COLUMN IF NOT EXISTS platform_scope BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE hq_admin_users
   SET platform_scope = TRUE
 WHERE tenant_id = 'tenant_platform'
   AND role IN ('super_admin', 'hq_admin');

CREATE INDEX IF NOT EXISTS idx_admin_users_tenant
    ON hq_admin_users (tenant_id, created_at DESC);

-- 3. Add tenant_id + composite indexes to all 17 existing tenant-isolated business tables
ALTER TABLE hq_organizations ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_organizations_tenant ON hq_organizations (tenant_id, created_at DESC);

ALTER TABLE hq_licenses ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_licenses_tenant ON hq_licenses (tenant_id, issued_at DESC);

ALTER TABLE hq_vouchers ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_vouchers_tenant ON hq_vouchers (tenant_id, issued_at DESC);

ALTER TABLE hq_meter_ledger ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_meter_ledger_tenant ON hq_meter_ledger (tenant_id, created_at DESC);

ALTER TABLE hq_school_teachers ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_school_teachers_tenant ON hq_school_teachers (tenant_id, created_at DESC);

ALTER TABLE hq_audit_logs ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON hq_audit_logs (tenant_id, created_at DESC);

ALTER TABLE hq_control_commands ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_control_commands_tenant ON hq_control_commands (tenant_id, issued_at DESC);

ALTER TABLE hq_encrypted_files ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_encrypted_files_tenant ON hq_encrypted_files (tenant_id, created_at DESC);

ALTER TABLE hq_license_applications ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_license_apps_tenant ON hq_license_applications (tenant_id, created_at DESC);

ALTER TABLE hq_channel_partners ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_channel_partners_tenant ON hq_channel_partners (tenant_id, created_at DESC);

ALTER TABLE hq_channel_prepayment_ledger ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_prepay_ledger_tenant ON hq_channel_prepayment_ledger (tenant_id, id DESC);

ALTER TABLE hq_school_registrations ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_school_regs_tenant ON hq_school_registrations (tenant_id, created_at DESC);

ALTER TABLE hq_billing_orders ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_billing_orders_tenant ON hq_billing_orders (tenant_id, created_at DESC);

ALTER TABLE hq_payment_transactions ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_pay_tx_tenant ON hq_payment_transactions (tenant_id, created_at DESC);

ALTER TABLE hq_payment_refunds ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_pay_refunds_tenant ON hq_payment_refunds (tenant_id, created_at DESC);

ALTER TABLE hq_payment_reconciliations ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
ALTER TABLE hq_payment_reconciliations DROP CONSTRAINT IF EXISTS uq_pay_reconcile_date_channel;
ALTER TABLE hq_payment_reconciliations ADD CONSTRAINT uq_pay_reconcile_tenant_date_channel UNIQUE (tenant_id, bill_date, channel);
CREATE INDEX IF NOT EXISTS idx_pay_reconcile_tenant ON hq_payment_reconciliations (tenant_id, bill_date DESC);

ALTER TABLE hq_finance_invoices ADD COLUMN IF NOT EXISTS tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform';
CREATE INDEX IF NOT EXISTS idx_finance_invoices_tenant ON hq_finance_invoices (tenant_id, created_at DESC);

-- 4. Upgrade hq_payment_channel_configs to support per-tenant payment configs (config_id = tenant_id:channel_group)
CREATE TABLE IF NOT EXISTS hq_payment_channel_configs_v14 (
    config_id VARCHAR(128) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL DEFAULT 'tenant_platform',
    channel_group VARCHAR(32) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    display_name TEXT NOT NULL,
    config_json TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT uq_payment_channel_tenant_group UNIQUE (tenant_id, channel_group)
);

INSERT INTO hq_payment_channel_configs_v14 (
    config_id, tenant_id, channel_group, enabled, display_name, config_json, updated_by, updated_at, version
)
SELECT 'tenant_platform:' || channel_group, 'tenant_platform', channel_group,
       enabled, display_name, config_json, updated_by, updated_at, version
  FROM hq_payment_channel_configs;

DROP TABLE hq_payment_channel_configs;

ALTER TABLE hq_payment_channel_configs_v14 RENAME TO hq_payment_channel_configs;

CREATE INDEX IF NOT EXISTS idx_payment_channel_configs_tenant
    ON hq_payment_channel_configs (tenant_id, channel_group);
