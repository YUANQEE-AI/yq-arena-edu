-- V13: Dynamic Web-Configurable Payment Channels, Finance Policy & B2B VAT Invoice Management
-- (PostgreSQL 16 + H2 MODE=PostgreSQL compatible)

-- 1. Dynamic payment channel & finance policy configurations (entire config JSON encrypted at rest via AES-256-GCM)
CREATE TABLE IF NOT EXISTS hq_payment_channel_configs (
    channel_group VARCHAR(32) PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    display_name TEXT NOT NULL,
    config_json TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0
);

-- 2. B2B VAT Invoice lifecycle management (normal/special VAT invoices, issuance, red-ink reversal)
CREATE TABLE IF NOT EXISTS hq_finance_invoices (
    invoice_id VARCHAR(64) PRIMARY KEY,
    order_id VARCHAR(64),
    payment_id VARCHAR(64),
    partner_id VARCHAR(64),
    school_code VARCHAR(64),
    invoice_type VARCHAR(32) NOT NULL DEFAULT 'vat_normal',
    buyer_title TEXT NOT NULL,
    buyer_tax_no TEXT,
    buyer_bank_info TEXT,
    buyer_address_phone TEXT,
    buyer_email TEXT,
    amount_fen BIGINT NOT NULL,
    tax_rate_bps INTEGER NOT NULL DEFAULT 600,
    tax_amount_fen BIGINT NOT NULL DEFAULT 0,
    net_amount_fen BIGINT NOT NULL DEFAULT 0,
    status VARCHAR(24) NOT NULL DEFAULT 'requested',
    invoice_code VARCHAR(64),
    invoice_no VARCHAR(80),
    pdf_url TEXT,
    issued_by TEXT,
    issued_at VARCHAR(40),
    red_reason TEXT,
    red_at VARCHAR(40),
    notes TEXT,
    created_by TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT chk_invoice_amounts_nonneg CHECK (
        amount_fen > 0
        AND tax_rate_bps >= 0
        AND tax_rate_bps <= 5000
        AND tax_amount_fen >= 0
        AND net_amount_fen >= 0
    )
);

CREATE INDEX IF NOT EXISTS idx_finance_invoices_order
    ON hq_finance_invoices (order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_finance_invoices_status
    ON hq_finance_invoices (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_finance_invoices_partner
    ON hq_finance_invoices (partner_id, created_at DESC);
