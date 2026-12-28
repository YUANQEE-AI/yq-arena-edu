export interface HqUser {
  uid: string;
  username: string;
  display_name: string;
  role: string;
}

export interface HqLicenseEval {
  effective_status: 'active' | 'expiring' | 'expired' | 'revoked' | 'unlicensed';
  license_type?: string;
  sku?: string;
  expire_at?: string | null;
  expired?: boolean;
  service_expired?: boolean;
  days_until_expiry?: number | null;
  expiring_soon?: boolean;
  watermark_text?: string | null;
  meter_enabled?: boolean;
  country_code?: string;
  locale?: string;
}

export interface HqLicense {
  license_id: string;
  org_id: string;
  school_name: string;
  venue_name: string;
  server_serial: string;
  license_type: 'perpetual' | 'subscription' | 'metered' | 'demo';
  sku: 'EDU-H1' | 'EDU-S1' | 'EDU-Y1' | 'DEMO-KIT';
  tier_label: string;
  student_seats: number;
  teacher_accounts: number;
  packs: Array<{ pack_id: string; version: string; name?: string }>;
  service_start_date: string;
  service_end_date: string;
  expire_at: string | null;
  watermark_text: string | null;
  meter_enabled: boolean;
  country_code: string;
  locale: string;
  status: 'active' | 'revoked';
  is_current: boolean;
  revoked_reason: string | null;
  issued_by: string;
  issued_at: string;
  updated_at: string;
  eval: HqLicenseEval;
}

export interface HqOrganization {
  org_id: string;
  org_code: string;
  school_name: string;
  org_type: string;
  region: string;
  country_code: string;
  venue_name: string;
  server_serial: string;
  contact_name: string;
  contact_phone: string;
  network_status: 'online' | 'offline';
  client_version: string;
  online_seats: number;
  last_heartbeat_at: string | null;
  status: 'active' | 'suspended' | 'archived';
  point_balance: number;
  total_recharged_points: number;
  total_consumed_points: number;
  notes: string;
  active_teachers: number;
  current_license: HqLicense | null;
  created_at: string;
  updated_at: string;
}

export interface HqVoucher {
  voucherId: string;
  orgId: string;
  schoolName: string;
  serverSerial: string;
  points: number;
  tierLabel: string;
  note: string;
  issuedBy: string;
  issuedAt: string;
}

export interface HqLedgerEntry {
  entryId: string;
  orgId: string;
  schoolName: string;
  entryType: string;
  deltaPoints: number;
  balanceAfter: number;
  billingMode: string;
  detail: string;
  actor: string;
  createdAt: string;
}

export interface HqSchoolTeacher {
  uid: string;
  org_id: string;
  school_name: string;
  username: string;
  display_name: string;
  subject: string;
  phone: string;
  active: boolean;
  org_quota: number;
  created_at: string;
  updated_at: string;
}

export interface HqCoursePack {
  pack_id: string;
  name: string;
  pack_type: string;
  version: string;
  min_runtime_version: string;
  unit_count: number;
  grade_band: string;
  description: string;
  status: string;
  published_at: string;
  granted_org_ids: string[];
  granted_schools: string[];
}

export interface HqAuditLog {
  logId: string;
  orgId: string | null;
  schoolName: string | null;
  actor: string;
  role: string;
  action: string;
  detail: string;
  createdAt: string;
  chainSeq?: number | null;
  entryHash?: string | null;
}

export interface HqAuditChainVerifyResp {
  ok: boolean;
  intact: boolean;
  algorithm: string;
  total_logs: number;
  chained_logs: number;
  legacy_unhashed_logs: number;
  latest_seq: number;
  latest_hash: string;
  broken_at_seq: number | null;
  broken_log_id: string | null;
  broken_reason: string | null;
  verified_at: string;
}

export interface HqAnalyticsSchoolRow {
  org_id: string;
  org_code: string;
  school_name: string;
  org_type: string;
  org_type_label: string;
  region: string;
  region_group: string;
  status: string;
  network_status: string;
  device_auth_mode: string;
  cloud_locked: boolean;
  sku: string;
  license_type: string;
  license_type_label: string;
  license_status: string;
  student_seats: number;
  online_seats: number;
  seat_utilization_pct: number;
  active_teachers: number;
  teacher_accounts: number;
  point_balance: number;
  total_recharged_points: number;
  total_consumed_points: number;
  expire_at: string;
  days_until_expiry: number | null;
  command_total: number;
  command_acked: number;
  command_ack_rate_pct: number;
  created_at: string;
}

export interface HqAnalyticsSummaryResp {
  ok: boolean;
  generated_at: string;
  granularity: 'day' | 'month';
  matched_org_count: number;
  kpis: {
    total_orgs: number;
    active_orgs: number;
    online_orgs: number;
    strict_hmac_orgs: number;
    locked_orgs: number;
    total_authorized_seats: number;
    total_online_seats: number;
    seat_utilization_pct: number;
    total_teacher_quota: number;
    active_teachers: number;
    teacher_utilization_pct: number;
    total_point_balance: number;
    total_recharged_points: number;
    total_consumed_points: number;
    point_consumption_rate_pct: number;
    expiring_in_30d: number;
    expiring_in_90d: number;
    expired_or_revoked: number;
  };
  by_org_type: Array<{
    org_type: string;
    label: string;
    org_count: number;
    online_count: number;
    authorized_seats: number;
    online_seats: number;
    utilization_pct: number;
    point_balance: number;
    consumed_points: number;
  }>;
  by_sku: Array<{
    sku: string;
    license_type: string;
    label: string;
    license_count: number;
    active_count: number;
    revoked_count: number;
    student_seats: number;
    teacher_accounts: number;
  }>;
  by_auth_mode: Array<{
    device_auth_mode: string;
    label: string;
    org_count: number;
    online_count: number;
  }>;
  by_region: Array<{
    region_group: string;
    org_count: number;
    online_count: number;
    authorized_seats: number;
    online_seats: number;
    utilization_pct: number;
    point_balance: number;
  }>;
  by_command_type: Array<{
    command_type: string;
    total_count: number;
    acked_count: number;
    pending_count: number;
    failed_count: number;
    ack_rate_pct: number;
  }>;
  by_audit_action: Array<{
    action: string;
    role: string;
    event_count: number;
  }>;
  trends: {
    licenses: Array<{ bucket: string; issued_count: number; seats_granted: number }>;
    points: Array<{ bucket: string; recharged: number; consumed: number; net_delta: number; tx_count: number }>;
    activity: Array<{ bucket: string; audit_events: number; cloud_commands: number }>;
  };
  renewal_pipeline: {
    buckets: Array<{ key: string; label: string; count: number; tone: string }>;
    watchlist: Array<{
      org_id: string;
      school_name: string;
      region: string;
      sku: string;
      student_seats: number;
      expire_at: string;
      days_until_expiry: number;
      bucket: string;
    }>;
  };
  school_rankings: HqAnalyticsSchoolRow[];
}

export interface HqAnalyticsOrgQueryResp {
  ok: boolean;
  items: HqAnalyticsSchoolRow[];
  subtotal: {
    matched_orgs: number;
    student_seats: number;
    online_seats: number;
    seat_utilization_pct: number;
    active_teachers: number;
    point_balance: number;
    total_consumed_points: number;
  };
  pagination: {
    page: number;
    size: number;
    total: number;
    total_pages: number;
  };
}

export interface HqOverviewResp {
  ok: boolean;
  kpis: {
    total_orgs: number;
    active_orgs: number;
    online_orgs: number;
    total_authorized_seats: number;
    total_online_seats: number;
    total_teachers: number;
    total_packs: number;
    total_point_balance: number;
    expiring_licenses: number;
    expired_or_revoked_licenses: number;
  };
  sku_breakdown: Record<string, number>;
  alerts: Array<{
    level: 'warn' | 'danger';
    org_id: string;
    school_name: string;
    sku: string;
    message: string;
  }>;
  organizations: HqOrganization[];
  recent_logs: HqAuditLog[];
}

export interface HqControlNode {
  org_id: string;
  org_code: string;
  school_name: string;
  venue_name: string;
  server_serial: string;
  network_status: 'online' | 'offline';
  client_version: string;
  online_seats: number;
  status: string;
  cloud_locked: boolean;
  cloud_lock_reason: string | null;
  cloud_announcement: string | null;
  last_heartbeat_at: string | null;
  last_control_sync_at: string | null;
  sku: string;
  student_seats: number;
  license_status: string;
}

export interface HqControlCommand {
  command_id: string;
  org_id: string;
  school_name: string;
  server_serial: string;
  command_type: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'acked' | 'failed' | 'cancelled';
  issued_by: string;
  issued_at: string;
  delivered_at: string | null;
  acked_at: string | null;
  ack_message: string | null;
}

export interface HqControlOverviewResp {
  ok: boolean;
  stats: {
    total_nodes: number;
    online_nodes: number;
    locked_nodes: number;
    pending_commands: number;
    acked_commands: number;
  };
  nodes: HqControlNode[];
  commands: HqControlCommand[];
}

export interface HqVaultFile {
  file_id: string;
  file_category: string;
  org_id: string | null;
  ref_id: string | null;
  file_name: string;
  mime_type: string;
  plaintext_bytes: number;
  encrypted_bytes: number;
  sha256_hex: string;
  cipher_algo: string;
  downloadable: boolean;
  created_at: string;
  updated_at: string;
}

export interface HqRedisTelemetry {
  enabled: boolean;
  connected: boolean;
  mode: string;
  redis_version: string;
  ping_ms: number;
  used_memory_human: string;
  active_sessions: number;
  live_online_nodes: number;
  cached_keys: number;
  cache_hits: number;
  cache_misses: number;
  pubsub_published: number;
  pubsub_received: number;
  channel: string;
  encrypted_values: boolean;
  recent_events: Array<{
    event_type: string;
    org_id: string;
    command_id: string;
    summary: string;
    ts: string;
  }>;
}

export interface HqVaultStatusResp {
  ok: boolean;
  database_engine: string;
  pgcrypto_enabled: boolean;
  flyway_schema_version?: string;
  openapi_public?: boolean;
  cipher_suite: string;
  key_version?: string;
  key_rotation_ready?: boolean;
  key_fingerprint: string;
  disk_plaintext_files: number;
  encrypted_tables: number;
  total_vault_files: number;
  total_encrypted_bytes: number;
  signing_key_files: number;
  license_files: number;
  voucher_files: number;
  files: HqVaultFile[];
  redis?: HqRedisTelemetry;
}

export interface HqMonitorServiceCard {
  id: string;
  name: string;
  status: 'UP' | 'DEGRADED' | 'DOWN';
  version: string;
  endpoint: string;
  latency_ms: number;
  summary: string;
  metrics: Record<string, unknown>;
}

export interface HqMonitorHistoryPoint {
  ts: string;
  label: string;
  cpu_pct: number;
  process_cpu_pct: number;
  heap_pct: number;
  db_ms: number;
  redis_ms: number;
  req_per_min: number;
  online_nodes: number;
  online_seats: number;
}

export interface HqMonitorFleetNode {
  org_id: string;
  org_code: string;
  school_name: string;
  venue_name: string;
  region: string;
  server_serial: string;
  device_auth_mode: 'strict_hmac' | 'hybrid' | string;
  network_status: 'online' | 'offline';
  live_redis_online: boolean;
  online_seats: number;
  authorized_seats: number;
  seat_usage_pct: number;
  sku: string;
  license_status: string;
  days_until_expiry: number | null;
  cloud_locked: boolean;
  cloud_lock_reason: string | null;
  status: string;
  client_version: string;
  last_heartbeat_at: string | null;
  heartbeat_age_sec: number | null;
}

export interface HqMonitorAlert {
  id: string;
  severity: 'critical' | 'warn' | 'info';
  source: string;
  title: string;
  detail: string;
  target_tab: HqTab;
}

export interface HqMonitorSnapshotResp {
  ok: boolean;
  service: string;
  version: string;
  server_time: string;
  health_status: 'healthy' | 'degraded' | 'critical';
  health_score: number;
  services: HqMonitorServiceCard[];
  runtime: {
    java_version: string;
    os_name: string;
    available_processors: number;
    system_load_avg_1m: number;
    process_cpu_pct: number;
    system_cpu_pct: number;
    jvm_heap_used_mb: number;
    jvm_heap_max_mb: number;
    jvm_heap_usage_pct: number;
    jvm_nonheap_used_mb: number;
    jvm_threads_live: number;
    jvm_threads_peak: number;
    jvm_threads_daemon: number;
    jvm_gc_count: number;
    jvm_gc_time_ms: number;
    host_ram_total_gb: number;
    host_ram_used_gb: number;
    host_ram_usage_pct: number;
    disk_total_gb: number;
    disk_free_gb: number;
    disk_usage_pct: number;
    uptime_seconds: number;
    started_at: string;
  };
  database: {
    connected: boolean;
    ping_ms: number;
    engine: string;
    short_version: string;
    pgcrypto_enabled: boolean;
    flyway_schema_version: string;
    db_size_mb: number;
    active_pg_connections: number;
    max_pg_connections: number;
    hikari: {
      active: number;
      idle: number;
      total: number;
      pending: number;
      max_pool_size: number;
    };
    encrypted_tables: number;
    disk_plaintext_files: number;
    vault_files: number;
    vault_encrypted_bytes: number;
    key_version: string;
    key_fingerprint: string;
    backup: {
      available: boolean;
      backup_count: number;
      latest_file: string | null;
      latest_size_kb: number;
      latest_at: string | null;
    };
  };
  redis: HqRedisTelemetry & { hit_ratio_pct: number };
  api_traffic: {
    total_requests: number;
    status_2xx: number;
    status_4xx: number;
    status_5xx: number;
    avg_latency_ms: number;
    max_latency_ms: number;
    req_per_min: number;
    error_rate_pct: number;
    recent_requests: Array<{
      method: string;
      path: string;
      status: number;
      cost_ms: number;
      trace_id: string;
      ts: string;
    }>;
  };
  fleet: {
    total_nodes: number;
    online_nodes: number;
    live_redis_online_nodes: number;
    offline_nodes: number;
    locked_nodes: number;
    strict_hmac_nodes: number;
    hybrid_nodes: number;
    total_online_seats: number;
    total_authorized_seats: number;
    seat_usage_pct: number;
    pending_commands: number;
    acked_commands: number;
    expiring_licenses: number;
    expired_licenses: number;
    active_rbac_users: number;
    total_audit_logs: number;
    nodes: HqMonitorFleetNode[];
  };
  alerts: HqMonitorAlert[];
  history: HqMonitorHistoryPoint[];
}

export interface HqLicenseApplication {
  application_id: string;
  server_serial: string;
  school_name: string;
  venue_name: string;
  org_type: string;
  region: string;
  country_code: string;
  contact_name: string;
  contact_phone: string;
  requested_license_type: 'perpetual' | 'subscription' | 'metered' | 'demo';
  requested_sku: 'EDU-H1' | 'EDU-S1' | 'EDU-Y1' | 'DEMO-KIT';
  requested_seats: number;
  requested_teachers: number;
  requested_packs: string[];
  client_version: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  org_id: string | null;
  issued_license_id: string | null;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

// ===== V2.1 Channel Billing & Official Payment Gateway Types =====

export interface HqBillingPolicyResp {
  ok: boolean;
  pricing: {
    policy_version: string;
    v21_annual_only_new_contracts: boolean;
    standard_annual_price_yuan: number;
    ordinary_partner_discount_bps: number;
    ordinary_partner_unit_price_yuan: number;
    ordinary_partner_list_margin_yuan: number;
    city_agent_discount_bps: number;
    city_agent_unit_price_yuan: number;
    city_agent_initial_prepayment_schools: number;
    city_agent_initial_prepayment_yuan: number;
    city_agent_direct_list_margin_yuan: number;
    city_agent_distribution_margin_yuan: number;
  };
  service_scope: {
    billing_cycle: string;
    default_sku: string;
    service_months: number;
    standard_student_seats: number;
    standard_teacher_accounts: number;
    base_curriculum_units: number;
    expansion_curriculum_units: number;
    online_training_per_semester: number;
  };
  governance: {
    registration_default_protection_days: number;
    registration_max_protection_days: number;
    city_agent_target_90d_schools: number;
    city_agent_target_180d_schools: number;
    city_agent_default_annual_target_schools: number;
    same_school_counted_once_per_year: boolean;
    prepayment_and_demo_excluded_from_quota: boolean;
  };
}

export interface HqChannelPartner {
  partner_id: string;
  partner_code: string;
  partner_name: string;
  partner_type: 'ordinary_partner' | 'city_exclusive_agent';
  status: 'active' | 'downgraded' | 'suspended' | 'expired';
  province?: string | null;
  city?: string | null;
  district?: string | null;
  authorization_scope: 'city_wide' | 'custom_districts';
  scope_description?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  discount_bps: number;
  discount_rate_label: string;
  unit_purchase_price_yuan: number;
  initial_prepayment_yuan: number;
  prepayment_balance_yuan: number;
  prepayment_deducted_total_yuan: number;
  prepayment_expire_at?: string | null;
  auth_start_date?: string | null;
  auth_end_date?: string | null;
  target_90d_schools: number;
  target_180d_schools: number;
  annual_target_schools: number;
  renewal_counts_toward_quota: boolean;
  downgraded_at?: string | null;
  downgrade_reason?: string | null;
  prior_rights_snapshot_json?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HqPrepaymentLedgerEntry {
  id: number;
  partner_id: string;
  entry_type: 'initial_prepayment' | 'topup' | 'order_deduct' | 'order_refund' | 'adjustment';
  delta_yuan: number;
  balance_before_yuan: number;
  balance_after_yuan: number;
  order_id?: string | null;
  school_code?: string | null;
  reference_no?: string | null;
  detail: string;
  actor: string;
  created_at: string;
}

export interface HqPartnerAssessment {
  assessment_year: string;
  direct_activated_schools: number;
  distribution_activated_schools: number;
  counted_quota_schools: number;
  counted_school_codes: string[];
  non_quota_activated_orders: number;
  renewal_counts_toward_quota: boolean;
  milestones: {
    target_90d_schools: number;
    achieved_90d_schools: number;
    status_90d: string;
    target_180d_schools: number;
    achieved_180d_schools: number;
    status_180d: string;
    annual_target_schools: number;
    achieved_annual_schools: number;
    status_annual: string;
    days_elapsed: number;
  };
  financials: {
    total_school_payment_yuan: number;
    total_yuanqee_settlement_yuan: number;
    total_prepayment_deducted_yuan: number;
    total_additional_payable_yuan: number;
    total_city_agent_margin_yuan: number;
    total_partner_margin_yuan: number;
    remaining_prepayment_yuan: number;
  };
}

export interface HqPartnerDetailResp {
  ok: boolean;
  partner: HqChannelPartner;
  prepayment_ledger: HqPrepaymentLedgerEntry[];
  assessment: HqPartnerAssessment;
}

export interface HqSchoolRegistration {
  registration_id: string;
  school_code: string;
  school_name: string;
  province?: string | null;
  city: string;
  district?: string | null;
  reporting_partner_id: string;
  reporting_partner_name?: string | null;
  city_agent_id?: string | null;
  city_agent_name?: string | null;
  upstream_supplier_type: 'yuanqee' | 'city_exclusive_agent';
  progress_summary?: string | null;
  extension_evidence?: string | null;
  status: 'pending' | 'approved' | 'extended' | 'expired_released' | 'converted' | 'rejected' | 'cancelled';
  reported_date: string;
  protection_start_date?: string | null;
  protection_end_date?: string | null;
  max_protection_end_date?: string | null;
  extension_count: number;
  days_remaining?: number | null;
  demo_license_id?: string | null;
  org_id?: string | null;
  reviewed_by?: string | null;
  review_note?: string | null;
  created_at: string;
}

export interface HqBillingOrder {
  order_id: string;
  contract_no?: string | null;
  business_type: 'new_sign' | 'renewal';
  deal_mode: 'non_exclusive_ordinary' | 'exclusive_direct' | 'exclusive_distribution' | 'yuanqee_direct';
  status: 'draft' | 'confirmed' | 'paid' | 'activated' | 'refunded' | 'voided';
  school_code: string;
  school_name: string;
  province?: string | null;
  city: string;
  district?: string | null;
  org_id?: string | null;
  registration_id?: string | null;
  reporting_partner_id?: string | null;
  reporting_partner_name?: string | null;
  signing_partner_id?: string | null;
  signing_partner_name?: string | null;
  city_agent_id?: string | null;
  city_agent_name?: string | null;
  upstream_supplier_type: string;
  renewal_owner_partner_id?: string | null;
  list_price_yuan: number;
  school_payment_yuan: number;
  partner_purchase_price_yuan: number;
  yuanqee_settlement_yuan: number;
  prepayment_deducted_yuan: number;
  additional_payable_yuan: number;
  prepayment_balance_after_yuan: number;
  city_agent_margin_yuan: number;
  partner_margin_yuan: number;
  payment_status: 'unpaid' | 'paid' | 'refunded';
  payment_voucher_ref?: string | null;
  paid_at?: string | null;
  invoice_title?: string | null;
  invoice_no?: string | null;
  student_seats: number;
  teacher_accounts: number;
  pack_ids: string[];
  license_id?: string | null;
  activated_at?: string | null;
  service_start_date?: string | null;
  service_end_date?: string | null;
  first_lesson_accepted_at?: string | null;
  acceptance_note?: string | null;
  assessment_city?: string | null;
  assessment_year?: string | null;
  counts_toward_quota: boolean;
  business_reviewed_by?: string | null;
  business_reviewed_at?: string | null;
  finance_reviewed_by?: string | null;
  finance_reviewed_at?: string | null;
  notes?: string | null;
  created_by: string;
  created_at: string;
}

export interface HqBillingSummaryResp {
  ok: boolean;
  kpis: {
    policy_version: string;
    active_city_agents: number;
    ordinary_partners: number;
    total_prepayment_pool_yuan: number;
    protected_registrations: number;
    registrations_expiring_7d: number;
    total_orders: number;
    paid_orders: number;
    activated_orders: number;
    upcoming_renewals_30d: number;
    total_school_payment_yuan: number;
    total_yuanqee_settlement_yuan: number;
    total_prepayment_deducted_yuan: number;
    total_additional_payable_yuan: number;
    total_city_agent_margin_yuan: number;
    total_partner_margin_yuan: number;
  };
  city_agent_assessments: Array<{
    partner_id: string;
    partner_name: string;
    city: string;
    assessment: HqPartnerAssessment;
  }>;
  upcoming_renewals: HqBillingOrder[];
}

export interface HqBillingQuoteResp {
  ok: boolean;
  quote: {
    deal_mode: string;
    upstream_supplier_type: string;
    signing_partner_name?: string | null;
    city_agent_name?: string | null;
    available_prepayment_yuan: number;
    list_price_yuan: number;
    school_payment_yuan: number;
    partner_purchase_price_yuan: number;
    yuanqee_settlement_yuan: number;
    prepayment_deducted_yuan: number;
    additional_payable_yuan: number;
    prepayment_balance_after_yuan: number;
    city_agent_margin_yuan: number;
    partner_margin_yuan: number;
  };
}

export interface HqSettlementSheetResp {
  ok: boolean;
  template: string;
  status: string;
  basic_info: Record<string, unknown>;
  settlement_info: Record<string, unknown>;
  delivery_and_assessment: Record<string, unknown>;
}

export interface HqPaymentChannelStatus {
  channel?: string;
  channels?: string[];
  display_name: string;
  sdk: string;
  enabled: boolean;
  configured: boolean;
  auth_mode?: string;
  sign_type?: string;
  account_name?: string;
  bank_name?: string;
  account_number_masked?: string;
}

export interface HqPaymentChannelsResp {
  ok: boolean;
  architecture: string;
  default_expire_minutes: number;
  channels: HqPaymentChannelStatus[];
}

export interface HqPaymentBankInstructions {
  account_name: string;
  bank_name: string;
  account_number: string;
  bank_branch_code?: string;
  amount_yuan: number;
  remittance_memo_code: string;
  instruction: string;
}

export interface HqPaymentTransaction {
  payment_id: string;
  out_trade_no: string;
  business_purpose: 'order_settlement' | 'partner_prepayment_topup';
  order_id?: string | null;
  partner_id?: string | null;
  school_code?: string | null;
  channel: 'wechat_native' | 'alipay_page' | 'alipay_precreate' | 'bank_transfer';
  provider_trade_no?: string | null;
  amount_yuan: number;
  currency: string;
  subject: string;
  status: 'pending' | 'succeeded' | 'failed' | 'closed' | 'refunded';
  pay_url?: string | null;
  code_url?: string | null;
  form_html?: string | null;
  bank_memo_code?: string | null;
  bank_instructions?: HqPaymentBankInstructions | null;
  bank_voucher_ref?: string | null;
  payer_account?: string | null;
  expire_at?: string | null;
  paid_at?: string | null;
  notify_verified: boolean;
  failure_reason?: string | null;
  created_by: string;
  created_at: string;
}

export interface HqPaymentReconciliation {
  reconcile_id: string;
  bill_date: string;
  channel: string;
  local_paid_count: number;
  local_paid_yuan: number;
  local_refund_count: number;
  local_refund_yuan: number;
  channel_paid_count: number;
  channel_paid_yuan: number;
  channel_refund_count: number;
  channel_refund_yuan: number;
  discrepancy_count: number;
  status: 'matched' | 'mismatch' | 'pending_channel_bill';
  discrepancies_json?: string | null;
  generated_by: string;
  updated_at: string;
}

export interface HqFinanceOverviewResp {
  ok: boolean;
  kpis: {
    total_contract_yuan: number;
    total_yuanqee_settled_yuan: number;
    total_cash_in_yuan: number;
    total_refunded_yuan: number;
    net_cash_flow_yuan: number;
    prepayment_pool_yuan: number;
    prepayment_deducted_yuan: number;
    ar_unpaid_count: number;
    ar_unpaid_yuan: number;
    ar_0_7d_yuan: number;
    ar_8_30d_yuan: number;
    ar_over_30d_yuan: number;
    issued_invoice_count: number;
    issued_invoice_yuan: number;
    issued_net_revenue_yuan: number;
    issued_output_tax_yuan: number;
    pending_invoice_count: number;
    pending_invoice_yuan: number;
  };
  channel_breakdown: Array<{
    channel: string;
    count: number;
    amount_yuan: number;
    share_pct: number;
  }>;
  monthly_trend: Array<{
    month: string;
    order_count: number;
    contract_yuan: number;
    yuanqee_settled_yuan: number;
    cash_in_yuan: number;
    refund_yuan: number;
    invoiced_yuan: number;
  }>;
  accounts_receivable: Array<{
    order_id: string;
    contract_no?: string | null;
    school_code: string;
    school_name: string;
    city: string;
    deal_mode: string;
    signing_partner_name: string;
    yuanqee_settlement_yuan: number;
    additional_payable_yuan: number;
    days_outstanding: number;
    aging_bucket: '0_7d' | '8_30d' | 'over_30d';
    created_at: string;
  }>;
}

export interface HqFinanceInvoice {
  invoice_id: string;
  order_id?: string | null;
  payment_id?: string | null;
  partner_id?: string | null;
  school_code?: string | null;
  invoice_type: 'vat_normal' | 'vat_special';
  buyer_title: string;
  buyer_tax_no?: string | null;
  buyer_bank_info?: string | null;
  buyer_address_phone?: string | null;
  buyer_email?: string | null;
  amount_fen: number;
  amount_yuan: number;
  tax_rate_bps: number;
  tax_rate_pct: number;
  net_amount_yuan: number;
  tax_amount_yuan: number;
  status: 'requested' | 'issued' | 'red_reversed' | 'rejected';
  invoice_code?: string | null;
  invoice_no?: string | null;
  pdf_url?: string | null;
  issued_by?: string | null;
  issued_at?: string | null;
  red_reason?: string | null;
  red_at?: string | null;
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface HqChannelConfigsResp {
  ok: boolean;
  hot_reload_revision: number;
  wechat_v3: {
    enabled: boolean;
    configured: boolean;
    mch_id: string;
    app_id: string;
    mch_serial_no: string;
    auth_mode: 'public_key' | 'auto_cert';
    public_key_id: string;
    private_key_configured: boolean;
    private_key_path: string;
    api_v3_key_configured: boolean;
    api_v3_key_masked: string;
    public_key_configured: boolean;
    public_key_path: string;
    notify_url: string;
    refund_notify_url: string;
    source: string;
    updated_by?: string | null;
    updated_at?: string | null;
  };
  alipay: {
    enabled: boolean;
    configured: boolean;
    app_id: string;
    seller_id: string;
    gateway_url: string;
    sign_type: 'RSA2' | 'RSA';
    private_key_configured: boolean;
    alipay_public_key_configured: boolean;
    notify_url: string;
    return_url: string;
    source: string;
    updated_by?: string | null;
    updated_at?: string | null;
  };
  bank_transfer: {
    enabled: boolean;
    configured: boolean;
    account_name: string;
    bank_name: string;
    account_number: string;
    bank_branch_code: string;
    expire_hours: number;
    source: string;
    updated_by?: string | null;
    updated_at?: string | null;
  };
  finance_policy: {
    seller_company_name: string;
    seller_tax_no: string;
    seller_address_phone: string;
    default_invoice_type: 'vat_normal' | 'vat_special';
    default_tax_rate_bps: number;
    default_payment_expire_minutes: number;
    v21_annual_only_new_contracts: boolean;
    public_webhook_base_url: string;
    source: string;
    updated_by?: string | null;
    updated_at?: string | null;
  };
}

export interface HqChannelConfigTestResp {
  ok: boolean;
  channel_group: string;
  passed: boolean;
  summary: string;
  checks: Array<{
    name: string;
    ok: boolean;
    message: string;
  }>;
}

export interface HqTenantIsolationStatus {
  isolation_mode: string;
  postgresql_rls_active: boolean;
  rls_protected_tables: number;
  total_tenant_scoped_tables: number;
  rls_session_variable: string;
  redis_cache_namespaced: boolean;
}

export interface HqTenantRecord {
  tenant_id: string;
  tenant_code: string;
  tenant_name: string;
  tenant_type: 'platform' | 'city_agent' | 'edu_bureau' | 'oem_brand';
  status: 'active' | 'suspended' | 'archived';
  linked_partner_id?: string | null;
  linked_partner_name?: string | null;
  brand_name: string;
  brand_subtitle?: string | null;
  brand_logo_url?: string | null;
  brand_primary_color: string;
  province?: string | null;
  city?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  max_orgs: number;
  max_student_seats: number;
  max_admin_users: number;
  allow_custom_payment_channels: boolean;
  fallback_to_platform_payment: boolean;
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  usage?: {
    orgs: number;
    online_orgs?: number;
    student_seats: number;
    admin_users: number;
    orders?: number;
    cash_in_yuan?: number;
  };
}

export interface HqLinkedPartnerSummary {
  partner_id: string;
  partner_code: string;
  partner_name: string;
  partner_type: 'ordinary_partner' | 'city_exclusive_agent' | string;
  status: string;
  province?: string | null;
  city?: string | null;
  discount_bps: number;
  unit_purchase_price_yuan: number;
  initial_prepayment_yuan: number;
  prepayment_balance_yuan: number;
  prepayment_deducted_total_yuan: number;
  prepayment_expire_at?: string | null;
  auth_start_date?: string | null;
  auth_end_date?: string | null;
  target_90d_schools: number;
  target_180d_schools: number;
  annual_target_schools: number;
  assessment_year: string;
  qualified_annual_schools: number;
  recent_ledger: Array<{
    id: number;
    entry_type: string;
    delta_yuan: number;
    balance_after_yuan: number;
    order_id?: string | null;
    school_code?: string | null;
    detail: string;
    created_at: string;
  }>;
}

export interface HqRenewalDueItem {
  org_id: string;
  org_code?: string | null;
  school_code?: string | null;
  school_name: string;
  venue_name: string;
  region?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  network_status: string;
  server_serial: string;
  license_id: string;
  license_type: string;
  sku: string;
  student_seats: number;
  expire_at: string;
  days_remaining: number;
  alert_level: 'expired' | 'urgent' | 'warning' | 'upcoming' | 'ok' | string;
  message?: string | null;
}

export interface HqRenewalsDueResp {
  ok: boolean;
  within_days: number;
  counts: {
    total: number;
    expired: number;
    urgent_7d: number;
    soon_15d: number;
    upcoming_30d: number;
  };
  items: HqRenewalDueItem[];
}

export interface HqCurrentWorkspaceResp {
  ok: boolean;
  platform_scope: boolean;
  global_view: boolean;
  active_tenant_id: string;
  home_tenant_id: string;
  active_tenant: HqTenantRecord;
  linked_partner_summary?: HqLinkedPartnerSummary | null;
  isolation: HqTenantIsolationStatus;
  available_tenants: Array<{
    tenant_id: string;
    tenant_code: string;
    tenant_name: string;
    tenant_type: 'platform' | 'city_agent' | 'edu_bureau' | 'oem_brand';
    status: string;
    brand_name: string;
    brand_subtitle?: string | null;
    brand_primary_color?: string;
  }>;
}

export interface HqTenantListResp {
  ok: boolean;
  kpis: {
    total_tenants: number;
    active_tenants: number;
    suspended_tenants: number;
    total_orgs: number;
    total_admins: number;
  };
  isolation: HqTenantIsolationStatus;
  tenants: HqTenantRecord[];
}

export interface HqTenantAdminUser {
  uid: string;
  tenant_id: string;
  platform_scope: boolean;
  username: string;
  display_name: string;
  role: string;
  role_label: string;
  active: boolean;
  mfa_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export type HqTab = 'overview' | 'monitor' | 'analytics' | 'billing' | 'tenants' | 'orgs' | 'licenses' | 'control' | 'vouchers' | 'teachers' | 'packs' | 'vault' | 'logs';
