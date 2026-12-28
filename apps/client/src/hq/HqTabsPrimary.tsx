import React, { useDeferredValue } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Coins,
  Download,
  Edit3,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { StatusPill } from '../components/AppChrome';
import { downloadHqFile } from './hq-api';
import type {
  HqCurrentWorkspaceResp,
  HqLicense,
  HqLicenseApplication,
  HqOrganization,
  HqOverviewResp,
  HqRenewalDueItem,
  HqRenewalsDueResp,
  HqTab,
} from './hq-types';

export const ORG_TYPE_LABELS: Record<string, string> = {
  primary_school: '小学',
  secondary_school: '初高中',
  vocational: '职教 / 技校',
  study_center: '研学 / 科创中心',
  bureau: '区县教育局',
};

export const SKU_LABELS: Record<string, { label: string; tone: 'blue' | 'green' | 'orange' | 'neutral' }> = {
  'EDU-H1': { label: '买断版 EDU-H1', tone: 'blue' },
  'EDU-S1': { label: '年租订阅 EDU-S1', tone: 'green' },
  'EDU-Y1': { label: '计次点卡 EDU-Y1', tone: 'orange' },
  'DEMO-KIT': { label: '试点评估 DEMO-KIT', tone: 'neutral' },
};

export function licenseStatusBadge(evalStatus?: string) {
  switch (evalStatus) {
    case 'active':
      return <StatusPill tone="green">生效中</StatusPill>;
    case 'expiring':
      return <StatusPill tone="orange">即将到期</StatusPill>;
    case 'expired':
      return <StatusPill tone="red">已到期</StatusPill>;
    case 'revoked':
      return <StatusPill tone="red">已吊销</StatusPill>;
    default:
      return <StatusPill tone="neutral">未授权</StatusPill>;
  }
}

export interface HqPrimaryTabsProps {
  tab: HqTab;
  overview: HqOverviewResp | null;
  orgs: HqOrganization[];
  licenses: HqLicense[];
  licenseApplications: HqLicenseApplication[];
  renewalsDue?: HqRenewalsDueResp | null;
  isPlatformScope?: boolean;
  availableTenants?: HqCurrentWorkspaceResp['available_tenants'];
  onAssignOrgToTenant?: (org: HqOrganization, targetTenantId: string) => void;
  onAssignAppToTenant?: (app: HqLicenseApplication, targetTenantId: string) => void;
  onCreateRenewalOrder?: (item: HqRenewalDueItem) => void;
  orgSearch: string;
  setOrgSearch: (v: string) => void;
  orgStatusFilter: string;
  setOrgStatusFilter: (v: string) => void;
  licTypeFilter: string;
  setLicTypeFilter: (v: string) => void;
  licOrgFilter: string;
  setLicOrgFilter: (v: string) => void;
  showLicHistory: boolean;
  setShowLicHistory: (v: boolean) => void;
  onRefresh: () => void;
  onSwitchTab: (tab: HqTab) => void;
  onOpenNewOrg: () => void;
  onEditOrg: (org: HqOrganization) => void;
  onToggleOrgStatus: (org: HqOrganization) => void;
  onOpenIssueLicense: (orgId?: string) => void;
  onOpenRenewLicense: (lic: HqLicense) => void;
  onRevokeLicense: (lic: HqLicense) => void;
  onRestoreLicense: (lic: HqLicense) => void;
  onApproveApplication: (app: HqLicenseApplication) => void;
  onRejectApplication: (app: HqLicenseApplication) => void;
  onJumpTeachers: (orgId: string) => void;
  onOpenIssueVoucher: (orgId?: string) => void;
  onRotateDeviceSecret: (org: HqOrganization) => void;
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
}

export const HqTabsPrimary: React.FC<HqPrimaryTabsProps> = ({
  tab,
  overview,
  orgs,
  licenses,
  licenseApplications,
  renewalsDue,
  isPlatformScope = false,
  availableTenants = [],
  onAssignOrgToTenant,
  onAssignAppToTenant,
  onCreateRenewalOrder,
  orgSearch,
  setOrgSearch,
  orgStatusFilter,
  setOrgStatusFilter,
  licTypeFilter,
  setLicTypeFilter,
  licOrgFilter,
  setLicOrgFilter,
  showLicHistory,
  setShowLicHistory,
  onRefresh,
  onSwitchTab,
  onOpenNewOrg,
  onEditOrg,
  onToggleOrgStatus,
  onOpenIssueLicense,
  onOpenRenewLicense,
  onRevokeLicense,
  onRestoreLicense,
  onApproveApplication,
  onRejectApplication,
  onJumpTeachers,
  onOpenIssueVoucher,
  onRotateDeviceSecret,
  onNotify,
  onAuthErr,
}) => {
  const deferredOrgSearch = useDeferredValue(orgSearch);

  if (tab === 'overview' && overview) {
    const k = overview.kpis;
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-[#0F172A]">授权总览</h1>
          </div>
          <div className="yq-btn-group">
            <button type="button" onClick={onRefresh} className="yq-btn-secondary">
              <RefreshCw className="h-4 w-4" />
              刷新大盘
            </button>
            <button type="button" onClick={onOpenNewOrg} className="yq-btn-secondary">
              <Building2 className="h-4 w-4 text-[#0E3386]" />
              新增合作单位
            </button>
            <button type="button" onClick={() => onOpenIssueLicense()} className="yq-btn-primary">
              <KeyRound className="h-4 w-4" />
              签发新授权
            </button>
          </div>
        </div>

        {/* 核心 KPI 指标卡 */}
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="yq-panel p-5">
            <div className="flex items-center justify-between text-xs font-bold text-[#64748B]">
              <span>联网合作单位</span>
              <Building2 className="h-4 w-4 text-[#0E3386]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-black tabular-nums text-[#0F172A]">{k.total_orgs}</span>
              <span className="text-xs font-semibold text-[#1D5C3B]">
                在线 {k.online_orgs} 所 · 正常 {k.active_orgs} 所
              </span>
            </div>
          </div>

          <div className="yq-panel p-5">
            <div className="flex items-center justify-between text-xs font-bold text-[#64748B]">
              <span>全平台授权总席位</span>
              <ShieldCheck className="h-4 w-4 text-[#1D5C3B]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-black tabular-nums text-[#0E3386]">{k.total_authorized_seats}</span>
              <span className="text-xs font-semibold text-[#475569]">当前在线实训 {k.total_online_seats} 席</span>
            </div>
          </div>

          <div className="yq-panel p-5">
            <div className="flex items-center justify-between text-xs font-bold text-[#64748B]">
              <span>各校教师 / 课程包</span>
              <Users className="h-4 w-4 text-[#EA5B18]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-black tabular-nums text-[#0F172A]">{k.total_teachers}</span>
              <span className="text-xs font-semibold text-[#475569]">位教师 · {k.total_packs} 套已发布课程包</span>
            </div>
          </div>

          <div className="yq-panel p-5">
            <div className="flex items-center justify-between text-xs font-bold text-[#64748B]">
              <span>计次点卡总余额 / 预警</span>
              <Coins className="h-4 w-4 text-[#EA5B18]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-black tabular-nums text-[#0F172A]">{k.total_point_balance}</span>
              <span className={`text-xs font-bold ${k.expiring_licenses + k.expired_or_revoked_licenses > 0 ? 'text-[#EA5B18]' : 'text-[#1D5C3B]'}`}>
                {k.expiring_licenses} 临期 · {k.expired_or_revoked_licenses} 异常
              </span>
            </div>
          </div>
        </div>

        {/* 到期续费预警中心（30 / 15 / 7 天） */}
        {renewalsDue && renewalsDue.counts.total > 0 && (
          <div className="rounded-2xl border border-[#F4C4AC] bg-[#FFF8F3] p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#EA5B18]" />
                <span className="text-sm font-black text-[#9A3412]">
                  授权到期续费预警中心（{renewalsDue.within_days} 天内共 {renewalsDue.counts.total} 校）
                </span>
                {renewalsDue.counts.expired > 0 && (
                  <StatusPill tone="red">已到期 {renewalsDue.counts.expired}</StatusPill>
                )}
                {renewalsDue.counts.urgent_7d > 0 && (
                  <StatusPill tone="orange">7天紧急 {renewalsDue.counts.urgent_7d}</StatusPill>
                )}
                {renewalsDue.counts.soon_15d > 0 && (
                  <StatusPill tone="orange">15天临期 {renewalsDue.counts.soon_15d}</StatusPill>
                )}
                {renewalsDue.counts.upcoming_30d > 0 && (
                  <StatusPill tone="blue">30天预警 {renewalsDue.counts.upcoming_30d}</StatusPill>
                )}
              </div>
              <button
                type="button"
                onClick={() => onSwitchTab('billing')}
                className="rounded-lg bg-[#EA5B18] px-3 py-1 text-xs font-bold text-white hover:bg-[#d14c0f] cursor-pointer"
              >
                前往财务发起续费订单 →
              </button>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {renewalsDue.items.slice(0, 6).map((item) => (
                <div
                  key={item.license_id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2.5 text-xs ring-1 ring-[#F4D9A6]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[#0F172A]">{item.school_name}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                      到期 {item.expire_at} · {item.days_remaining <= 0 ? '已过期' : `剩 ${item.days_remaining} 天`}
                    </div>
                    {item.contact_phone && (
                      <div className="text-[10px] text-[#475569]">
                        {item.contact_name || '联系人'} {item.contact_phone}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    {onCreateRenewalOrder && (
                      <button
                        type="button"
                        onClick={() => onCreateRenewalOrder(item)}
                        className="rounded-lg bg-[#EA5B18] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#d14c0f] cursor-pointer"
                      >
                        建续费单
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenIssueLicense(item.org_id)}
                      className="rounded-lg bg-[#EAEFFA] px-2.5 py-1 text-[11px] font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                    >
                      直接续期
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 四模式授权分布 + 风险预警 */}
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="yq-panel p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-black text-[#0F172A]">四大商业授权模式分布</h2>
                <button
                  type="button"
                  onClick={() => onSwitchTab('licenses')}
                  className="text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                >
                  管理全部授权 →
                </button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-4">
                {(['EDU-H1', 'EDU-S1', 'EDU-Y1', 'DEMO-KIT'] as const).map((sku) => {
                  const meta = SKU_LABELS[sku];
                  const count = overview.sku_breakdown[sku] ?? 0;
                  return (
                    <div key={sku} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                      <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                      <div className="mt-2.5 text-2xl font-black tabular-nums text-[#0F172A]">
                        {count} <span className="text-xs font-semibold text-[#64748B]">所单位</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="yq-panel overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
                <h2 className="text-base font-black text-[#0F172A]">联网学校实时心跳看板</h2>
                <button
                  type="button"
                  onClick={() => onSwitchTab('orgs')}
                  className="text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                >
                  进入单位管理 →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#EFF3F8] text-xs font-bold text-[#475569]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">合作单位 / 场地</th>
                      <th scope="col" className="px-4 py-2.5">设备序列号</th>
                      <th scope="col" className="px-4 py-2.5">授权模式</th>
                      <th scope="col" className="px-4 py-2.5">在线席位</th>
                      <th scope="col" className="px-4 py-2.5">联网状态</th>
                      <th scope="col" className="px-4 py-2.5">授权状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {overview.organizations.map((org) => {
                      const lic = org.current_license;
                      const skuInfo = lic ? SKU_LABELS[lic.sku] : null;
                      return (
                        <tr key={org.org_id} className="hover:bg-[#F8FAFC]">
                          <td className="px-4 py-3">
                            <div className="font-bold text-[#0F172A]">{org.school_name}</div>
                            <div className="text-xs text-[#64748B]">
                              {org.region} · {org.venue_name}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-[#334155]">
                            {org.server_serial}
                          </td>
                          <td className="px-4 py-3">
                            {skuInfo ? <StatusPill tone={skuInfo.tone}>{skuInfo.label}</StatusPill> : <StatusPill tone="neutral">未签发</StatusPill>}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                            {org.online_seats} / {lic?.student_seats ?? 0}
                          </td>
                          <td className="px-4 py-3">
                            {org.network_status === 'online' ? (
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1D5C3B]">
                                <Wifi className="h-3.5 w-3.5" />
                                在线
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#64748B]">
                                <WifiOff className="h-3.5 w-3.5" />
                                离线
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">{licenseStatusBadge(lic?.eval.effective_status)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="space-y-4 lg:col-span-4">
            <div className="yq-panel p-5">
              <div className="flex items-center gap-2 text-base font-black text-[#0F172A]">
                <AlertTriangle className="h-4.5 w-4.5 text-[#EA5B18]" />
                到期与异常预警
              </div>
              <div className="mt-3 space-y-2.5">
                {overview.alerts.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-xl border border-[#B6DFC7] bg-[#E9F5EE] p-3 text-xs font-bold text-[#1D5C3B]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    全部合作单位授权均处于正常有效期
                  </div>
                ) : (
                  overview.alerts.map((a, idx) => (
                    <div
                      key={`${a.org_id}-${idx}`}
                      className={`rounded-xl border p-3 text-xs ${
                        a.level === 'danger'
                          ? 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
                          : 'border-[#F4C4AC] bg-[#FFF3EC] text-[#9A3412]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-extrabold">
                        <span className="truncate">{a.school_name}</span>
                        <span className="shrink-0 font-mono">{a.sku}</span>
                      </div>
                      <div className="mt-1 font-medium">{a.message}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="yq-panel p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-black text-[#0F172A]">近期操作审计</h2>
                <button
                  type="button"
                  onClick={() => onSwitchTab('logs')}
                  className="text-xs font-bold text-[#0E3386] hover:text-[#EA5B18] cursor-pointer"
                >
                  全部日志 →
                </button>
              </div>
              <div className="mt-3 space-y-2">
                {overview.recent_logs.slice(0, 7).map((l) => (
                  <div key={l.logId} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold text-[#0F172A]">{l.schoolName || '总部平台'}</span>
                      <span className="shrink-0 font-mono text-[11px] text-[#64748B]">
                        {l.createdAt.slice(5, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-[#475569]">{l.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (tab === 'orgs') {
    const filtered = orgs.filter((o) => {
      const okStatus = orgStatusFilter === 'all' || o.status === orgStatusFilter;
      const kw = deferredOrgSearch.trim().toLowerCase();
      const okKw =
        !kw ||
        o.school_name.toLowerCase().includes(kw) ||
        o.org_code.toLowerCase().includes(kw) ||
        o.server_serial.toLowerCase().includes(kw) ||
        o.region.toLowerCase().includes(kw);
      return okStatus && okKw;
    });

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">单位管理</h1>
          </div>
          <button type="button" onClick={onOpenNewOrg} className="yq-btn-primary">
            <Plus className="h-4 w-4" />
            新建合作单位
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
          <div className="relative min-w-[260px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
            <input
              value={orgSearch}
              onChange={(e) => setOrgSearch(e.target.value)}
              placeholder="搜索学校名称、单位编码、设备序列号或地区…"
              className="h-9 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', '全部单位'],
                ['active', '正常服务'],
                ['suspended', '已暂停'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setOrgStatusFilter(k)}
                className={`yq-seg yq-btn-sm ${orgStatusFilter === k ? 'yq-seg-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((org, orgIdx) => {
            const lic = org.current_license;
            const skuMeta = lic ? SKU_LABELS[lic.sku] : null;
            const suspended = org.status === 'suspended';
            return (
              <div
                key={org.org_id}
                className={`${orgIdx >= 6 ? 'yq-defer-card ' : ''}yq-panel flex flex-col justify-between p-5 ${suspended ? 'border-[#F5BDBD] bg-[#FFF8F8]' : ''}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-lg font-black text-[#0F172A]">{org.school_name}</h2>
                        <StatusPill tone={suspended ? 'red' : 'green'}>
                          {suspended ? '已暂停服务' : '正常服务'}
                        </StatusPill>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                        <span className="font-mono font-bold text-[#334155]">{org.org_code}</span>
                        <span>·</span>
                        <span>{ORG_TYPE_LABELS[org.org_type] ?? org.org_type}</span>
                        <span>·</span>
                        <span>{org.region}</span>
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                        org.network_status === 'online'
                          ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                          : 'bg-[#EFF3F8] text-[#64748B]'
                      }`}
                    >
                      {org.network_status === 'online' ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                      {org.network_status === 'online' ? '在线' : '离线'}
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                    <div>
                      <span className="text-[#64748B]">绑定序列号：</span>
                      <span className="font-mono font-bold text-[#0F172A]">{org.server_serial}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B]">教学场地：</span>
                      <span className="font-semibold text-[#0F172A]">{org.venue_name}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B]">当前授权：</span>
                      {skuMeta ? (
                        <span className="font-bold text-[#0E3386]">{skuMeta.label}</span>
                      ) : (
                        <span className="font-bold text-[#EA5B18]">未授权</span>
                      )}
                    </div>
                    <div>
                      <span className="text-[#64748B]">席位 / 教师：</span>
                      <span className="font-bold tabular-nums text-[#0F172A]">
                        {lic?.student_seats ?? 0} 席 · {org.active_teachers}/{lic?.teacher_accounts ?? 0} 师
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B]">负责人：</span>
                      <span className="font-semibold text-[#334155]">
                        {org.contact_name || '—'} {org.contact_phone ? `(${org.contact_phone})` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B]">点卡余额：</span>
                      <span className="font-mono font-bold text-[#0E3386]">{org.point_balance} 点</span>
                    </div>
                  </div>
                  {org.notes && <p className="mt-2.5 text-xs text-[#475569]">{org.notes}</p>}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3.5">
                  <div className="yq-btn-group">
                    <button
                      type="button"
                      onClick={() => onOpenIssueLicense(org.org_id)}
                      className="yq-btn-primary yq-btn-sm"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      签发/重签授权
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpTeachers(org.org_id)}
                      className="yq-btn-secondary yq-btn-sm"
                    >
                      <Users className="h-3.5 w-3.5" />
                      教师账号
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenIssueVoucher(org.org_id)}
                      className="yq-btn-secondary yq-btn-sm"
                    >
                      <Coins className="h-3.5 w-3.5" />
                      充值点卡
                    </button>
                    <button
                      type="button"
                      onClick={() => onRotateDeviceSecret(org)}
                      className="yq-btn-secondary yq-btn-sm"
                      title="轮换该校端设备 HMAC 防伪密钥"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-[#0E3386]" />
                      轮换设备密钥
                    </button>
                    {isPlatformScope && availableTenants.length > 1 && onAssignOrgToTenant && (
                      <select
                        aria-label={`划转 ${org.school_name} 到指定子租户`}
                        defaultValue=""
                        onChange={(e) => {
                          const targetTid = e.target.value;
                          e.target.value = '';
                          if (targetTid) onAssignOrgToTenant(org, targetTid);
                        }}
                        className="h-[30px] rounded-lg border border-[#C5D6F5] bg-[#EAEFFA]/60 px-2 text-xs font-bold text-[#0E3386] outline-none cursor-pointer"
                      >
                        <option value="">划转至子租户…</option>
                        {availableTenants
                          .filter((t) => t.status === 'active')
                          .map((t) => (
                            <option key={t.tenant_id} value={t.tenant_id}>
                              → {t.tenant_name} ({t.tenant_code})
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onEditOrg(org)}
                      className="yq-btn-tertiary yq-btn-sm"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleOrgStatus(org)}
                      className={`yq-btn-sm inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-bold cursor-pointer ${
                        suspended
                          ? 'bg-[#E9F5EE] text-[#1D5C3B] hover:bg-[#d5eedf]'
                          : 'bg-[#FEECEB] text-[#B91C1C] hover:bg-[#fddad8]'
                      }`}
                    >
                      {suspended ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
                      {suspended ? '恢复' : '暂停'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-[#CBD5E1] bg-white/60 p-10 text-center text-sm text-[#64748B]">
              没有匹配的合作单位记录，请调整筛选条件或点击右上角新建合作单位
            </div>
          )}
        </div>
      </div>
    );
  }

  if (tab === 'licenses') {
    const filtered = licenses.filter((l) => {
      if (!showLicHistory && !l.is_current) return false;
      if (licTypeFilter !== 'all' && l.license_type !== licTypeFilter) return false;
      if (licOrgFilter !== 'all' && l.org_id !== licOrgFilter) return false;
      return true;
    });

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-[#0F172A]">授权管理</h1>
          </div>
          <button type="button" onClick={() => onOpenIssueLicense()} className="yq-btn-primary">
            <Plus className="h-4 w-4" />
            签发新授权
          </button>
        </div>

        {licenseApplications.length > 0 && (
          <div className="yq-panel overflow-hidden" data-testid="hq-license-applications-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#0E3386]" />
                <span className="text-sm font-black text-[#0F172A]">校端序列号许可申请审批</span>
                {licenseApplications.some((a) => a.status === 'pending') && (
                  <StatusPill tone="orange">
                    待审核 {licenseApplications.filter((a) => a.status === 'pending').length} 条
                  </StatusPill>
                )}
              </div>
              <button
                type="button"
                onClick={onRefresh}
                className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                刷新申请
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#EFF3F8] text-xs font-bold text-[#475569]">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">单号 / 序列号</th>
                    <th scope="col" className="px-4 py-2.5">学校 / 场地 / 联系人</th>
                    <th scope="col" className="px-4 py-2.5">申请规格与课程包</th>
                    <th scope="col" className="px-4 py-2.5">提交时间</th>
                    <th scope="col" className="px-4 py-2.5">状态</th>
                    <th scope="col" className="px-4 py-2.5 text-right">审批操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {licenseApplications.map((app) => {
                    const skuMeta = SKU_LABELS[app.requested_sku] ?? SKU_LABELS['EDU-H1'];
                    return (
                      <tr key={app.application_id} className={app.status === 'pending' ? 'bg-[#FFFBF7]' : 'hover:bg-[#F8FAFC]'}>
                        <td className="px-4 py-3">
                          <div className="font-mono text-xs font-black text-[#0F172A]">{app.application_id}</div>
                          <div className="mt-0.5 font-mono text-xs font-semibold text-[#0E3386]">{app.server_serial}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#0F172A]">{app.school_name}</div>
                          <div className="text-xs text-[#64748B]">
                            {app.region} · {app.venue_name}
                            {app.contact_name ? ` · ${app.contact_name}` : ''}
                            {app.contact_phone ? `（${app.contact_phone}）` : ''}
                          </div>
                          {app.note && <div className="mt-0.5 text-[11px] text-[#475569]">备注：{app.note}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusPill tone={skuMeta.tone}>{skuMeta.label}</StatusPill>
                            <span className="font-mono text-xs font-bold text-[#334155]">
                              {app.requested_seats} 席 / {app.requested_teachers} 师
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {(app.requested_packs || []).map((pid) => (
                              <span key={pid} className="rounded bg-[#EAEFFA] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0E3386]">
                                {pid}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[#64748B]">
                          {app.created_at ? app.created_at.replace('T', ' ').slice(0, 16) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            tone={app.status === 'pending' ? 'orange' : app.status === 'approved' ? 'green' : 'red'}
                          >
                            {app.status === 'pending' ? '待审核' : app.status === 'approved' ? '已批准签发' : '已驳回'}
                          </StatusPill>
                          {app.issued_license_id && (
                            <div className="mt-0.5 font-mono text-[11px] text-[#1D5C3B]">{app.issued_license_id}</div>
                          )}
                          {app.review_note && app.status !== 'pending' && (
                            <div className="mt-0.5 max-w-[160px] truncate text-[11px] text-[#64748B]" title={app.review_note}>
                              {app.review_note}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {app.status === 'pending' ? (
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onApproveApplication(app)}
                                className="yq-btn-primary yq-btn-sm inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                批准签发并自动推送
                              </button>
                              <button
                                type="button"
                                onClick={() => onRejectApplication(app)}
                                className="yq-btn-danger yq-btn-sm cursor-pointer"
                              >
                                驳回
                              </button>
                              {isPlatformScope && availableTenants.length > 1 && onAssignAppToTenant && (
                                <select
                                  aria-label={`改派申请 ${app.application_id} 至子租户`}
                                  defaultValue=""
                                  onChange={(e) => {
                                    const targetTid = e.target.value;
                                    e.target.value = '';
                                    if (targetTid) onAssignAppToTenant(app, targetTid);
                                  }}
                                  className="h-[30px] rounded-lg border border-[#C5D6F5] bg-[#EAEFFA] px-2 text-xs font-bold text-[#0E3386] outline-none cursor-pointer"
                                >
                                  <option value="">转派租户…</option>
                                  {availableTenants
                                    .filter((t) => t.status === 'active')
                                    .map((t) => (
                                      <option key={t.tenant_id} value={t.tenant_id}>
                                        → {t.tenant_name}
                                      </option>
                                    ))}
                                </select>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-[#94A3B8]">
                              {app.reviewed_by ? `${app.reviewed_by} 已处理` : '已处理'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', '全部模式'],
                ['perpetual', 'EDU-H1 买断'],
                ['subscription', 'EDU-S1 年租'],
                ['metered', 'EDU-Y1 计次'],
                ['demo', 'DEMO-KIT 试点'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setLicTypeFilter(k)}
                className={`yq-seg yq-btn-sm ${licTypeFilter === k ? 'yq-seg-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select
              value={licOrgFilter}
              onChange={(e) => setLicOrgFilter(e.target.value)}
              className="h-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 font-semibold text-[#0F172A] outline-none"
            >
              <option value="all">全部合作单位</option>
              {orgs.map((o) => (
                <option key={o.org_id} value={o.org_id}>
                  {o.school_name}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 font-semibold text-[#475569] cursor-pointer">
              <input
                type="checkbox"
                checked={showLicHistory}
                onChange={(e) => setShowLicHistory(e.target.checked)}
                className="accent-[#0E3386]"
              />
              显示历史被替换授权
            </label>
          </div>
        </div>

        <div className="yq-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#EFF3F8] text-xs font-bold text-[#475569]">
                <tr>
                  <th scope="col" className="px-4 py-3">授权编号 / 单位</th>
                  <th scope="col" className="px-4 py-3">模式 SKU</th>
                  <th scope="col" className="px-4 py-3">配额（席位/教师）</th>
                  <th scope="col" className="px-4 py-3">已授权课程包</th>
                  <th scope="col" className="px-4 py-3">服务期 / 有效期</th>
                  <th scope="col" className="px-4 py-3">状态</th>
                  <th scope="col" className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((lic) => {
                  const skuMeta = SKU_LABELS[lic.sku] ?? SKU_LABELS['EDU-H1'];
                  return (
                    <tr key={lic.license_id} className={!lic.is_current ? 'bg-[#F8FAFC]/70 opacity-70' : 'hover:bg-[#F8FAFC]'}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-black text-[#0F172A]">{lic.license_id}</span>
                          {!lic.is_current && <StatusPill tone="neutral">历史</StatusPill>}
                        </div>
                        <div className="mt-0.5 font-bold text-[#0F172A]">{lic.school_name}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">{lic.server_serial}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill tone={skuMeta.tone}>{skuMeta.label}</StatusPill>
                        {lic.watermark_text && (
                          <div className="mt-1 text-[11px] text-[#64748B]">水印：{lic.watermark_text}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                        <div>{lic.student_seats} 学生席</div>
                        <div className="text-[#475569]">{lic.teacher_accounts} 教师号</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex max-w-[240px] flex-wrap gap-1">
                          {lic.packs.map((p) => (
                            <span
                              key={p.pack_id}
                              className="rounded-md bg-[#EAEFFA] px-2 py-0.5 text-[11px] font-semibold text-[#0E3386]"
                            >
                              {p.name || p.pack_id}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#334155]">
                        <div>服务至 {lic.service_end_date}</div>
                        <div className="text-[#64748B]">
                          {lic.expire_at ? `到期日 ${lic.expire_at}` : '永久有效'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {licenseStatusBadge(lic.eval.effective_status)}
                        {lic.revoked_reason && (
                          <div className="mt-1 max-w-[140px] truncate text-[11px] text-[#B91C1C]" title={lic.revoked_reason}>
                            {lic.revoked_reason}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void downloadHqFile(
                                `/licenses/${lic.license_id}/download`,
                                `${lic.license_id}_${lic.server_serial}.json`,
                              ).catch((err) => {
                                if (!onAuthErr?.(err)) {
                                  onNotify(err instanceof Error ? err.message : '下载签名授权文件失败', 'warn');
                                }
                              })
                            }
                            className="yq-btn-secondary yq-btn-sm"
                            title="下载数字签名离线授权凭证"
                          >
                            <Download className="h-3.5 w-3.5 text-[#0E3386]" />
                            签名文件
                          </button>
                          {lic.is_current && (
                            <>
                              <button
                                type="button"
                                onClick={() => onOpenRenewLicense(lic)}
                                className="yq-btn-secondary yq-btn-sm"
                              >
                                续期/扩容
                              </button>
                              {lic.status === 'revoked' ? (
                                <button
                                  type="button"
                                  onClick={() => onRestoreLicense(lic)}
                                  className="yq-btn-sm inline-flex items-center gap-1 rounded-lg bg-[#E9F5EE] px-2.5 text-xs font-bold text-[#1D5C3B] hover:bg-[#d5eedf] cursor-pointer"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  恢复
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onRevokeLicense(lic)}
                                  className="yq-btn-danger yq-btn-sm"
                                >
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                  吊销
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && (
            <div className="p-10 text-center text-sm text-[#64748B]">暂无匹配的授权记录</div>
          )}
        </div>
      </div>
    );
  }

  return null;
};
