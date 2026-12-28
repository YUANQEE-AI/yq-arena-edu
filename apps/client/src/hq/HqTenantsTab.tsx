import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  KeyRound,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Users,
} from 'lucide-react';
import { hqRequest } from './hq-api';
import { formatYuan, NativeModalDialog } from './HqBillingModals';
import type {
  HqChannelPartner,
  HqCurrentWorkspaceResp,
  HqTenantAdminUser,
  HqTenantListResp,
  HqTenantRecord,
} from './hq-types';

interface HqTenantsTabProps {
  active: boolean;
  workspace: HqCurrentWorkspaceResp | null;
  adminRole?: string;
  onSwitchTenant: (tenantId: string) => Promise<void>;
  onWorkspaceMutated: () => Promise<void>;
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
}

const TENANT_TYPE_META: Record<string, { label: string; cls: string }> = {
  platform: { label: '平台主租户', cls: 'bg-[#0E3386] text-white' },
  city_agent: { label: '城市独家代理', cls: 'bg-[#FFF3EC] text-[#C2410C]' },
  edu_bureau: { label: '教育局 / 集团', cls: 'bg-[#EAEFFA] text-[#0E3386]' },
  oem_brand: { label: 'OEM 独立品牌', cls: 'bg-[#E9F5EE] text-[#1D5C3B]' },
};

const ROLE_OPTIONS = [
  { code: 'super_admin', label: '租户超级管理员（全权限）' },
  { code: 'license_manager', label: '商务授权员（单位/授权/订单/开票）' },
  { code: 'ops_operator', label: '运维巡检员（云控/监控/自检）' },
  { code: 'auditor', label: '只读审计员（查看/导出）' },
];

export const HqTenantsTab: React.FC<HqTenantsTabProps> = ({
  active,
  workspace,
  adminRole,
  onSwitchTenant,
  onWorkspaceMutated,
  onNotify,
  onAuthErr,
}) => {
  const uid = useId();
  const isPlatform = Boolean(workspace?.platform_scope);
  const isSuperAdmin = adminRole === 'super_admin';

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tenantList, setTenantList] = useState<HqTenantListResp | null>(null);
  const [partners, setPartners] = useState<HqChannelPartner[]>([]);
  const [selfAdmins, setSelfAdmins] = useState<HqTenantAdminUser[]>([]);

  // Modals
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    tenant_code: '',
    tenant_name: '',
    tenant_type: 'city_agent' as 'city_agent' | 'edu_bureau' | 'oem_brand',
    linked_partner_id: '',
    brand_name: '',
    brand_subtitle: '',
    brand_primary_color: '#0E3386',
    province: '广东省',
    city: '',
    contact_name: '',
    contact_phone: '',
    max_orgs: 50,
    max_student_seats: 2500,
    max_admin_users: 10,
    allow_custom_payment_channels: true,
    fallback_to_platform_payment: true,
    notes: '',
    initial_admin_username: '',
    initial_admin_display_name: '',
    initial_admin_password: '',
  });

  const [editTenant, setEditTenant] = useState<HqTenantRecord | null>(null);
  const [editForm, setEditForm] = useState({
    tenant_name: '',
    brand_name: '',
    brand_subtitle: '',
    brand_primary_color: '#0E3386',
    province: '',
    city: '',
    contact_name: '',
    contact_phone: '',
    contact_email: '',
    max_orgs: 50,
    max_student_seats: 2500,
    max_admin_users: 10,
    allow_custom_payment_channels: true,
    fallback_to_platform_payment: true,
    notes: '',
  });

  const [adminsModalTenant, setAdminsModalTenant] = useState<HqTenantRecord | null>(null);
  const [modalAdmins, setModalAdmins] = useState<HqTenantAdminUser[]>([]);
  const [newAdminForm, setNewAdminForm] = useState({
    username: '',
    display_name: '',
    role: 'license_manager',
    password: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (isPlatform && isSuperAdmin) {
        const [tRes, pRes] = await Promise.all([
          hqRequest<HqTenantListResp>('/tenants'),
          hqRequest<{ partners: HqChannelPartner[] }>('/billing/partners').catch(() => ({ partners: [] })),
        ]);
        setTenantList(tRes);
        setPartners(pRes.partners ?? []);
      } else if (workspace?.home_tenant_id && isSuperAdmin) {
        const admRes = await hqRequest<{ users: HqTenantAdminUser[] }>(`/tenants/${workspace.home_tenant_id}/admins`);
        setSelfAdmins(admRes.users ?? []);
      }
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '加载多租户数据失败', 'warn');
      }
    } finally {
      setLoading(false);
    }
  }, [isPlatform, isSuperAdmin, workspace?.home_tenant_id, onAuthErr, onNotify]);

  useEffect(() => {
    if (active) {
      void loadData();
    }
  }, [active, loadData]);

  const openEditTenant = (t: HqTenantRecord) => {
    setEditTenant(t);
    setEditForm({
      tenant_name: t.tenant_name || '',
      brand_name: t.brand_name || '',
      brand_subtitle: t.brand_subtitle || '',
      brand_primary_color: t.brand_primary_color || '#0E3386',
      province: t.province || '',
      city: t.city || '',
      contact_name: t.contact_name || '',
      contact_phone: t.contact_phone || '',
      contact_email: t.contact_email || '',
      max_orgs: t.max_orgs,
      max_student_seats: t.max_student_seats,
      max_admin_users: t.max_admin_users,
      allow_custom_payment_channels: t.allow_custom_payment_channels,
      fallback_to_platform_payment: t.fallback_to_platform_payment,
      notes: t.notes || '',
    });
  };

  const openAdminsModal = async (t: HqTenantRecord) => {
    setAdminsModalTenant(t);
    setNewAdminForm({ username: '', display_name: '', role: 'license_manager', password: '' });
    try {
      const res = await hqRequest<{ users: HqTenantAdminUser[] }>(`/tenants/${t.tenant_id}/admins`);
      setModalAdmins(res.users ?? []);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '加载租户管理员列表失败', 'warn');
      }
    }
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await hqRequest('/tenants', {
        method: 'POST',
        body: {
          ...createForm,
          tenant_code: createForm.tenant_code.trim().toUpperCase(),
          linked_partner_id: createForm.linked_partner_id || null,
          initial_admin_username: createForm.initial_admin_username.trim() || null,
          initial_admin_display_name: createForm.initial_admin_display_name.trim() || null,
          initial_admin_password: createForm.initial_admin_password || null,
        },
      });
      setCreateModalOpen(false);
      onNotify(`业务租户「${createForm.tenant_name}」创建成功并已激活隔离空间`);
      await Promise.all([loadData(), onWorkspaceMutated()]);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '创建租户失败', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTenant) return;
    setBusy(true);
    try {
      await hqRequest(`/tenants/${editTenant.tenant_id}`, {
        method: 'PUT',
        body: editForm,
      });
      setEditTenant(null);
      onNotify(`租户「${editForm.tenant_name}」配置已更新`);
      await Promise.all([loadData(), onWorkspaceMutated()]);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '更新租户配置失败', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTenantStatus = async (t: HqTenantRecord) => {
    const nextStatus = t.status === 'active' ? 'suspended' : 'active';
    setBusy(true);
    try {
      await hqRequest(`/tenants/${t.tenant_id}/status`, {
        method: 'PATCH',
        body: {
          status: nextStatus,
          reason: nextStatus === 'suspended' ? '平台超管手动暂停租户服务' : '平台超管恢复租户服务',
        },
      });
      onNotify(
        nextStatus === 'suspended'
          ? `已暂停租户「${t.tenant_name}」并即时注销该租户在线会话`
          : `已恢复租户「${t.tenant_name}」正常访问`,
        nextStatus === 'suspended' ? 'warn' : 'ok',
      );
      await Promise.all([loadData(), onWorkspaceMutated()]);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '变更租户状态失败', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTenantAdmin = async (tenantId: string, e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await hqRequest(`/tenants/${tenantId}/admins`, {
        method: 'POST',
        body: {
          username: newAdminForm.username.trim(),
          display_name: newAdminForm.display_name.trim(),
          role: newAdminForm.role,
          password: newAdminForm.password,
        },
      });
      setNewAdminForm({ username: '', display_name: '', role: 'license_manager', password: '' });
      onNotify('租户管理员账号创建成功');
      const res = await hqRequest<{ users: HqTenantAdminUser[] }>(`/tenants/${tenantId}/admins`);
      if (adminsModalTenant?.tenant_id === tenantId) setModalAdmins(res.users ?? []);
      else setSelfAdmins(res.users ?? []);
      await loadData();
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '创建管理员失败', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTenantAdminActive = async (tenantId: string, user: HqTenantAdminUser) => {
    setBusy(true);
    try {
      await hqRequest(`/tenants/${tenantId}/admins/${user.uid}`, {
        method: 'PATCH',
        body: { active: !user.active },
      });
      onNotify(`已${user.active ? '停用' : '启用'}管理员 ${user.username}`);
      const res = await hqRequest<{ users: HqTenantAdminUser[] }>(`/tenants/${tenantId}/admins`);
      if (adminsModalTenant?.tenant_id === tenantId) setModalAdmins(res.users ?? []);
      else setSelfAdmins(res.users ?? []);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '更新管理员状态失败', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  if (!active) return null;

  const iso = tenantList?.isolation ?? workspace?.isolation;
  const currentTenant = workspace?.active_tenant;

  return (
    <div className="space-y-5">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-[#0F172A]">
              {isPlatform ? '多租户工作空间管理中心' : '租户工作空间与成员管理'}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E9F5EE] px-2.5 py-0.5 text-xs font-bold text-[#1D5C3B]">
              <ShieldCheck className="h-3.5 w-3.5" />
              {iso?.postgresql_rls_active
                ? `PostgreSQL FORCE RLS 已启用 (${iso.rls_protected_tables} 表)`
                : `双层隔离守卫 (${iso?.total_tenant_scoped_tables ?? 19} 表)`}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#64748B]">
            {isPlatform
              ? '支持城市独家代理、区县教育局集团与 OEM 独立品牌开户，强行级 tenant_id + PostgreSQL RLS 隔离、配额治理与独立/平台兜底收款渠道配置'
              : '管理当前工作空间的品牌抬头、资源配额用量与本租户专属 RBAC 管理员成员'}
          </p>
        </div>

        <div className="yq-btn-group flex-wrap">
          <button type="button" onClick={() => void loadData()} disabled={loading} className="yq-btn-secondary">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
          {isPlatform && isSuperAdmin && (
            <button
              type="button"
              onClick={() => {
                setCreateForm({
                  tenant_code: '',
                  tenant_name: '',
                  tenant_type: 'city_agent',
                  linked_partner_id: '',
                  brand_name: '',
                  brand_subtitle: '',
                  brand_primary_color: '#0E3386',
                  province: '广东省',
                  city: '',
                  contact_name: '',
                  contact_phone: '',
                  max_orgs: 50,
                  max_student_seats: 2500,
                  max_admin_users: 10,
                  allow_custom_payment_channels: true,
                  fallback_to_platform_payment: true,
                  notes: '',
                  initial_admin_username: '',
                  initial_admin_display_name: '',
                  initial_admin_password: '',
                });
                setCreateModalOpen(true);
              }}
              className="yq-btn-primary"
            >
              <Plus className="h-4 w-4" />
              新建业务租户
            </button>
          )}
        </div>
      </div>

      {/* ================ 视图 A：元企平台超管的多租户全局控制台 ================ */}
      {isPlatform && isSuperAdmin && tenantList && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-4">
              <div className="text-xs font-bold text-[#0E3386]">租户工作空间总数</div>
              <div className="mt-1.5 font-mono text-2xl font-black text-[#0E3386]">{tenantList.kpis.total_tenants}</div>
              <div className="mt-1 text-[11px] text-[#475569]">
                生效 {tenantList.kpis.active_tenants} · 暂停 {tenantList.kpis.suspended_tenants}
              </div>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
              <div className="text-xs font-bold text-[#64748B]">全平台纳管学校数</div>
              <div className="mt-1.5 font-mono text-2xl font-black text-[#0F172A]">{tenantList.kpis.total_orgs}</div>
              <div className="mt-1 text-[11px] text-[#64748B]">跨租户严格隔离，互不可见</div>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
              <div className="text-xs font-bold text-[#64748B]">全平台管理员账号</div>
              <div className="mt-1.5 font-mono text-2xl font-black text-[#0F172A]">{tenantList.kpis.total_admins}</div>
              <div className="mt-1 text-[11px] text-[#64748B]">每租户独立 RBAC 成员池</div>
            </div>
            <div className="rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE]/50 p-4">
              <div className="text-xs font-bold text-[#1D5C3B]">数据库隔离引擎</div>
              <div className="mt-1.5 font-mono text-base font-black text-[#1D5C3B]">
                {iso?.postgresql_rls_active ? 'FORCE RLS + Guard' : 'App Guard (H2)'}
              </div>
              <div className="mt-1 text-[11px] text-[#1D5C3B]">
                19 张业务表强制隔离 · Redis 按租户分片
              </div>
            </div>
          </div>

          <div tabIndex={0} role="region" aria-label="多租户工作空间台账表" className="overflow-auto rounded-2xl border border-[#E2E8F0] bg-white shadow-xs">
            <table className="w-full min-w-[1140px] border-collapse text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[#475569]">
                <tr className="border-b border-[#E2E8F0]">
                  <th scope="col" className="px-4 py-3 font-bold">租户编码 / 名称 / 品牌抬头</th>
                  <th scope="col" className="px-4 py-3 font-bold">类型 / 关联 V2.1 伙伴</th>
                  <th scope="col" className="px-4 py-3 font-bold">资源配额用量（校 / 席 / 管）</th>
                  <th scope="col" className="px-4 py-3 font-bold">收款渠道策略 / 实收</th>
                  <th scope="col" className="px-4 py-3 font-bold">状态</th>
                  <th scope="col" className="px-4 py-3 font-bold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {tenantList.tenants.map((t) => {
                  const tm = TENANT_TYPE_META[t.tenant_type] ?? TENANT_TYPE_META.city_agent;
                  const isCurrent = workspace?.active_tenant_id === t.tenant_id;
                  const usedOrgs = t.usage?.orgs ?? 0;
                  const usedSeats = t.usage?.student_seats ?? 0;
                  const usedAdmins = t.usage?.admin_users ?? 0;
                  return (
                    <tr key={t.tenant_id} className={`align-top ${isCurrent ? 'bg-[#F5F8FF]/70' : 'hover:bg-[#F8FAFC]'}`}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: t.brand_primary_color || '#0E3386' }} />
                          <span className="font-black text-[#0F172A]">{t.tenant_name}</span>
                          {isCurrent && (
                            <span className="rounded bg-[#0E3386] px-1.5 py-0.5 text-[10px] font-bold text-white">当前视角</span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#0E3386]">
                          {t.tenant_code} · {t.tenant_id}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          品牌：{t.brand_name}
                          {t.city ? ` · ${t.province || ''} ${t.city}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${tm.cls}`}>{tm.label}</span>
                        {t.linked_partner_name && (
                          <div className="mt-1 text-[11px] font-semibold text-[#334155]">
                            关联伙伴：{t.linked_partner_name}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        <div>
                          学校：<strong className="text-[#0F172A]">{usedOrgs}</strong> / {t.max_orgs}
                          {typeof t.usage?.online_orgs === 'number' && (
                            <span className="ml-1 text-[#1D5C3B]">(在线 {t.usage.online_orgs})</span>
                          )}
                        </div>
                        <div>
                          席位：<strong className="text-[#0F172A]">{usedSeats}</strong> / {t.max_student_seats}
                        </div>
                        <div>
                          成员：<strong className="text-[#0F172A]">{usedAdmins}</strong> / {t.max_admin_users}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${t.allow_custom_payment_channels ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#F1F5F9] text-[#64748B]'}`}>
                            {t.allow_custom_payment_channels ? '可自配收款' : '仅平台收款'}
                          </span>
                          {t.tenant_id !== 'tenant_platform' && (
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${t.fallback_to_platform_payment ? 'bg-[#EAEFFA] text-[#0E3386]' : 'bg-[#FEF6E7] text-[#9A5B13]'}`}>
                              {t.fallback_to_platform_payment ? '允许平台兜底' : '严格自有通道'}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-mono font-bold text-[#0E3386]">
                          实收：{formatYuan(t.usage?.cash_in_yuan)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${
                          t.status === 'active' ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#FEECEB] text-[#B91C1C]'
                        }`}>
                          {t.status === 'active' ? '运行中' : '已暂停'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void onSwitchTenant(t.tenant_id)}
                            className="rounded-lg bg-[#0E3386] px-2.5 py-1 font-bold text-white hover:bg-[#0b2768] cursor-pointer"
                          >
                            进入视角
                          </button>
                          <button
                            type="button"
                            onClick={() => void openAdminsModal(t)}
                            className="rounded-lg bg-[#EAEFFA] px-2.5 py-1 font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                          >
                            管理员池
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditTenant(t)}
                            className="rounded-lg bg-[#EFF3F8] px-2.5 py-1 font-bold text-[#334155] hover:bg-[#E2E8F0] cursor-pointer"
                          >
                            配置/配额
                          </button>
                          {t.tenant_id !== 'tenant_platform' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleTenantStatus(t)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold cursor-pointer ${
                                t.status === 'active'
                                  ? 'bg-[#FEECEB] text-[#B91C1C] hover:bg-[#fddad7]'
                                  : 'bg-[#E9F5EE] text-[#1D5C3B] hover:bg-[#d8efe1]'
                              }`}
                            >
                              {t.status === 'active' ? <PauseCircle className="h-3.5 w-3.5" /> : <PlayCircle className="h-3.5 w-3.5" />}
                              {t.status === 'active' ? '暂停' : '恢复'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ================ 视图 B：普通业务租户自助工作空间 ================ */}
      {!isPlatform && currentTenant && (
        <div className="grid gap-5 lg:grid-cols-12">
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs lg:col-span-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-black text-[#0F172A]">{currentTenant.tenant_name}</h2>
                <div className="mt-0.5 font-mono text-xs text-[#0E3386]">{currentTenant.tenant_code}</div>
              </div>
              {isSuperAdmin && (
                <button type="button" onClick={() => openEditTenant(currentTenant)} className="yq-btn-secondary">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  编辑品牌信息
                </button>
              )}
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="rounded-xl bg-[#F8FAFC] p-3">
                <div className="font-bold text-[#334155]">白标品牌抬头</div>
                <div className="mt-1 text-sm font-black text-[#0F172A]">{currentTenant.brand_name}</div>
                {currentTenant.brand_subtitle && <div className="text-[#64748B]">{currentTenant.brand_subtitle}</div>}
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono">
                <div className="rounded-xl border border-[#E2E8F0] p-3">
                  <div className="text-[#64748B]">学校配额</div>
                  <div className="mt-1 text-base font-black text-[#0E3386]">
                    {currentTenant.usage?.orgs ?? 0}/{currentTenant.max_orgs}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] p-3">
                  <div className="text-[#64748B]">席位配额</div>
                  <div className="mt-1 text-base font-black text-[#0F172A]">
                    {currentTenant.usage?.student_seats ?? 0}/{currentTenant.max_student_seats}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] p-3">
                  <div className="text-[#64748B]">管理员配额</div>
                  <div className="mt-1 text-base font-black text-[#1D5C3B]">
                    {currentTenant.usage?.admin_users ?? 0}/{currentTenant.max_admin_users}
                  </div>
                </div>
              </div>

              {workspace?.linked_partner_summary && (
                <div className="mt-4 rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA]/45 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-black text-[#0E3386]">
                      关联上游渠道账户：{workspace.linked_partner_summary.partner_name}
                    </div>
                    <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E3386] ring-1 ring-[#C5D6F5]">
                      {workspace.linked_partner_summary.partner_code}
                    </span>
                  </div>
                  <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-[#E2E8F0]">
                      <div className="text-[11px] text-[#64748B]">总部预付款余额</div>
                      <div className="mt-0.5 font-mono text-base font-black text-[#0E3386]">
                        {formatYuan(workspace.linked_partner_summary.prepayment_balance_yuan)}
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        累计已抵 {formatYuan(workspace.linked_partner_summary.prepayment_deducted_total_yuan)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-[#E2E8F0]">
                      <div className="text-[11px] text-[#64748B]">单校采购结算价</div>
                      <div className="mt-0.5 font-mono text-base font-black text-[#0F172A]">
                        {formatYuan(workspace.linked_partner_summary.unit_purchase_price_yuan)}
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        折率 {(workspace.linked_partner_summary.discount_bps / 1000).toFixed(1)} 折
                      </div>
                    </div>
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-[#E2E8F0]">
                      <div className="text-[11px] text-[#64748B]">
                        {workspace.linked_partner_summary.assessment_year} 年度落地校考核
                      </div>
                      <div className="mt-0.5 font-mono text-base font-black text-[#1D5C3B]">
                        {workspace.linked_partner_summary.qualified_annual_schools} / {workspace.linked_partner_summary.annual_target_schools} 校
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        90天 {workspace.linked_partner_summary.target_90d_schools} 校 · 180天 {workspace.linked_partner_summary.target_180d_schools} 校
                      </div>
                    </div>
                  </div>
                  {workspace.linked_partner_summary.recent_ledger.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <div className="text-[11px] font-bold text-[#475569]">近期预付款流水</div>
                      <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl bg-white p-2 ring-1 ring-[#E2E8F0]">
                        {workspace.linked_partner_summary.recent_ledger.slice(0, 6).map((le) => (
                          <div key={le.id} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="truncate text-[#334155]" title={le.detail}>{le.detail}</span>
                            <span className={`shrink-0 font-mono font-bold ${le.delta_yuan >= 0 ? 'text-[#1D5C3B]' : 'text-[#EA5B18]'}`}>
                              {le.delta_yuan >= 0 ? `+${formatYuan(le.delta_yuan)}` : formatYuan(le.delta_yuan)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs lg:col-span-7">
            <h2 className="flex items-center gap-2 text-base font-black text-[#0F172A]">
              <Users className="h-4 w-4 text-[#0E3386]" />
              本租户 RBAC 管理员成员池
            </h2>
            {!isSuperAdmin ? (
              <p className="mt-3 text-xs text-[#64748B]">仅本租户超级管理员可管理工作空间成员账号。</p>
            ) : (
              <div className="mt-4 space-y-4">
                <form
                  aria-label="新增租户成员账号"
                  onSubmit={(e) => void handleCreateTenantAdmin(currentTenant.tenant_id, e)}
                  className="grid gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-4"
                >
                  <input
                    required
                    name="member_username"
                    placeholder="登录账号"
                    value={newAdminForm.username}
                    onChange={(e) => setNewAdminForm((s) => ({ ...s, username: e.target.value }))}
                    className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs"
                  />
                  <input
                    required
                    name="member_display_name"
                    placeholder="姓名"
                    value={newAdminForm.display_name}
                    onChange={(e) => setNewAdminForm((s) => ({ ...s, display_name: e.target.value }))}
                    className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs"
                  />
                  <select
                    name="member_role"
                    value={newAdminForm.role}
                    onChange={(e) => setNewAdminForm((s) => ({ ...s, role: e.target.value }))}
                    className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs font-bold"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r.code} value={r.code}>{r.label}</option>
                    ))}
                  </select>
                  <div className="flex gap-1.5">
                    <input
                      required
                      type="password"
                      name="member_password"
                      placeholder="初始密码"
                      value={newAdminForm.password}
                      onChange={(e) => setNewAdminForm((s) => ({ ...s, password: e.target.value }))}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs"
                    />
                    <button type="submit" disabled={busy} className="yq-btn-primary shrink-0 px-3 text-xs">
                      <UserPlus className="h-3.5 w-3.5" />
                      添加
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-[#F1F5F9] rounded-xl border border-[#E2E8F0]">
                  {selfAdmins.map((u) => (
                    <div key={u.uid} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <div>
                        <span className="font-bold text-[#0F172A]">{u.display_name}</span>
                        <span className="ml-2 font-mono text-[#64748B]">{u.username}</span>
                        <span className="ml-2 rounded bg-[#EAEFFA] px-1.5 py-0.5 text-[10px] font-bold text-[#0E3386]">
                          {u.role_label}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleTenantAdminActive(currentTenant.tenant_id, u)}
                        className={`rounded-lg px-2.5 py-1 font-bold cursor-pointer ${
                          u.active ? 'bg-[#FEECEB] text-[#B91C1C]' : 'bg-[#E9F5EE] text-[#1D5C3B]'
                        }`}
                      >
                        {u.active ? '停用' : '启用'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================= 原生 <dialog>：新建独立业务租户 ================= */}
      <NativeModalDialog
        open={createModalOpen}
        title="新建独立业务租户（多租户工作空间）"
        subtitle="新租户将拥有独立数据隔离空间、专属配额、白标抬头与可选自有收款渠道"
        maxWidthClass="max-w-2xl"
        onClose={() => setCreateModalOpen(false)}
      >
        <form aria-label="创建新业务租户" onSubmit={(e) => void handleCreateTenant(e)} className="space-y-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${uid}-code`} className="block font-bold text-[#334155]">租户唯一编码 *</label>
              <input
                id={`${uid}-code`}
                name="tenant_code"
                required
                spellCheck={false}
                value={createForm.tenant_code}
                onChange={(e) => setCreateForm((s) => ({ ...s, tenant_code: e.target.value }))}
                placeholder="如：ZH-AGENT-01"
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono uppercase"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-name`} className="block font-bold text-[#334155]">租户主体名称 *</label>
              <input
                id={`${uid}-name`}
                name="tenant_name"
                required
                value={createForm.tenant_name}
                onChange={(e) => setCreateForm((s) => ({ ...s, tenant_name: e.target.value }))}
                placeholder="例如：珠海城市独家代理商"
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-type`} className="block font-bold text-[#334155]">租户业务类型</label>
              <select
                id={`${uid}-type`}
                name="tenant_type"
                value={createForm.tenant_type}
                onChange={(e) => setCreateForm((s) => ({ ...s, tenant_type: e.target.value as 'city_agent' | 'edu_bureau' | 'oem_brand' }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-white px-2.5 font-bold"
              >
                <option value="city_agent">城市独家代理 / 渠道商</option>
                <option value="edu_bureau">区县教育局 / 教育集团</option>
                <option value="oem_brand">OEM 独立品牌运营</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${uid}-brand`} className="block font-bold text-[#334155]">白标管理后台标题</label>
              <input
                id={`${uid}-brand`}
                name="brand_name"
                value={createForm.brand_name}
                onChange={(e) => setCreateForm((s) => ({ ...s, brand_name: e.target.value }))}
                placeholder="留空自动生成「租户名称 管理后台」"
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-partner`} className="block font-bold text-[#334155]">关联 V2.1 渠道伙伴（可选）</label>
              <select
                id={`${uid}-partner`}
                name="linked_partner_id"
                value={createForm.linked_partner_id}
                onChange={(e) => setCreateForm((s) => ({ ...s, linked_partner_id: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-white px-2.5"
              >
                <option value="">暂不绑定特定渠道伙伴</option>
                {partners.map((p) => (
                  <option key={p.partner_id} value={p.partner_id}>
                    {p.partner_name} ({p.partner_code} · {p.city || '全国'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${uid}-morg`} className="block font-bold text-[#334155]">最大学校配额</label>
              <input
                id={`${uid}-morg`}
                type="number"
                min={1}
                value={createForm.max_orgs}
                onChange={(e) => setCreateForm((s) => ({ ...s, max_orgs: Number(e.target.value || 50) }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-mseat`} className="block font-bold text-[#334155]">最大授权学生席位</label>
              <input
                id={`${uid}-mseat`}
                type="number"
                min={10}
                value={createForm.max_student_seats}
                onChange={(e) => setCreateForm((s) => ({ ...s, max_student_seats: Number(e.target.value || 2500) }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-madm`} className="block font-bold text-[#334155]">最大管理员人数</label>
              <input
                id={`${uid}-madm`}
                type="number"
                min={1}
                value={createForm.max_admin_users}
                onChange={(e) => setCreateForm((s) => ({ ...s, max_admin_users: Number(e.target.value || 10) }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono"
              />
            </div>
          </div>

          <div className="grid gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-2">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createForm.allow_custom_payment_channels}
                onChange={(e) => setCreateForm((s) => ({ ...s, allow_custom_payment_channels: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-[#0E3386]"
              />
              <span>
                <strong className="block text-[#0F172A]">允许租户独立配置收款渠道</strong>
                <span className="text-[11px] text-[#64748B]">支持租户填入自有微信 V3 / 支付宝 / 对公账号</span>
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createForm.fallback_to_platform_payment}
                onChange={(e) => setCreateForm((s) => ({ ...s, fallback_to_platform_payment: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-[#0E3386]"
              />
              <span>
                <strong className="block text-[#0F172A]">未配置时自动回退平台代收</strong>
                <span className="text-[11px] text-[#64748B]">关闭则强制租户配置自有收款渠道后方可收款</span>
              </span>
            </label>
          </div>

          <fieldset className="rounded-xl border border-[#C5D6F5] bg-[#F5F8FF] p-3.5">
            <legend className="px-1 font-black text-[#0E3386]">一步开通初始租户超级管理员（可选）</legend>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <input
                name="initial_admin_username"
                spellCheck={false}
                placeholder="初始登录账号（如 zh_admin）"
                value={createForm.initial_admin_username}
                onChange={(e) => setCreateForm((s) => ({ ...s, initial_admin_username: e.target.value }))}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono"
              />
              <input
                name="initial_admin_display_name"
                placeholder="管理员姓名"
                value={createForm.initial_admin_display_name}
                onChange={(e) => setCreateForm((s) => ({ ...s, initial_admin_display_name: e.target.value }))}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-3"
              />
              <input
                name="initial_admin_password"
                type="password"
                autoComplete="new-password"
                placeholder="初始密码（至少 6/12 位）"
                value={createForm.initial_admin_password}
                onChange={(e) => setCreateForm((s) => ({ ...s, initial_admin_password: e.target.value }))}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-3"
              />
            </div>
          </fieldset>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateModalOpen(false)} className="yq-btn-secondary">取消</button>
            <button type="submit" disabled={busy} className="yq-btn-primary">
              <CheckCircle2 className="h-4 w-4" />
              {busy ? '创建中…' : '立即创建租户空间'}
            </button>
          </div>
        </form>
      </NativeModalDialog>

      {/* ================= 原生 <dialog>：编辑租户品牌与配额 ================= */}
      <NativeModalDialog
        open={Boolean(editTenant)}
        title={`编辑租户配置 · ${editTenant?.tenant_code ?? ''}`}
        subtitle={isPlatform ? '平台超管可修改白标品牌、学校/席位/成员配额与收款渠道策略' : '可更新本租户白标抬头与联系资料'}
        maxWidthClass="max-w-xl"
        onClose={() => setEditTenant(null)}
      >
        {editTenant && (
          <form aria-label="更新租户配置" onSubmit={(e) => void handleUpdateTenant(e)} className="space-y-3.5 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-ename`} className="block font-bold text-[#334155]">租户主体名称</label>
                <input
                  id={`${uid}-ename`}
                  required
                  value={editForm.tenant_name}
                  onChange={(e) => setEditForm((s) => ({ ...s, tenant_name: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-ebrand`} className="block font-bold text-[#334155]">白标系统名称</label>
                <input
                  id={`${uid}-ebrand`}
                  required
                  value={editForm.brand_name}
                  onChange={(e) => setEditForm((s) => ({ ...s, brand_name: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3"
                />
              </div>
            </div>
            <div>
              <label htmlFor={`${uid}-esub`} className="block font-bold text-[#334155]">品牌副标题</label>
              <input
                id={`${uid}-esub`}
                value={editForm.brand_subtitle}
                onChange={(e) => setEditForm((s) => ({ ...s, brand_subtitle: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3"
              />
            </div>

            {isPlatform && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor={`${uid}-emorg`} className="block font-bold text-[#334155]">学校配额</label>
                    <input
                      id={`${uid}-emorg`}
                      type="number"
                      min={1}
                      value={editForm.max_orgs}
                      onChange={(e) => setEditForm((s) => ({ ...s, max_orgs: Number(e.target.value || 50) }))}
                      className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor={`${uid}-emseat`} className="block font-bold text-[#334155]">学生席位配额</label>
                    <input
                      id={`${uid}-emseat`}
                      type="number"
                      min={10}
                      value={editForm.max_student_seats}
                      onChange={(e) => setEditForm((s) => ({ ...s, max_student_seats: Number(e.target.value || 2500) }))}
                      className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor={`${uid}-emadm`} className="block font-bold text-[#334155]">管理员配额</label>
                    <input
                      id={`${uid}-emadm`}
                      type="number"
                      min={1}
                      value={editForm.max_admin_users}
                      onChange={(e) => setEditForm((s) => ({ ...s, max_admin_users: Number(e.target.value || 10) }))}
                      className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] px-3 font-mono"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-5 rounded-xl bg-[#F8FAFC] p-3">
                  <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editForm.allow_custom_payment_channels}
                      onChange={(e) => setEditForm((s) => ({ ...s, allow_custom_payment_channels: e.target.checked }))}
                      className="h-4 w-4 accent-[#0E3386]"
                    />
                    允许独立收款渠道
                  </label>
                  <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editForm.fallback_to_platform_payment}
                      onChange={(e) => setEditForm((s) => ({ ...s, fallback_to_platform_payment: e.target.checked }))}
                      className="h-4 w-4 accent-[#0E3386]"
                    />
                    允许回退平台代收
                  </label>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTenant(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">
                {busy ? '保存中…' : '保存变更'}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* ================= 原生 <dialog>：管理租户管理员账号池 ================= */}
      <NativeModalDialog
        open={Boolean(adminsModalTenant)}
        title={`管理员账号池 · ${adminsModalTenant?.tenant_name ?? ''}`}
        subtitle={adminsModalTenant ? `配额：${modalAdmins.length} / ${adminsModalTenant.max_admin_users} 名 · 账号严格绑定该租户不可跨租户越权` : undefined}
        maxWidthClass="max-w-2xl"
        onClose={() => setAdminsModalTenant(null)}
      >
        {adminsModalTenant && (
          <div className="space-y-4 text-xs">
            <form
              aria-label="在租户内新增管理员"
              onSubmit={(e) => void handleCreateTenantAdmin(adminsModalTenant.tenant_id, e)}
              className="grid gap-2.5 rounded-xl border border-[#C5D6F5] bg-[#F5F8FF] p-3.5 sm:grid-cols-2"
            >
              <input
                required
                spellCheck={false}
                placeholder="登录账号 *"
                value={newAdminForm.username}
                onChange={(e) => setNewAdminForm((s) => ({ ...s, username: e.target.value }))}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono"
              />
              <input
                required
                placeholder="显示姓名 *"
                value={newAdminForm.display_name}
                onChange={(e) => setNewAdminForm((s) => ({ ...s, display_name: e.target.value }))}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-3"
              />
              <select
                value={newAdminForm.role}
                onChange={(e) => setNewAdminForm((s) => ({ ...s, role: e.target.value }))}
                className="h-9 rounded-xl border border-[#CBD5E1] bg-white px-2.5 font-bold"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r.code} value={r.code}>{r.label}</option>
                ))}
              </select>
              <div className="flex gap-2">
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  placeholder="初始密码 *"
                  value={newAdminForm.password}
                  onChange={(e) => setNewAdminForm((s) => ({ ...s, password: e.target.value }))}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3"
                />
                <button type="submit" disabled={busy} className="yq-btn-primary shrink-0">
                  <UserPlus className="h-3.5 w-3.5" />
                  新增
                </button>
              </div>
            </form>

            <div className="divide-y divide-[#F1F5F9] rounded-xl border border-[#E2E8F0]">
              {modalAdmins.length === 0 ? (
                <div className="p-6 text-center text-[#94A3B8]">该租户暂无管理员账号，请在上方添加</div>
              ) : (
                modalAdmins.map((u) => (
                  <div key={u.uid} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                    <div>
                      <span className="font-bold text-[#0F172A]">{u.display_name}</span>
                      <span className="ml-2 font-mono text-[#64748B]">{u.username}</span>
                      <span className="ml-2 rounded bg-[#EAEFFA] px-1.5 py-0.5 text-[10px] font-bold text-[#0E3386]">
                        {u.role_label}
                      </span>
                      {u.platform_scope && (
                        <span className="ml-1.5 rounded bg-[#0E3386] px-1.5 py-0.5 text-[10px] font-bold text-white">
                          平台全局权限
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleTenantAdminActive(adminsModalTenant.tenant_id, u)}
                      className={`rounded-lg px-2.5 py-1 font-bold cursor-pointer ${
                        u.active ? 'bg-[#FEECEB] text-[#B91C1C]' : 'bg-[#E9F5EE] text-[#1D5C3B]'
                      }`}
                    >
                      {u.active ? '停用账号' : '恢复启用'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </NativeModalDialog>
    </div>
  );
};
