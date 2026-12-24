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

export type HqTab = 'overview' | 'monitor' | 'analytics' | 'orgs' | 'licenses' | 'control' | 'vouchers' | 'teachers' | 'packs' | 'vault' | 'logs';
