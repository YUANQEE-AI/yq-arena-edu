-- V12: Mature Official Direct Payment Gateway Layer
--      WeChat Pay V3 (wechatpay-java) + Alipay Official SDK (alipay-sdk-java) + Corporate Bank Transfer
--      Payment transactions, original-route refunds, and daily channel reconciliations
-- (PostgreSQL 16 + H2 MODE=PostgreSQL compatible)

-- 1. Payment transactions (supports both V2.1 single-school order settlement & channel prepayment top-ups)
CREATE TABLE IF NOT EXISTS hq_payment_transactions (
    payment_id VARCHAR(64) PRIMARY KEY,
    out_trade_no VARCHAR(64) NOT NULL UNIQUE,
    business_purpose VARCHAR(32) NOT NULL,
    order_id VARCHAR(64),
    partner_id VARCHAR(64),
    school_code VARCHAR(64),
    channel VARCHAR(32) NOT NULL,
    provider_trade_no VARCHAR(128),
    amount_fen BIGINT NOT NULL,
    currency VARCHAR(8) NOT NULL DEFAULT 'CNY',
    subject TEXT NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pending',
    pay_url TEXT,
    code_url TEXT,
    form_html TEXT,
    bank_memo_code VARCHAR(40),
    bank_voucher_ref TEXT,
    payer_account TEXT,
    expire_at VARCHAR(40),
    paid_at VARCHAR(40),
    closed_at VARCHAR(40),
    notify_verified BOOLEAN NOT NULL DEFAULT FALSE,
    notify_raw_json TEXT,
    last_query_at VARCHAR(40),
    failure_reason TEXT,
    idempotency_key VARCHAR(128),
    created_by TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT chk_pay_tx_amount_pos CHECK (amount_fen > 0)
);

CREATE INDEX IF NOT EXISTS idx_pay_tx_order_status
    ON hq_payment_transactions (order_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pay_tx_partner_status
    ON hq_payment_transactions (partner_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pay_tx_channel_status_expire
    ON hq_payment_transactions (channel, status, expire_at);

CREATE INDEX IF NOT EXISTS idx_pay_tx_paid_at
    ON hq_payment_transactions (paid_at, channel, status);

CREATE INDEX IF NOT EXISTS idx_pay_tx_provider_trade
    ON hq_payment_transactions (provider_trade_no);

-- 2. Original-route payment refunds
CREATE TABLE IF NOT EXISTS hq_payment_refunds (
    refund_id VARCHAR(64) PRIMARY KEY,
    out_refund_no VARCHAR(64) NOT NULL UNIQUE,
    payment_id VARCHAR(64) NOT NULL,
    out_trade_no VARCHAR(64) NOT NULL,
    order_id VARCHAR(64),
    partner_id VARCHAR(64),
    channel VARCHAR(32) NOT NULL,
    provider_refund_no VARCHAR(128),
    amount_fen BIGINT NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'processing',
    reason TEXT NOT NULL,
    notify_raw_json TEXT,
    refunded_at VARCHAR(40),
    created_by TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT chk_pay_refund_amount_pos CHECK (amount_fen > 0)
);

CREATE INDEX IF NOT EXISTS idx_pay_refund_payment
    ON hq_payment_refunds (payment_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pay_refund_order
    ON hq_payment_refunds (order_id, created_at DESC);

-- 3. Daily payment channel reconciliations (WeChat Pay V3 / Alipay / Corporate Bank Transfer)
CREATE TABLE IF NOT EXISTS hq_payment_reconciliations (
    reconcile_id VARCHAR(64) PRIMARY KEY,
    bill_date VARCHAR(20) NOT NULL,
    channel VARCHAR(32) NOT NULL,
    local_paid_count INTEGER NOT NULL DEFAULT 0,
    local_paid_fen BIGINT NOT NULL DEFAULT 0,
    local_refund_count INTEGER NOT NULL DEFAULT 0,
    local_refund_fen BIGINT NOT NULL DEFAULT 0,
    channel_paid_count INTEGER NOT NULL DEFAULT 0,
    channel_paid_fen BIGINT NOT NULL DEFAULT 0,
    channel_refund_count INTEGER NOT NULL DEFAULT 0,
    channel_refund_fen BIGINT NOT NULL DEFAULT 0,
    discrepancy_count INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(32) NOT NULL DEFAULT 'matched',
    discrepancies_json TEXT,
    generated_by TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    CONSTRAINT uq_pay_reconcile_date_channel UNIQUE (bill_date, channel)
);

CREATE INDEX IF NOT EXISTS idx_pay_reconcile_date
    ON hq_payment_reconciliations (bill_date DESC, channel);
