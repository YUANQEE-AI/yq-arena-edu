import type { LicenseType } from '@yq-edu/shared';

type AdminTab = 'license' | 'teachers' | 'seats' | 'packs' | 'backup' | 'data' | 'logs';

interface LicenseStatusResp {
  runtime_mode?: 'production' | 'demo';
  server_serial: string;
  school_name: string;
  venue_name: string;
  network_address: string;
  server_version: string;
  runtime_version: string;
  client_version: string;
  curriculum_version_label: string;
  setup_completed: boolean;
  lab_seat_claim_mode?: boolean;
  seat_capacity?: number;
  service_expired: boolean;
  online_seats: number;
  active_teacher_accounts: number;
  last_backup_at: string | null;
  last_backup_status: string | null;
  remote_support: { enabled: boolean; expires_at: string | null; purpose: string | null };
  sample_packages: string[];
  license_eval?: {
    license_type: LicenseType;
    sku: string;
    expire_at: string | null;
    expired: boolean;
    service_expired: boolean;
    days_until_expiry: number | null;
    expiring_soon: boolean;
    watermark_text: string | null;
    meter_enabled: boolean;
    country_code: string;
    locale: 'zh-CN' | 'en-US';
  };
  metering?: {
    balance: number;
    total_recharged: number;
    total_consumed: number;
    security_locked: boolean;
    security_reason: string | null;
    vouchers: Array<{ voucher_id: string; points: number; tier_label: string | null; imported_at: string; actor: string }>;
    ledger: Array<{
      id: number;
      entry_type: string;
      delta_points: number;
      balance_after: number;
      billing_mode: string | null;
      detail: string;
      created_at: string;
    }>;
  };
  license: {
    license_id: string;
    school_name: string;
    venue_name: string;
    server_serial: string;
    tier_label: string;
    modes: string[];
    student_seats: number;
    teacher_accounts: number;
    packs: Array<{ pack_id: string; version: string; name?: string }>;
    service_start_date: string;
    service_end_date: string;
    issued_at: string;
    license_type?: LicenseType;
    sku?: string;
    expire_at?: string | null;
    watermark_text?: string | null;
    meter_enabled?: boolean;
    country_code?: string;
    locale?: 'zh-CN' | 'en-US';
  } | null;
}

export interface TeacherAccountRow {
  uid: string;
  username: string;
  display_name: string;
  active: number;
  created_at: string;
}

export interface SeatRegistryRow {
  seat_no: number;
  ip_address: string | null;
  mac_address: string | null;
  device_token: string | null;
  binding_source: string;
  label: string;
  client_version: string | null;
  cache_synced: boolean;
  agent_online?: boolean;
  version_mismatch: boolean;
}

export interface CatalogPackRow {
  pack_id: string;
  name: string;
  type: string;
  version: string;
  description: string;
  unit_count: number;
  authorized: boolean;
  installed: boolean;
  status: string;
}

export interface BackupRow {
  backup_id: string;
  filename: string;
  size_bytes: number;
  kind: string;
  status: string;
  created_at: string;
}

export interface StudentSearchRow {
  student_no: string;
  name: string;
  class_name: string;
  semester: string;
}

export interface AuditLogRow {
  id: number;
  actor: string;
  role: string;
  action: string;
  detail: string;
  created_at: string;
}

export interface RemoteSupportLogRow {
  id: number;
  action: string;
  actor: string;
  purpose: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface CloudConfigSummary {
  default_hq_api_url: string;
  hq_api_url: string;
  hq_sync_enabled: boolean;
  has_device_secret: boolean;
  device_secret_hint: string | null;
  has_hq_public_key: boolean;
  roster_requires_hmac?: boolean;
  source: 'db' | 'env' | 'none';
  cloud_policy: {
    hq_connected: boolean;
    registered: boolean;
    locked: boolean;
    lock_reason: string | null;
    announcement: string | null;
    renewal_alert?: {
      level?: string;
      days_remaining?: number;
      expire_at?: string;
      message?: string | null;
    } | null;
    synced_at: string | null;
    roster_requires_hmac?: boolean;
    last_command_ack: { command_id: string; command_type: string; acked_at: string; message: string } | null;
  };
}

export interface AdminBanner {
  text: string;
  tone: 'ok' | 'err' | 'warn';
}

export type { AdminTab, LicenseStatusResp };
