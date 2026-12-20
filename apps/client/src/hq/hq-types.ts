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

export type HqTab = 'overview' | 'orgs' | 'licenses' | 'control' | 'vouchers' | 'teachers' | 'packs' | 'vault' | 'logs';
