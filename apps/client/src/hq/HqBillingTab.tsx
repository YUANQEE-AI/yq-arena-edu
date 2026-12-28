import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Calculator,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
} from 'lucide-react';
import { downloadHqFile, hqRequest } from './hq-api';
import {
  CHANNEL_LABELS,
  DEAL_MODE_LABELS,
  formatYuan,
  HqBillingModals,
  NativeModalDialog,
  type BankConfirmModalState,
  type OrderFormState,
  type PartnerFormState,
  type PayInitModalState,
  type RegistrationFormState,
} from './HqBillingModals';
import { HqFinanceOverviewPanel } from './HqFinanceOverviewPanel';
import { HqFinanceInvoicesPanel, type CreateInvoiceFormState } from './HqFinanceInvoicesPanel';
import { HqFinanceSettingsPanel } from './HqFinanceSettingsPanel';
import type {
  HqBillingOrder,
  HqBillingPolicyResp,
  HqBillingQuoteResp,
  HqBillingSummaryResp,
  HqChannelConfigsResp,
  HqChannelPartner,
  HqFinanceInvoice,
  HqFinanceOverviewResp,
  HqOrganization,
  HqPartnerDetailResp,
  HqPaymentChannelsResp,
  HqPaymentReconciliation,
  HqPaymentTransaction,
  HqRenewalDueItem,
  HqSchoolRegistration,
  HqSettlementSheetResp,
} from './hq-types';

type SubTab =
  | 'finance_overview'
  | 'orders'
  | 'invoices'
  | 'partners'
  | 'registrations'
  | 'payments'
  | 'reconciliations'
  | 'channel_settings';

interface HqBillingTabProps {
  active: boolean;
  adminRole?: string;
  orgs?: HqOrganization[];
  pendingRenewalTarget?: HqRenewalDueItem | null;
  onConsumePendingRenewal?: () => void;
  onRefreshParent: () => Promise<void>;
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
  onShowDeviceSecret?: (info: {
    school_name: string;
    server_serial: string;
    device_secret: string;
    title?: string;
  }) => void;
}

const ORDER_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  draft: { label: '草稿', cls: 'bg-[#EFF3F8] text-[#475569]' },
  confirmed: { label: '待收款', cls: 'bg-[#FEF6E7] text-[#9A5B13]' },
  paid: { label: '已收款待开通', cls: 'bg-[#EAEFFA] text-[#0E3386]' },
  activated: { label: '已开通生效', cls: 'bg-[#E9F5EE] text-[#1D5C3B]' },
  refunded: { label: '已退款', cls: 'bg-[#FEECEB] text-[#B91C1C]' },
  voided: { label: '已作废', cls: 'bg-[#F1F5F9] text-[#64748B]' },
};

const REG_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: '待审核', cls: 'bg-[#FEF6E7] text-[#9A5B13]' },
  approved: { label: '保护期中', cls: 'bg-[#E9F5EE] text-[#1D5C3B]' },
  extended: { label: '已延期保护', cls: 'bg-[#EAEFFA] text-[#0E3386]' },
  converted: { label: '已转正式签约', cls: 'bg-[#DCFCE7] text-[#166534]' },
  expired_released: { label: '已到期释放', cls: 'bg-[#F1F5F9] text-[#64748B]' },
  rejected: { label: '已驳回', cls: 'bg-[#FEECEB] text-[#B91C1C]' },
  cancelled: { label: '已取消', cls: 'bg-[#F1F5F9] text-[#64748B]' },
};

const PAY_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: '待支付/核销', cls: 'bg-[#FEF6E7] text-[#9A5B13]' },
  succeeded: { label: '已支付入账', cls: 'bg-[#E9F5EE] text-[#1D5C3B]' },
  closed: { label: '已关闭', cls: 'bg-[#F1F5F9] text-[#64748B]' },
  failed: { label: '失败', cls: 'bg-[#FEECEB] text-[#B91C1C]' },
  refunded: { label: '已原路退款', cls: 'bg-[#FFF3EC] text-[#C2410C]' },
};

export const HqBillingTab: React.FC<HqBillingTabProps> = ({
  active,
  adminRole,
  orgs = [],
  pendingRenewalTarget,
  onConsumePendingRenewal,
  onRefreshParent,
  onNotify,
  onAuthErr,
  onShowDeviceSecret,
}) => {
  const tabBaseId = useId();
  const [subTab, setSubTab] = useState<SubTab>('finance_overview');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [policy, setPolicy] = useState<HqBillingPolicyResp | null>(null);
  const [summary, setSummary] = useState<HqBillingSummaryResp | null>(null);
  const [financeOverview, setFinanceOverview] = useState<HqFinanceOverviewResp | null>(null);
  const [invoices, setInvoices] = useState<HqFinanceInvoice[]>([]);
  const [channelConfigs, setChannelConfigs] = useState<HqChannelConfigsResp | null>(null);
  const [partners, setPartners] = useState<HqChannelPartner[]>([]);
  const [registrations, setRegistrations] = useState<HqSchoolRegistration[]>([]);
  const [orders, setOrders] = useState<HqBillingOrder[]>([]);
  const [channelsResp, setChannelsResp] = useState<HqPaymentChannelsResp | null>(null);
  const [transactions, setTransactions] = useState<HqPaymentTransaction[]>([]);
  const [reconciliations, setReconciliations] = useState<HqPaymentReconciliation[]>([]);

  // Filters
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [reconcileDate, setReconcileDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Modal states
  const [invoiceCreateForm, setInvoiceCreateForm] = useState<CreateInvoiceFormState | null>(null);
  const [partnerForm, setPartnerForm] = useState<PartnerFormState | null>(null);
  const [partnerDetail, setPartnerDetail] = useState<HqPartnerDetailResp | null>(null);
  const [regForm, setRegForm] = useState<RegistrationFormState | null>(null);
  const [extendModal, setExtendModal] = useState<{ reg: HqSchoolRegistration; extend_days: number; evidence: string } | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteForm, setQuoteForm] = useState({ city: '珠海市', signing_partner_id: '', school_payment_yuan: '29800.00', use_prepayment: true });
  const [quoteResult, setQuoteResult] = useState<HqBillingQuoteResp['quote'] | null>(null);
  const [orderForm, setOrderForm] = useState<OrderFormState | null>(null);
  const [settlementSheet, setSettlementSheet] = useState<HqSettlementSheetResp | null>(null);
  const [payInitModal, setPayInitModal] = useState<PayInitModalState | null>(null);
  const [inspectTx, setInspectTx] = useState<HqPaymentTransaction | null>(null);
  const [bankConfirmModal, setBankConfirmModal] = useState<BankConfirmModalState | null>(null);
  const [activateModal, setActivateModal] = useState<{
    order: HqBillingOrder;
    org_id: string;
    server_serial: string;
    venue_name: string;
    service_start_date: string;
    service_end_date: string;
    auto_push: boolean;
  } | null>(null);
  const [inputDialog, setInputDialog] = useState<{
    title: string;
    subtitle: string;
    fieldLabel: string;
    placeholder: string;
    value: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: (val: string) => Promise<void>;
  } | null>(null);

  const isSuperAdmin = adminRole === 'super_admin';
  const canMutate = adminRole === 'super_admin' || adminRole === 'license_manager';

  const loadBillingData = useCallback(async () => {
    setLoading(true);
    try {
      const [polRes, sumRes, finOvRes, invRes, cfgRes, ptnRes, regRes, ordRes, chRes, txRes, recRes] = await Promise.all([
        hqRequest<HqBillingPolicyResp>('/billing/policy'),
        hqRequest<HqBillingSummaryResp>('/billing/summary'),
        hqRequest<HqFinanceOverviewResp>('/billing/finance/overview'),
        hqRequest<{ invoices: HqFinanceInvoice[] }>('/billing/finance/invoices'),
        hqRequest<HqChannelConfigsResp>('/billing/finance/channel-configs'),
        hqRequest<{ partners: HqChannelPartner[] }>('/billing/partners'),
        hqRequest<{ registrations: HqSchoolRegistration[] }>('/billing/registrations'),
        hqRequest<{ orders: HqBillingOrder[] }>('/billing/orders'),
        hqRequest<HqPaymentChannelsResp>('/billing/payments/channels'),
        hqRequest<{ transactions: HqPaymentTransaction[] }>('/billing/payments'),
        hqRequest<{ reconciliations: HqPaymentReconciliation[] }>('/billing/payments/reconciliations'),
      ]);
      setPolicy(polRes);
      setSummary(sumRes);
      setFinanceOverview(finOvRes);
      setInvoices(invRes.invoices ?? []);
      setChannelConfigs(cfgRes);
      setPartners(ptnRes.partners ?? []);
      setRegistrations(regRes.registrations ?? []);
      setOrders(ordRes.orders ?? []);
      setChannelsResp(chRes);
      setTransactions(txRes.transactions ?? []);
      setReconciliations(recRes.reconciliations ?? []);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '加载财务与支付中台数据失败', 'warn');
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthErr, onNotify]);

  useEffect(() => {
    if (active) {
      void loadBillingData();
    }
  }, [active, loadBillingData]);

  const filteredOrders = useMemo(() => {
    const kw = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
      if (!kw) return true;
      return (
        o.school_name.toLowerCase().includes(kw) ||
        o.school_code.toLowerCase().includes(kw) ||
        o.order_id.toLowerCase().includes(kw) ||
        (o.contract_no ?? '').toLowerCase().includes(kw) ||
        o.city.toLowerCase().includes(kw)
      );
    });
  }, [orders, orderSearch, orderStatusFilter]);

  const handleCopyText = useCallback(
    (text: string, label: string) => {
      void navigator.clipboard
        .writeText(text)
        .then(() => onNotify(`已复制${label}`))
        .catch(() => onNotify(`请手动复制：${text}`, 'info'));
    },
    [onNotify],
  );

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '操作失败', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!active || !pendingRenewalTarget) return;
    const regionParts = (pendingRenewalTarget.region || '')
      .split(/[·\s/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const province = regionParts[0] || '广东省';
    const city = regionParts[1] || regionParts[0] || '珠海市';
    const district = regionParts[2] || '';
    setSubTab('orders');
    setOrderForm({
      contract_no: '',
      business_type: 'renewal',
      registration_id: '',
      school_code: pendingRenewalTarget.school_code || pendingRenewalTarget.org_code || '',
      school_name: pendingRenewalTarget.school_name,
      province,
      city,
      district,
      signing_partner_id: '',
      school_payment_yuan: '29800.00',
      student_seats: pendingRenewalTarget.student_seats || 45,
      teacher_accounts: 5,
      assessment_year: `Y${new Date().getFullYear()}`,
      invoice_title: pendingRenewalTarget.school_name,
      notes: `源自到期续费预警（原授权 ${pendingRenewalTarget.license_id}，到期日 ${pendingRenewalTarget.expire_at}，序列号 ${pendingRenewalTarget.server_serial}）`,
    });
    onConsumePendingRenewal?.();
  }, [active, pendingRenewalTarget, onConsumePendingRenewal]);

  if (!active) return null;

  const kpis = summary?.kpis;
  const subTabs: Array<{ id: SubTab; label: string; count?: number }> = [
    { id: 'finance_overview', label: '财务总览与应收' },
    { id: 'orders', label: '结算订单', count: orders.length },
    { id: 'invoices', label: '发票管理', count: invoices.length },
    { id: 'partners', label: '渠道伙伴', count: partners.length },
    { id: 'registrations', label: '单校报备', count: registrations.length },
    { id: 'payments', label: '支付流水', count: transactions.length },
    { id: 'reconciliations', label: '日结对账', count: reconciliations.length },
    { id: 'channel_settings', label: '收款渠道配置' },
  ];

  const openDirectVerifyDialog = (o: HqBillingOrder) => {
    setInputDialog({
      title: `核销订单 ${o.order_id} 收款 / 预付款抵扣`,
      subtitle: `${o.school_name} · 元企结算 ${formatYuan(o.yuanqee_settlement_yuan)}（若渠道预付款充足将自动全额抵扣）`,
      fieldLabel: '结算凭证号 / 预付抵扣单号 *',
      placeholder: `PREPAY-${o.order_id}`,
      value: `PREPAY-${o.order_id}`,
      confirmLabel: '确认核销入账',
      onConfirm: async (ref) => {
        await hqRequest(`/billing/orders/${o.order_id}/confirm-payment`, {
          method: 'POST',
          body: { payment_voucher_ref: ref.trim(), use_prepayment: true },
        });
        onNotify(`订单 ${o.order_id} 已完成收款/预付款抵扣核销`);
        await loadBillingData();
      },
    });
  };

  const openInvoiceForOrder = (o: HqBillingOrder) => {
    setInvoiceCreateForm({
      order_id: o.order_id,
      invoice_type: channelConfigs?.finance_policy.default_invoice_type ?? 'vat_normal',
      buyer_title: o.invoice_title || o.school_name,
      buyer_tax_no: '',
      buyer_bank_info: '',
      buyer_address_phone: '',
      buyer_email: '',
      amount_yuan: String(o.yuanqee_settlement_yuan),
      tax_rate_bps: channelConfigs?.finance_policy.default_tax_rate_bps ?? 600,
      notes: `关联结算订单 ${o.order_id}（${o.school_name}）`,
    });
    setSubTab('invoices');
  };

  const openNewOrderForm = (fromReg?: HqSchoolRegistration) => {
    setOrderForm({
      contract_no: '',
      business_type: 'new_sign',
      registration_id: fromReg?.registration_id ?? '',
      school_code: fromReg?.school_code ?? '',
      school_name: fromReg?.school_name ?? '',
      province: fromReg?.province ?? '广东省',
      city: fromReg?.city ?? '珠海市',
      district: fromReg?.district ?? '',
      signing_partner_id: fromReg?.reporting_partner_id ?? '',
      school_payment_yuan: '29800.00',
      student_seats: 45,
      teacher_accounts: 5,
      assessment_year: `Y${new Date().getFullYear()}`,
      invoice_title: fromReg?.school_name ?? '',
      notes: '',
    });
  };

  return (
    <div className="space-y-5">
      {/* 顶部标题与高频操作 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-[#0F172A]">财务中心与 V2.1 渠道结算</h1>
            <span className="rounded-full bg-[#EAEFFA] px-2.5 py-0.5 font-mono text-xs font-black text-[#0E3386]">
              {policy?.pricing.policy_version ?? 'V2.1'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#64748B]">
            企业财务总览、应收账龄、B2B 增值税开票台账、收款渠道网页热配置（微信 V3 / 支付宝 / 对公转账）与小学版 V2.1 渠道分润闭环
          </p>
        </div>

        <div className="yq-btn-group flex-wrap">
          <button type="button" onClick={() => void loadBillingData()} disabled={loading} className="yq-btn-secondary">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
          <button
            type="button"
            onClick={() => setSubTab('channel_settings')}
            className="yq-btn-secondary"
          >
            <Settings className="h-4 w-4" />
            收款渠道配置
          </button>
          <button
            type="button"
            onClick={() => {
              setQuoteResult(null);
              setQuoteOpen(true);
            }}
            className="yq-btn-secondary"
          >
            <Calculator className="h-4 w-4" />
            结算试算器
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadHqFile('/billing/orders/export', 'yq-arena-v21-billing-settlement.csv').catch((err) => {
                if (!onAuthErr?.(err)) onNotify(err instanceof Error ? err.message : '导出失败', 'warn');
              })
            }
            className="yq-btn-secondary"
          >
            <Download className="h-4 w-4" />
            导出结算台账
          </button>
          {canMutate && (
            <>
              <button
                type="button"
                onClick={() =>
                  setPartnerForm({
                    partner_name: '',
                    partner_type: 'city_exclusive_agent',
                    province: '广东省',
                    city: '',
                    district: '',
                    authorization_scope: 'city_wide',
                    scope_description: '',
                    contact_name: '',
                    contact_phone: '',
                    initial_prepayment_yuan: '35760.00',
                    prepayment_reference_no: '',
                    target_90d_schools: 1,
                    target_180d_schools: 3,
                    annual_target_schools: 8,
                    renewal_counts_toward_quota: false,
                    notes: '',
                  })
                }
                className="yq-btn-secondary"
              >
                <Plus className="h-4 w-4" />
                新建伙伴
              </button>
              <button type="button" onClick={() => openNewOrderForm()} className="yq-btn-primary">
                <Plus className="h-4 w-4" />
                新建单校订单
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI 总览卡片 */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="text-xs font-bold text-[#64748B]">城市独家 / 普通伙伴</div>
          <div className="mt-1.5 font-mono text-xl font-black text-[#0F172A]">
            {kpis?.active_city_agents ?? 0} <span className="text-sm font-bold text-[#94A3B8]">/</span> {kpis?.ordinary_partners ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">同地级市唯一独家席位</div>
        </div>

        <div className="rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-4 shadow-xs">
          <div className="text-xs font-bold text-[#0E3386]">渠道预付款池余额</div>
          <div className="mt-1.5 font-mono text-xl font-black text-[#0E3386]">
            {formatYuan(kpis?.total_prepayment_pool_yuan)}
          </div>
          <div className="mt-1 text-[11px] text-[#475569]">已累计抵扣 {formatYuan(kpis?.total_prepayment_deducted_yuan)}</div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="text-xs font-bold text-[#64748B]">保护期报备学校</div>
          <div className="mt-1.5 font-mono text-xl font-black text-[#0F172A]">{kpis?.protected_registrations ?? 0} 校</div>
          <div className="mt-1 text-[11px] text-[#9A5B13]">
            7 天内到期：{kpis?.registrations_expiring_7d ?? 0} 校
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="text-xs font-bold text-[#64748B]">已结算 / 已开通订单</div>
          <div className="mt-1.5 font-mono text-xl font-black text-[#1D5C3B]">
            {kpis?.paid_orders ?? 0} <span className="text-sm text-[#94A3B8]">/</span> {kpis?.activated_orders ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#EA5B18]">
            30 天内待续费：{kpis?.upcoming_renewals_30d ?? 0} 校
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="text-xs font-bold text-[#64748B]">元企累计结算实收</div>
          <div className="mt-1.5 font-mono text-lg font-black text-[#0F172A]">
            {formatYuan(kpis?.total_yuanqee_settlement_yuan)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">另收现金 {formatYuan(kpis?.total_additional_payable_yuan)}</div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="text-xs font-bold text-[#64748B]">渠道毛利（市代 / 伙伴）</div>
          <div className="mt-1.5 font-mono text-base font-black text-[#EA5B18]">
            {formatYuan(kpis?.total_city_agent_margin_yuan)}
          </div>
          <div className="mt-1 text-[11px] text-[#1D5C3B]">
            普通伙伴 {formatYuan(kpis?.total_partner_margin_yuan)}
          </div>
        </div>
      </div>

      {/* 无障碍子标签页栏（单行滚动 + 非颜色底部指示线） */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-xs">
        <div
          role="tablist"
          aria-label="V2.1 计费与支付模块切换"
          className="flex items-center gap-1 overflow-x-auto border-b border-[#E2E8F0] px-4 pt-2"
        >
          {subTabs.map(({ id, label, count }) => {
            const selected = subTab === id;
            return (
              <button
                key={id}
                id={`${tabBaseId}-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setSubTab(id)}
                className={`relative shrink-0 whitespace-nowrap px-4 py-3 text-sm font-black transition cursor-pointer ${
                  selected
                    ? 'text-[#0E3386] after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#0E3386]'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {label}
                {typeof count === 'number' && (
                  <span className={`ml-1.5 rounded-full px-2 py-0.5 font-mono text-[11px] ${selected ? 'bg-[#EAEFFA] text-[#0E3386]' : 'bg-[#F1F5F9] text-[#64748B]'}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ================= 子面板 0：财务总览与应收账龄 ================= */}
        {subTab === 'finance_overview' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-finance_overview`} className="p-4">
            <HqFinanceOverviewPanel
              overview={financeOverview}
              channelsResp={channelsResp}
              orders={orders}
              canMutate={canMutate}
              onInitiateOrderPayment={(o) =>
                setPayInitModal({
                  mode: 'order',
                  order: o,
                  channel: 'bank_transfer',
                  use_prepayment: true,
                  amount_yuan: String(o.yuanqee_settlement_yuan),
                  detail: '',
                })
              }
              onDirectVerifyOrder={openDirectVerifyDialog}
              onExportJournalCsv={() =>
                void downloadHqFile('/billing/finance/journal/export', 'yq-arena-finance-journal.csv').catch((err) => {
                  if (!onAuthErr?.(err)) onNotify(err instanceof Error ? err.message : '导出财务总账失败', 'warn');
                })
              }
              onJumpChannelSettings={() => setSubTab('channel_settings')}
              onJumpInvoices={() => setSubTab('invoices')}
            />
          </div>
        )}

        {/* ================= 子面板 1：结算订单与开通 ================= */}
        {subTab === 'orders' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-orders`} className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <search className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    type="search"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="按校名、school_code、合同号或城市搜索…"
                    aria-label="搜索结算订单"
                    className="h-9 w-72 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-3 text-xs outline-none focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <select
                  aria-label="按订单状态筛选"
                  value={orderStatusFilter}
                  onChange={(e) => setOrderStatusFilter(e.target.value)}
                  className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A]"
                >
                  <option value="all">全部订单状态</option>
                  <option value="confirmed">待收款</option>
                  <option value="paid">已收款待开通</option>
                  <option value="activated">已开通生效</option>
                  <option value="refunded">已退款</option>
                  <option value="voided">已作废</option>
                </select>
              </search>
              <span className="text-xs text-[#64748B]">共 {filteredOrders.length} 笔单校结算订单</span>
            </div>

            <div tabIndex={0} role="region" aria-label="V2.1 单校年度结算订单表" className="max-h-[560px] overflow-auto rounded-2xl border border-[#E2E8F0]">
              <table className="w-full min-w-[1120px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
                  <tr className="border-b border-[#E2E8F0]">
                    <th scope="col" className="px-3.5 py-3 font-bold">订单 / 合同 / 学校编码</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">学校与区域</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">成交模式与渠道归属</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">金额与分润拆解（元）</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">状态 / 复核 / 考核</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">暂无匹配的 V2.1 结算订单</td>
                    </tr>
                  ) : (
                    filteredOrders.map((o) => {
                      const badge = ORDER_STATUS_BADGE[o.status] ?? { label: o.status, cls: 'bg-[#F1F5F9] text-[#475569]' };
                      return (
                        <tr key={o.order_id} className="align-top hover:bg-[#F8FAFC]/80">
                          <td className="px-3.5 py-3">
                            <div className="font-mono font-black text-[#0F172A]">{o.order_id}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-[#0E3386]">{o.school_code}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              {o.business_type === 'renewal' ? '续费' : '新签'} · {o.contract_no || '无合同号'}
                            </div>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-[#0F172A]">{o.school_name}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              {[o.province, o.city, o.district].filter(Boolean).join(' ')}
                            </div>
                            {o.license_id && (
                              <div className="mt-1 font-mono text-[11px] font-bold text-[#1D5C3B]">
                                授权：{o.license_id} ({o.service_start_date} ~ {o.service_end_date})
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-3">
                            <span className="inline-block rounded-lg bg-[#EFF3F8] px-2 py-0.5 font-bold text-[#334155]">
                              {DEAL_MODE_LABELS[o.deal_mode] || o.deal_mode}
                            </span>
                            <div className="mt-1 text-[11px] text-[#475569]">签约：{o.signing_partner_name || '元企直签'}</div>
                            {o.city_agent_name && (
                              <div className="text-[11px] text-[#64748B]">市代：{o.city_agent_name}</div>
                            )}
                          </td>
                          <td className="px-3.5 py-3 font-mono">
                            <div className="text-[#0F172A]">
                              校付 <span className="font-black">{formatYuan(o.school_payment_yuan)}</span> · 元企结{' '}
                              <span className="font-black text-[#0E3386]">{formatYuan(o.yuanqee_settlement_yuan)}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              预付抵扣 {formatYuan(o.prepayment_deducted_yuan)} · 另付 {formatYuan(o.additional_payable_yuan)}
                            </div>
                            <div className="mt-0.5 text-[11px]">
                              <span className="text-[#EA5B18]">市代毛利 {formatYuan(o.city_agent_margin_yuan)}</span> ·{' '}
                              <span className="text-[#1D5C3B]">伙伴毛利 {formatYuan(o.partner_margin_yuan)}</span>
                            </div>
                          </td>
                          <td className="px-3.5 py-3">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>{badge.label}</span>
                            <div className="mt-1.5 flex flex-wrap gap-1 text-[11px]">
                              <span className={`rounded px-1.5 py-0.5 font-semibold ${o.business_reviewed_by ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#F1F5F9] text-[#94A3B8]'}`}>
                                商务{o.business_reviewed_by ? `✔ ${o.business_reviewed_by}` : '待审'}
                              </span>
                              <span className={`rounded px-1.5 py-0.5 font-semibold ${o.finance_reviewed_by ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#F1F5F9] text-[#94A3B8]'}`}>
                                财务{o.finance_reviewed_by ? `✔ ${o.finance_reviewed_by}` : '待审'}
                              </span>
                            </div>
                            <div className="mt-1 text-[11px] text-[#64748B]">
                              {o.assessment_year || '—'} · {o.counts_toward_quota ? '✅ 计入考核' : '不计考核'}
                              {o.first_lesson_accepted_at ? ' · 首课已验收' : ''}
                            </div>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {canMutate && o.payment_status === 'unpaid' && o.status !== 'voided' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPayInitModal({
                                        mode: 'order',
                                        order: o,
                                        channel: 'bank_transfer',
                                        use_prepayment: true,
                                        amount_yuan: String(o.yuanqee_settlement_yuan),
                                        detail: '',
                                      })
                                    }
                                    className="rounded-lg bg-[#0E3386] px-2.5 py-1 font-bold text-white hover:bg-[#0b2768] cursor-pointer"
                                  >
                                    发起支付
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => openDirectVerifyDialog(o)}
                                    className="rounded-lg bg-[#EAEFFA] px-2.5 py-1 font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                                  >
                                    预付/直接核销
                                  </button>
                                </>
                              )}
                              {canMutate && !o.business_reviewed_by && o.status !== 'voided' && o.status !== 'refunded' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(async () => {
                                      await hqRequest(`/billing/orders/${o.order_id}/review`, {
                                        method: 'POST',
                                        body: { review_stage: 'business', note: '总后台商务复核通过' },
                                      });
                                      onNotify(`已完成订单 ${o.order_id} 商务复核`);
                                      await loadBillingData();
                                    })
                                  }
                                  className="rounded-lg bg-[#EFF3F8] px-2 py-1 font-bold text-[#334155] hover:bg-[#E2E8F0] cursor-pointer"
                                >
                                  商务复核
                                </button>
                              )}
                              {canMutate && !o.finance_reviewed_by && o.status !== 'voided' && o.status !== 'refunded' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(async () => {
                                      await hqRequest(`/billing/orders/${o.order_id}/review`, {
                                        method: 'POST',
                                        body: { review_stage: 'finance', note: '总后台财务复核通过' },
                                      });
                                      onNotify(`已完成订单 ${o.order_id} 财务复核`);
                                      await loadBillingData();
                                    })
                                  }
                                  className="rounded-lg bg-[#EFF3F8] px-2 py-1 font-bold text-[#334155] hover:bg-[#E2E8F0] cursor-pointer"
                                >
                                  财务复核
                                </button>
                              )}
                              {canMutate && o.status === 'paid' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    const matchedOrg = orgs.find(
                                      (org) =>
                                        (o.org_id && org.org_id === o.org_id) ||
                                        org.school_name === o.school_name,
                                    );
                                    setActivateModal({
                                      order: o,
                                      org_id: matchedOrg?.org_id ?? '',
                                      server_serial: matchedOrg?.server_serial ?? '',
                                      venue_name: matchedOrg?.venue_name ?? '信息科技教室 1',
                                      service_start_date: '',
                                      service_end_date: '',
                                      auto_push: true,
                                    });
                                  }}
                                  className="rounded-lg bg-[#16A34A] px-2.5 py-1 font-bold text-white hover:bg-[#15803D] cursor-pointer"
                                >
                                  正式开通 EDU-S1
                                </button>
                              )}
                              {canMutate && o.status === 'activated' && !o.first_lesson_accepted_at && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    setInputDialog({
                                      title: `登记「${o.school_name}」首课交付验收`,
                                      subtitle: `订单 ${o.order_id} · 授权 ${o.license_id || '—'}`,
                                      fieldLabel: '首课上线交付验收说明 *',
                                      placeholder: '例如：学校信息科技教室首节实训课顺利交付',
                                      value: '学校信息科技教室首节实训课顺利交付',
                                      confirmLabel: '确认登记验收',
                                      onConfirm: async (note) => {
                                        await hqRequest(`/billing/orders/${o.order_id}/accept`, {
                                          method: 'POST',
                                          body: { acceptance_note: note.trim() },
                                        });
                                        onNotify(`已登记订单 ${o.order_id} 首课验收`);
                                        await loadBillingData();
                                      },
                                    })
                                  }
                                  className="rounded-lg bg-[#E9F5EE] px-2 py-1 font-bold text-[#1D5C3B] hover:bg-[#d8efe1] cursor-pointer"
                                >
                                  首课验收
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(async () => {
                                    const sheet = await hqRequest<HqSettlementSheetResp>(`/billing/orders/${o.order_id}/settlement-sheet`);
                                    setSettlementSheet(sheet);
                                  })
                                }
                                className="rounded-lg bg-[#F8FAFC] px-2 py-1 font-bold text-[#475569] ring-1 ring-[#E2E8F0] hover:bg-[#EFF3F8] cursor-pointer"
                              >
                                附表结算单
                              </button>
                              {canMutate && o.status !== 'voided' && o.status !== 'refunded' && (
                                <button
                                  type="button"
                                  onClick={() => openInvoiceForOrder(o)}
                                  className="rounded-lg bg-[#FFF3EC] px-2 py-1 font-bold text-[#C2410C] hover:bg-[#ffe5d4] cursor-pointer"
                                >
                                  {o.invoice_no ? '已开票/重开' : '申请开票'}
                                </button>
                              )}
                              {isSuperAdmin && o.status !== 'refunded' && o.status !== 'voided' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    setInputDialog({
                                      title: `作废/退款订单 ${o.order_id}`,
                                      subtitle: `${o.school_name} · 将自动回冲已抵扣预付款 ${formatYuan(o.prepayment_deducted_yuan)}、释放考核计数并吊销关联授权`,
                                      fieldLabel: '作废或退款原因 *',
                                      placeholder: '请输入具体退款/作废原因',
                                      value: '',
                                      confirmLabel: '确认作废/退款',
                                      danger: true,
                                      onConfirm: async (reason) => {
                                        await hqRequest(`/billing/orders/${o.order_id}/void-refund`, {
                                          method: 'POST',
                                          body: { reason: reason.trim(), revoke_license: true },
                                        });
                                        onNotify(`订单 ${o.order_id} 已作废/退款并回冲预付款`, 'warn');
                                        await Promise.all([loadBillingData(), onRefreshParent()]);
                                      },
                                    })
                                  }
                                  className="rounded-lg bg-[#FEECEB] px-2 py-1 font-bold text-[#B91C1C] hover:bg-[#fddad7] cursor-pointer"
                                >
                                  作废/退款
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= 子面板 1.5：B2B 增值税发票管理 ================= */}
        {subTab === 'invoices' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-invoices`} className="p-4">
            <HqFinanceInvoicesPanel
              invoices={invoices}
              orders={orders}
              policy={channelConfigs?.finance_policy ?? null}
              canMutate={canMutate}
              isSuperAdmin={isSuperAdmin}
              busy={busy}
              createForm={invoiceCreateForm}
              setCreateForm={setInvoiceCreateForm}
              onCreateInvoice={async (form) => {
                await runAction(async () => {
                  await hqRequest('/billing/finance/invoices', {
                    method: 'POST',
                    body: {
                      order_id: form.order_id || null,
                      invoice_type: form.invoice_type,
                      buyer_title: form.buyer_title.trim(),
                      buyer_tax_no: form.buyer_tax_no.trim() || null,
                      buyer_bank_info: form.buyer_bank_info.trim() || null,
                      buyer_address_phone: form.buyer_address_phone.trim() || null,
                      buyer_email: form.buyer_email.trim() || null,
                      amount_yuan: Number(form.amount_yuan),
                      tax_rate_bps: form.tax_rate_bps,
                      notes: form.notes.trim() || null,
                    },
                  });
                  setInvoiceCreateForm(null);
                  onNotify('增值税发票申请已提交');
                  await loadBillingData();
                });
              }}
              onIssueInvoice={async (invoiceId, payload) => {
                await runAction(async () => {
                  await hqRequest(`/billing/finance/invoices/${invoiceId}/issue`, {
                    method: 'POST',
                    body: {
                      invoice_code: payload.invoice_code.trim() || null,
                      invoice_no: payload.invoice_no.trim(),
                      pdf_url: payload.pdf_url.trim() || null,
                      notes: payload.notes.trim() || null,
                    },
                  });
                  onNotify(`已完成发票 ${invoiceId} 开票登记并回写关联订单`);
                  await loadBillingData();
                });
              }}
              onReverseInvoice={(inv) =>
                setInputDialog({
                  title: `${inv.status === 'issued' ? '红冲作废发票' : '驳回开票申请'} ${inv.invoice_id}`,
                  subtitle: `${inv.buyer_title} · 含税 ${formatYuan(inv.amount_yuan)}`,
                  fieldLabel: inv.status === 'issued' ? '红冲原因说明 *' : '驳回原因说明 *',
                  placeholder: '例如：购方抬头或税号变更需重开',
                  value: '',
                  confirmLabel: inv.status === 'issued' ? '确认红冲' : '确认驳回',
                  danger: true,
                  onConfirm: async (reason) => {
                    await hqRequest(`/billing/finance/invoices/${inv.invoice_id}/reverse`, {
                      method: 'POST',
                      body: { reason: reason.trim() },
                    });
                    onNotify(`发票 ${inv.invoice_id} 状态已更新`, 'warn');
                    await loadBillingData();
                  },
                })
              }
              onExportInvoicesCsv={() =>
                void downloadHqFile('/billing/finance/invoices/export', 'yq-arena-vat-invoices.csv').catch((err) => {
                  if (!onAuthErr?.(err)) onNotify(err instanceof Error ? err.message : '导出发票台账失败', 'warn');
                })
              }
            />
          </div>
        )}

        {/* ================= 子面板 2：渠道伙伴与考核 ================= */}
        {subTab === 'partners' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-partners`} className="space-y-4 p-4">
            <div tabIndex={0} role="region" aria-label="渠道合作伙伴与城市独家代理台账" className="max-h-[560px] overflow-auto rounded-2xl border border-[#E2E8F0]">
              <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
                  <tr className="border-b border-[#E2E8F0]">
                    <th scope="col" className="px-3.5 py-3 font-bold">伙伴名称 / 编码</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">角色与折率</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">授权区域与周期</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">预付款余额 / 已抵扣</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">考核指标（90/180/年）</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {partners.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">暂无渠道伙伴档案</td>
                    </tr>
                  ) : (
                    partners.map((p) => (
                      <tr key={p.partner_id} className="align-top hover:bg-[#F8FAFC]/80">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#0F172A]">{p.partner_name}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                            {p.partner_code} · {p.contact_name || '未填联系人'} {p.contact_phone || ''}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${p.partner_type === 'city_exclusive_agent' ? 'bg-[#FFF3EC] text-[#C2410C]' : 'bg-[#EAEFFA] text-[#0E3386]'}`}>
                            {p.partner_type === 'city_exclusive_agent' ? '城市独家代理' : '普通合作伙伴'} · {p.discount_rate_label}
                          </span>
                          <div className="mt-1 font-mono text-[11px] text-[#475569]">
                            单校 {formatYuan(p.unit_purchase_price_yuan)} · 状态 {p.status}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-[#0F172A]">
                            {[p.province, p.city, p.district].filter(Boolean).join(' ') || '非限定区域'}
                          </div>
                          {p.scope_description && <div className="text-[11px] text-[#0E3386]">区片：{p.scope_description}</div>}
                          {p.auth_start_date && (
                            <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">{p.auth_start_date} ~ {p.auth_end_date}</div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 font-mono">
                          <div className="font-black text-[#0E3386]">{formatYuan(p.prepayment_balance_yuan)}</div>
                          <div className="mt-0.5 text-[11px] text-[#64748B]">
                            初始 {formatYuan(p.initial_prepayment_yuan)} · 已抵 {formatYuan(p.prepayment_deducted_total_yuan)}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[#334155]">
                          {p.partner_type === 'city_exclusive_agent'
                            ? `${p.target_90d_schools} / ${p.target_180d_schools} / ${p.annual_target_schools} 校`
                            : '无任务考核'}
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(async () => {
                                  const detail = await hqRequest<HqPartnerDetailResp>(`/billing/partners/${p.partner_id}`);
                                  setPartnerDetail(detail);
                                })
                              }
                              className="rounded-lg bg-[#EAEFFA] px-2.5 py-1 font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                            >
                              考核与账本
                            </button>
                            {canMutate && !(p as HqChannelPartner & { is_linked_upstream?: boolean }).is_linked_upstream && (p.status === 'active' || p.status === 'downgraded') && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPayInitModal({
                                    mode: 'prepayment',
                                    partner: p,
                                    channel: 'bank_transfer',
                                    use_prepayment: false,
                                    amount_yuan: '35760.00',
                                    detail: `${p.partner_name} 追加渠道预付款`,
                                  })
                                }
                                className="rounded-lg bg-[#0E3386] px-2.5 py-1 font-bold text-white hover:bg-[#0b2768] cursor-pointer"
                              >
                                发起预付充值单
                              </button>
                            )}
                            {isSuperAdmin && !(p as HqChannelPartner & { is_linked_upstream?: boolean }).is_linked_upstream && p.partner_type === 'city_exclusive_agent' && p.status === 'active' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  setInputDialog({
                                    title: `将「${p.partner_name}」降级为普通合作伙伴？`,
                                    subtitle: `降级后释放「${p.city || ''}」城市独家资格，折率调整为 7.5 折（22,350 元）；剩余预付款 ${formatYuan(p.prepayment_balance_yuan)} 保留继续抵扣，已开通学校不受影响。`,
                                    fieldLabel: '降级原因（协议考核说明）*',
                                    placeholder: '未达阶段性落地校考核目标，按代理协议降级',
                                    value: '未达阶段性落地校考核目标，按代理协议降级为普通合作伙伴',
                                    confirmLabel: '确认降级并保留余额',
                                    danger: true,
                                    onConfirm: async (reason) => {
                                      await hqRequest(`/billing/partners/${p.partner_id}/downgrade`, {
                                        method: 'POST',
                                        body: { reason: reason.trim() },
                                      });
                                      onNotify(`已将「${p.partner_name}」降级并保留剩余预付款`, 'warn');
                                      await loadBillingData();
                                    },
                                  })
                                }
                                className="rounded-lg bg-[#FEECEB] px-2.5 py-1 font-bold text-[#B91C1C] hover:bg-[#fddad7] cursor-pointer"
                              >
                                未达标降级
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= 子面板 3：单校报备保护 ================= */}
        {subTab === 'registrations' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-registrations`} className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[#64748B]">
                报备审核通过默认保护 30 天，到期前可凭推进凭证延期至最长 90 天；保护期内元企及城市独家代理不得绕过原报备伙伴直接签约。
              </div>
              <div className="flex flex-wrap gap-2">
                {canMutate && (
                  <button
                    type="button"
                    onClick={() =>
                      setRegForm({
                        school_name: '',
                        province: '广东省',
                        city: '珠海市',
                        district: '',
                        reporting_partner_id: partners[0]?.partner_id ?? '',
                        progress_summary: '',
                        auto_approve: true,
                      })
                    }
                    className="yq-btn-primary"
                  >
                    <Plus className="h-4 w-4" />
                    提交单校报备
                  </button>
                )}
                {(isSuperAdmin || adminRole === 'ops_operator') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await hqRequest<{ released_count: number }>('/billing/registrations/expire-overdue', { method: 'POST' });
                        onNotify(`已扫描完成，自动释放 ${res.released_count} 条逾期报备`);
                        await loadBillingData();
                      })
                    }
                    className="yq-btn-secondary"
                  >
                    <RotateCcw className="h-4 w-4" />
                    扫描释放逾期报备
                  </button>
                )}
              </div>
            </div>

            <div tabIndex={0} role="region" aria-label="单校项目报备保护台账" className="max-h-[560px] overflow-auto rounded-2xl border border-[#E2E8F0]">
              <table className="w-full min-w-[1020px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
                  <tr className="border-b border-[#E2E8F0]">
                    <th scope="col" className="px-3.5 py-3 font-bold">报备编号 / 学校编码</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">学校与城市</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">报备伙伴 / 供货上游</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">保护期与 90 天上限</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">状态 / 演示授权</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {registrations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">暂无单校报备记录</td>
                    </tr>
                  ) : (
                    registrations.map((r) => {
                      const badge = REG_STATUS_BADGE[r.status] ?? { label: r.status, cls: 'bg-[#F1F5F9] text-[#475569]' };
                      const isProtected = r.status === 'approved' || r.status === 'extended';
                      return (
                        <tr key={r.registration_id} className="align-top hover:bg-[#F8FAFC]/80">
                          <td className="px-3.5 py-3 font-mono">
                            <div className="font-black text-[#0F172A]">{r.registration_id}</div>
                            <div className="mt-0.5 text-[11px] text-[#0E3386]">{r.school_code}</div>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-[#0F172A]">{r.school_name}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">{[r.province, r.city, r.district].filter(Boolean).join(' ')}</div>
                            {r.progress_summary && <div className="mt-1 text-[11px] text-[#475569]">{r.progress_summary}</div>}
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-[#0F172A]">{r.reporting_partner_name || r.reporting_partner_id}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              上游：{r.upstream_supplier_type === 'city_exclusive_agent' ? `市代(${r.city_agent_name || ''})` : '元企科技'}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 font-mono">
                            <div>报备：{r.reported_date}</div>
                            {r.protection_end_date && (
                              <div className="mt-0.5 font-bold text-[#0E3386]">
                                保护至 {r.protection_end_date}
                                {typeof r.days_remaining === 'number' ? ` (剩 ${r.days_remaining} 天)` : ''}
                              </div>
                            )}
                            {r.max_protection_end_date && (
                              <div className="text-[11px] text-[#64748B]">90天封顶：{r.max_protection_end_date} · 已延 {r.extension_count} 次</div>
                            )}
                          </td>
                          <td className="px-3.5 py-3">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>{badge.label}</span>
                            {r.demo_license_id && (
                              <div className="mt-1 font-mono text-[11px] font-bold text-[#9A5B13]">DEMO: {r.demo_license_id}</div>
                            )}
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {canMutate && r.status === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(async () => {
                                        await hqRequest(`/billing/registrations/${r.registration_id}/approve`, {
                                          method: 'POST',
                                          body: { protection_days: 30 },
                                        });
                                        onNotify(`报备 ${r.registration_id} 审批通过（30天保护期）`);
                                        await loadBillingData();
                                      })
                                    }
                                    className="rounded-lg bg-[#16A34A] px-2.5 py-1 font-bold text-white cursor-pointer"
                                  >
                                    通过(30天)
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(async () => {
                                        await hqRequest(`/billing/registrations/${r.registration_id}/reject`, {
                                          method: 'POST',
                                          body: { reason: '资料核实未通过' },
                                        });
                                        onNotify(`已驳回报备 ${r.registration_id}`, 'warn');
                                        await loadBillingData();
                                      })
                                    }
                                    className="rounded-lg bg-[#FEECEB] px-2 py-1 font-bold text-[#B91C1C] cursor-pointer"
                                  >
                                    驳回
                                  </button>
                                </>
                              )}
                              {canMutate && isProtected && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setExtendModal({ reg: r, extend_days: 30, evidence: '' })}
                                    className="rounded-lg bg-[#EAEFFA] px-2 py-1 font-bold text-[#0E3386] cursor-pointer"
                                  >
                                    凭凭证延期
                                  </button>
                                  {!r.demo_license_id && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void runAction(async () => {
                                          const res = await hqRequest<{ license?: { license_id?: string } }>(
                                            `/billing/registrations/${r.registration_id}/demo-license`,
                                            { method: 'POST', body: { demo_days: 14 } },
                                          );
                                          onNotify(`已签发 14 天演示授权 ${res.license?.license_id ?? ''}（不计考核）`);
                                          await Promise.all([loadBillingData(), onRefreshParent()]);
                                        })
                                      }
                                      className="rounded-lg bg-[#FEF6E7] px-2 py-1 font-bold text-[#9A5B13] cursor-pointer"
                                    >
                                      签发演示版
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openNewOrderForm(r)}
                                    className="rounded-lg bg-[#0E3386] px-2.5 py-1 font-bold text-white cursor-pointer"
                                  >
                                    转建订单
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(async () => {
                                        await hqRequest(`/billing/registrations/${r.registration_id}/release`, {
                                          method: 'POST',
                                          body: { reason: '管理员手动释放保护期' },
                                        });
                                        onNotify(`已释放报备 ${r.registration_id}`);
                                        await loadBillingData();
                                      })
                                    }
                                    className="rounded-lg bg-[#F1F5F9] px-2 py-1 font-bold text-[#64748B] cursor-pointer"
                                  >
                                    释放
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= 子面板 4：官方支付通道与流水 ================= */}
        {subTab === 'payments' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-payments`} className="space-y-4 p-4">
            {/* 官方直连支付通道状态卡 */}
            <div className="grid gap-3 md:grid-cols-3">
              {(channelsResp?.channels ?? []).map((ch) => (
                <div key={ch.display_name} className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-black text-[#0F172A]">{ch.display_name}</div>
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${ch.configured ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#FEF6E7] text-[#9A5B13]'}`}>
                      {ch.configured ? '已就绪' : '待配商户密钥'}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#64748B]">SDK: {ch.sdk}</div>
                  {ch.auth_mode && <div className="mt-1 text-[11px] text-[#475569]">验签模式：{ch.auth_mode}</div>}
                  {ch.sign_type && <div className="mt-1 text-[11px] text-[#475569]">签名算法：{ch.sign_type}</div>}
                  {ch.bank_name && (
                    <div className="mt-1 text-[11px] text-[#475569]">
                      {ch.account_name} · {ch.bank_name} ({ch.account_number_masked})
                    </div>
                  )}
                  <div className="mt-2.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setSubTab('channel_settings')}
                      className="text-[11px] font-bold text-[#0E3386] hover:underline cursor-pointer"
                    >
                      去网页配置 / 自检 →
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div tabIndex={0} role="region" aria-label="支付通道交易单流水表" className="max-h-[520px] overflow-auto rounded-2xl border border-[#E2E8F0]">
              <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
                  <tr className="border-b border-[#E2E8F0]">
                    <th scope="col" className="px-3.5 py-3 font-bold">支付单号 / 商户单号</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">业务用途与摘要</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">支付通道</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">金额（元）</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">状态与回执</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {transactions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">
                        暂无支付交易流水（可在「结算订单与开通」或「渠道伙伴与考核」中发起官方支付单）
                      </td>
                    </tr>
                  ) : (
                    transactions.map((tx) => {
                      const badge = PAY_STATUS_BADGE[tx.status] ?? { label: tx.status, cls: 'bg-[#F1F5F9] text-[#475569]' };
                      return (
                        <tr key={tx.payment_id} className="align-top hover:bg-[#F8FAFC]/80">
                          <td className="px-3.5 py-3 font-mono">
                            <div className="font-black text-[#0F172A]">{tx.payment_id}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">{tx.out_trade_no}</div>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-[#0F172A]">{tx.subject}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              {tx.business_purpose === 'partner_prepayment_topup' ? '渠道预付款充值' : `单校订单结算 (${tx.order_id || ''})`}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 font-semibold text-[#334155]">
                            {CHANNEL_LABELS[tx.channel] || tx.channel}
                            {tx.bank_memo_code && (
                              <div className="mt-0.5 font-mono text-[11px] font-black text-[#EA5B18]">附言：{tx.bank_memo_code}</div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3.5 py-3 font-mono text-sm font-black text-[#0E3386]">
                            {formatYuan(tx.amount_yuan)}
                          </td>
                          <td className="px-3.5 py-3">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>{badge.label}</span>
                            {tx.provider_trade_no && (
                              <div className="mt-1 font-mono text-[11px] text-[#475569]">回执：{tx.provider_trade_no}</div>
                            )}
                            {tx.paid_at && (
                              <div className="font-mono text-[11px] text-[#64748B]">{tx.paid_at.slice(0, 19).replace('T', ' ')}</div>
                            )}
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => setInspectTx(tx)}
                                className="rounded-lg bg-[#EFF3F8] px-2 py-1 font-bold text-[#334155] hover:bg-[#E2E8F0] cursor-pointer"
                              >
                                收银指引
                              </button>
                              {canMutate && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(async () => {
                                      const res = await hqRequest<{ checkout_url: string; relative_path: string }>(
                                        `/billing/payments/${tx.payment_id}/checkout-link`,
                                        { method: 'POST' },
                                      );
                                      const shareUrl = res.checkout_url || `${window.location.origin}${res.relative_path}`;
                                      try {
                                        await navigator.clipboard.writeText(shareUrl);
                                        onNotify(`已复制客户收银台/自助开票链接（30天有效）：${shareUrl}`);
                                      } catch {
                                        onNotify(`客户收银台链接：${shareUrl}`, 'info');
                                      }
                                    })
                                  }
                                  className="rounded-lg bg-[#FFF3EC] px-2 py-1 font-bold text-[#C2410C] hover:bg-[#ffe5d6] cursor-pointer"
                                  title="生成免登录签名短链，转发给学校/代理商在线扫码付款与自助申请发票"
                                >
                                  客户收银链
                                </button>
                              )}
                              {canMutate && tx.status === 'pending' && tx.channel === 'bank_transfer' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBankConfirmModal({
                                      tx,
                                      bank_voucher_ref: '',
                                      payer_account: '',
                                      invoice_title: '',
                                      note: '',
                                    })
                                  }
                                  className="rounded-lg bg-[#16A34A] px-2.5 py-1 font-bold text-white cursor-pointer"
                                >
                                  回单核销
                                </button>
                              )}
                              {canMutate && tx.status === 'pending' && tx.channel !== 'bank_transfer' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(async () => {
                                      await hqRequest(`/billing/payments/${tx.payment_id}/sync`, { method: 'POST' });
                                      onNotify(`已完成支付单 ${tx.payment_id} 官方查单同步`);
                                      await loadBillingData();
                                    })
                                  }
                                  className="rounded-lg bg-[#EAEFFA] px-2 py-1 font-bold text-[#0E3386] cursor-pointer"
                                >
                                  主动查单
                                </button>
                              )}
                              {isSuperAdmin && tx.status === 'succeeded' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    setInputDialog({
                                      title: `原路退款支付单 ${tx.payment_id}`,
                                      subtitle: `${tx.subject} · 退款金额 ${formatYuan(tx.amount_yuan)}（将同步触发关联订单退款回滚与授权吊销）`,
                                      fieldLabel: '原路退款原因 *',
                                      placeholder: '请输入具体退款原因',
                                      value: '',
                                      confirmLabel: `确认退款 ${formatYuan(tx.amount_yuan)}`,
                                      danger: true,
                                      onConfirm: async (reason) => {
                                        await hqRequest(`/billing/payments/${tx.payment_id}/refund`, {
                                          method: 'POST',
                                          body: { reason: reason.trim(), revoke_license: true },
                                        });
                                        onNotify(`支付单 ${tx.payment_id} 已完成原路退款与订单联动回滚`, 'warn');
                                        await Promise.all([loadBillingData(), onRefreshParent()]);
                                      },
                                    })
                                  }
                                  className="rounded-lg bg-[#FEECEB] px-2 py-1 font-bold text-[#B91C1C] cursor-pointer"
                                >
                                  原路退款
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= 子面板 5：日结对账单 ================= */}
        {subTab === 'reconciliations' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-reconciliations`} className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="rec-date" className="text-xs font-bold text-[#334155]">账单日期</label>
                <input
                  id="rec-date"
                  type="date"
                  value={reconcileDate}
                  onChange={(e) => setReconcileDate(e.target.value)}
                  className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-mono font-bold text-[#0F172A]"
                />
                {(canMutate || adminRole === 'ops_operator') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await hqRequest('/billing/payments/reconciliations/run', {
                          method: 'POST',
                          body: { bill_date: reconcileDate, channel: 'all' },
                        });
                        onNotify(`已生成 ${reconcileDate} 全通道财务日结对账单`);
                        await loadBillingData();
                      })
                    }
                    className="yq-btn-primary"
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    执行日结对账
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  void downloadHqFile('/billing/payments/reconciliations/export', 'yq-arena-payment-reconciliations.csv').catch((err) => {
                    if (!onAuthErr?.(err)) onNotify(err instanceof Error ? err.message : '导出失败', 'warn');
                  })
                }
                className="yq-btn-secondary"
              >
                <FileSpreadsheet className="h-4 w-4" />
                导出对账单 CSV
              </button>
            </div>

            <div tabIndex={0} role="region" aria-label="每日支付通道对账单表" className="max-h-[520px] overflow-auto rounded-2xl border border-[#E2E8F0]">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
                  <tr className="border-b border-[#E2E8F0]">
                    <th scope="col" className="px-3.5 py-3 font-bold">对账编号 / 日期</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">支付通道</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">本地实收（笔 / 元）</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">本地退款（笔 / 元）</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">通道核对结果</th>
                    <th scope="col" className="px-3.5 py-3 font-bold">对账状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {reconciliations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-[#94A3B8]">
                        暂无日结对账记录（每日 02:30 自动生成，也可点击上方「执行日结对账」立即生成）
                      </td>
                    </tr>
                  ) : (
                    reconciliations.map((r) => (
                      <tr key={r.reconcile_id} className="hover:bg-[#F8FAFC]">
                        <td className="px-3.5 py-3 font-mono">
                          <div className="font-bold text-[#0F172A]">{r.reconcile_id}</div>
                          <div className="text-[11px] text-[#64748B]">{r.bill_date}</div>
                        </td>
                        <td className="px-3.5 py-3 font-bold text-[#334155]">{CHANNEL_LABELS[r.channel] || r.channel}</td>
                        <td className="px-3.5 py-3 font-mono font-bold text-[#1D5C3B]">
                          {r.local_paid_count} 笔 · {formatYuan(r.local_paid_yuan)}
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[#B91C1C]">
                          {r.local_refund_count} 笔 · {formatYuan(r.local_refund_yuan)}
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[#475569]">
                          实收 {formatYuan(r.channel_paid_yuan)} · 差异 {r.discrepancy_count} 项
                        </td>
                        <td className="px-3.5 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${
                            r.status === 'matched'
                              ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                              : r.status === 'mismatch'
                                ? 'bg-[#FEECEB] text-[#B91C1C]'
                                : 'bg-[#FEF6E7] text-[#9A5B13]'
                          }`}>
                            {r.status === 'matched' ? '已平账' : r.status === 'mismatch' ? '存在差异' : '待拉取通道账单'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= 子面板 6：收款渠道与财务策略网页热配置 ================= */}
        {subTab === 'channel_settings' && (
          <div role="tabpanel" aria-labelledby={`${tabBaseId}-tab-channel_settings`} className="p-4">
            <HqFinanceSettingsPanel
              configs={channelConfigs}
              isSuperAdmin={isSuperAdmin}
              canTest={isSuperAdmin || adminRole === 'ops_operator'}
              onSaved={async (updated) => {
                setChannelConfigs(updated);
                await loadBillingData();
              }}
              onNotify={onNotify}
              onAuthErr={onAuthErr}
              onCopyText={handleCopyText}
            />
          </div>
        )}
      </div>

      {/* 原生 <dialog> 业务弹窗集合 */}
      <HqBillingModals
        partners={partners}
        busy={busy}
        partnerForm={partnerForm}
        setPartnerForm={setPartnerForm}
        onSubmitPartner={(e) => {
          e.preventDefault();
          if (!partnerForm) return;
          void runAction(async () => {
            await hqRequest('/billing/partners', {
              method: 'POST',
              body: {
                partner_name: partnerForm.partner_name.trim(),
                partner_type: partnerForm.partner_type,
                province: partnerForm.province.trim() || null,
                city: partnerForm.city.trim() || null,
                district: partnerForm.district.trim() || null,
                authorization_scope: partnerForm.authorization_scope,
                scope_description: partnerForm.scope_description.trim() || null,
                contact_name: partnerForm.contact_name.trim() || null,
                contact_phone: partnerForm.contact_phone.trim() || null,
                initial_prepayment_yuan: partnerForm.partner_type === 'city_exclusive_agent' ? Number(partnerForm.initial_prepayment_yuan || 35760) : 0,
                prepayment_reference_no: partnerForm.prepayment_reference_no.trim() || null,
                target_90d_schools: partnerForm.target_90d_schools,
                target_180d_schools: partnerForm.target_180d_schools,
                annual_target_schools: partnerForm.annual_target_schools,
                renewal_counts_toward_quota: partnerForm.renewal_counts_toward_quota,
                notes: partnerForm.notes.trim() || null,
              },
            });
            setPartnerForm(null);
            onNotify('渠道伙伴档案创建成功');
            await loadBillingData();
          });
        }}
        partnerDetail={partnerDetail}
        onClosePartnerDetail={() => setPartnerDetail(null)}
        regForm={regForm}
        setRegForm={setRegForm}
        onSubmitRegistration={(e) => {
          e.preventDefault();
          if (!regForm) return;
          void runAction(async () => {
            await hqRequest('/billing/registrations', {
              method: 'POST',
              body: {
                school_name: regForm.school_name.trim(),
                province: regForm.province.trim() || null,
                city: regForm.city.trim(),
                district: regForm.district.trim() || null,
                reporting_partner_id: regForm.reporting_partner_id,
                progress_summary: regForm.progress_summary.trim() || null,
                auto_approve: regForm.auto_approve,
              },
            });
            setRegForm(null);
            onNotify('单校报备已提交');
            await loadBillingData();
          });
        }}
        extendModal={extendModal}
        setExtendModal={setExtendModal}
        onSubmitExtend={(e) => {
          e.preventDefault();
          if (!extendModal) return;
          void runAction(async () => {
            await hqRequest(`/billing/registrations/${extendModal.reg.registration_id}/extend`, {
              method: 'POST',
              body: {
                extend_days: extendModal.extend_days,
                evidence: extendModal.evidence.trim(),
              },
            });
            setExtendModal(null);
            onNotify('单校报备保护期延期成功');
            await loadBillingData();
          });
        }}
        quoteOpen={quoteOpen}
        onCloseQuote={() => setQuoteOpen(false)}
        quoteForm={quoteForm}
        setQuoteForm={setQuoteForm}
        quoteResult={quoteResult}
        onRunQuote={(e) => {
          e.preventDefault();
          void runAction(async () => {
            const res = await hqRequest<HqBillingQuoteResp>('/billing/orders/quote', {
              method: 'POST',
              body: {
                city: quoteForm.city.trim(),
                signing_partner_id: quoteForm.signing_partner_id || null,
                school_payment_yuan: Number(quoteForm.school_payment_yuan || 29800),
                use_prepayment: quoteForm.use_prepayment,
              },
            });
            setQuoteResult(res.quote);
          });
        }}
        orderForm={orderForm}
        setOrderForm={setOrderForm}
        onSubmitOrder={(e) => {
          e.preventDefault();
          if (!orderForm) return;
          void runAction(async () => {
            await hqRequest('/billing/orders', {
              method: 'POST',
              body: {
                contract_no: orderForm.contract_no.trim() || null,
                business_type: orderForm.business_type,
                registration_id: orderForm.registration_id.trim() || null,
                school_code: orderForm.school_code.trim() || null,
                school_name: orderForm.school_name.trim(),
                province: orderForm.province.trim() || null,
                city: orderForm.city.trim(),
                district: orderForm.district.trim() || null,
                signing_partner_id: orderForm.signing_partner_id || null,
                school_payment_yuan: Number(orderForm.school_payment_yuan || 29800),
                student_seats: orderForm.student_seats,
                teacher_accounts: orderForm.teacher_accounts,
                assessment_year: orderForm.assessment_year.trim() || null,
                invoice_title: orderForm.invoice_title.trim() || null,
                notes: orderForm.notes.trim() || null,
              },
            });
            setOrderForm(null);
            onNotify('V2.1 单校年度服务结算订单创建成功');
            setSubTab('orders');
            await loadBillingData();
          });
        }}
        settlementSheet={settlementSheet}
        onCloseSettlementSheet={() => setSettlementSheet(null)}
        payInitModal={payInitModal}
        setPayInitModal={setPayInitModal}
        onSubmitPayInit={(e) => {
          e.preventDefault();
          if (!payInitModal) return;
          void runAction(async () => {
            if (payInitModal.mode === 'order' && payInitModal.order) {
              const res = await hqRequest<{
                zero_cash_required?: boolean;
                message?: string;
                transaction?: HqPaymentTransaction;
              }>(`/billing/payments/orders/${payInitModal.order.order_id}`, {
                method: 'POST',
                body: {
                  channel: payInitModal.channel,
                  use_prepayment: payInitModal.use_prepayment,
                },
              });
              setPayInitModal(null);
              if (res.zero_cash_required) {
                onNotify(res.message || '预付款余额已足额覆盖本单，可直接点击「预付/直接核销」', 'info');
              } else if (res.transaction) {
                onNotify(`已生成官方支付单 ${res.transaction.payment_id}`);
                setInspectTx(res.transaction);
                setSubTab('payments');
              }
            } else if (payInitModal.mode === 'prepayment' && payInitModal.partner) {
              const res = await hqRequest<{ transaction?: HqPaymentTransaction }>(
                `/billing/payments/partners/${payInitModal.partner.partner_id}/prepayment`,
                {
                  method: 'POST',
                  body: {
                    amount_yuan: Number(payInitModal.amount_yuan || 35760),
                    channel: payInitModal.channel,
                    detail: payInitModal.detail.trim() || null,
                  },
                },
              );
              setPayInitModal(null);
              if (res.transaction) {
                onNotify(`已生成预付款充值单 ${res.transaction.payment_id}`);
                setInspectTx(res.transaction);
                setSubTab('payments');
              }
            }
            await loadBillingData();
          });
        }}
        inspectTx={inspectTx}
        onCloseInspectTx={() => setInspectTx(null)}
        bankConfirmModal={bankConfirmModal}
        setBankConfirmModal={setBankConfirmModal}
        onSubmitBankConfirm={(e) => {
          e.preventDefault();
          if (!bankConfirmModal) return;
          void runAction(async () => {
            await hqRequest(`/billing/payments/${bankConfirmModal.tx.payment_id}/confirm-bank-transfer`, {
              method: 'POST',
              body: {
                bank_voucher_ref: bankConfirmModal.bank_voucher_ref.trim(),
                payer_account: bankConfirmModal.payer_account.trim() || null,
                invoice_title: bankConfirmModal.invoice_title.trim() || null,
                note: bankConfirmModal.note.trim() || null,
              },
            });
            setBankConfirmModal(null);
            onNotify('银行回单核销成功，已完成订单结算/预付款入账');
            await Promise.all([loadBillingData(), onRefreshParent()]);
          });
        }}
        onCopyText={handleCopyText}
      />

      {/* 正式开通订单授权弹窗（支持绑定已有学校或填入真实硬件序列号、续费自动无缝顺延） */}
      <NativeModalDialog
        open={Boolean(activateModal)}
        title={activateModal ? `正式开通订单 ${activateModal.order.order_id} 授权` : ''}
        subtitle={
          activateModal
            ? `${activateModal.order.school_name} · ${activateModal.order.business_type === 'renewal' ? '年度续费单（留空日期自动从原授权到期日无缝顺延 1 年）' : '新签 1 年期 EDU-S1 授权'}`
            : undefined
        }
        onClose={() => setActivateModal(null)}
      >
        {activateModal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cur = activateModal;
              void runAction(async () => {
                const res = await hqRequest<{
                  license?: { license_id?: string; service_start_date?: string; service_end_date?: string };
                  server_serial?: string;
                  device_secret?: string;
                }>(`/billing/orders/${cur.order.order_id}/activate`, {
                  method: 'POST',
                  body: {
                    org_id: cur.org_id || undefined,
                    server_serial: cur.org_id ? undefined : (cur.server_serial.trim() || undefined),
                    venue_name: cur.org_id ? undefined : (cur.venue_name.trim() || '信息科技教室 1'),
                    service_start_date: cur.service_start_date.trim() || undefined,
                    service_end_date: cur.service_end_date.trim() || undefined,
                    auto_push: cur.auto_push,
                  },
                });
                setActivateModal(null);
                onNotify(
                  `已开通 EDU-S1 授权 ${res.license?.license_id ?? ''}（服务期 ${res.license?.service_start_date ?? ''} ~ ${res.license?.service_end_date ?? ''}）`,
                );
                if (res.device_secret && onShowDeviceSecret) {
                  onShowDeviceSecret({
                    school_name: cur.order.school_name,
                    server_serial: res.server_serial || cur.server_serial || cur.order.school_code,
                    device_secret: res.device_secret,
                    title: '订单开通建档成功 · 新校设备防伪密钥（仅展示一次）',
                  });
                }
                await Promise.all([loadBillingData(), onRefreshParent()]);
              });
            }}
            className="space-y-4 text-xs"
          >
            <div>
              <label htmlFor={`${tabBaseId}-act-org`} className="block font-bold text-[#334155]">
                绑定已有合作单位（续费或已安装桌面端学校推荐选择）
              </label>
              <select
                id={`${tabBaseId}-act-org`}
                value={activateModal.org_id}
                onChange={(e) => {
                  const chosen = orgs.find((x) => x.org_id === e.target.value);
                  setActivateModal((s) =>
                    s
                      ? {
                          ...s,
                          org_id: e.target.value,
                          server_serial: chosen?.server_serial ?? s.server_serial,
                          venue_name: chosen?.venue_name ?? s.venue_name,
                        }
                      : s,
                  );
                }}
                className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-semibold text-[#0F172A]"
              >
                <option value="">新建学校档案（未在单位列表中）</option>
                {orgs.map((org) => (
                  <option key={org.org_id} value={org.org_id}>
                    {org.school_name} · {org.server_serial} ({org.venue_name})
                  </option>
                ))}
              </select>
            </div>

            {!activateModal.org_id && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${tabBaseId}-act-serial`} className="block font-bold text-[#334155]">
                    学校主机真实硬件序列号（选填，留空自动分配）
                  </label>
                  <input
                    id={`${tabBaseId}-act-serial`}
                    value={activateModal.server_serial}
                    onChange={(e) =>
                      setActivateModal((s) => (s ? { ...s, server_serial: e.target.value.toUpperCase() } : s))
                    }
                    placeholder="如 YQSRV-6460-2450"
                    className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono font-bold text-[#0F172A]"
                  />
                </div>
                <div>
                  <label htmlFor={`${tabBaseId}-act-venue`} className="block font-bold text-[#334155]">
                    实训教室名称
                  </label>
                  <input
                    id={`${tabBaseId}-act-venue`}
                    value={activateModal.venue_name}
                    onChange={(e) => setActivateModal((s) => (s ? { ...s, venue_name: e.target.value } : s))}
                    placeholder="信息科技教室 1"
                    className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-[#0F172A]"
                  />
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${tabBaseId}-act-start`} className="block font-bold text-[#334155]">
                  服务开始日期（选填，续费留空自动无缝顺延）
                </label>
                <input
                  id={`${tabBaseId}-act-start`}
                  type="date"
                  value={activateModal.service_start_date}
                  onChange={(e) => setActivateModal((s) => (s ? { ...s, service_start_date: e.target.value } : s))}
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor={`${tabBaseId}-act-end`} className="block font-bold text-[#334155]">
                  服务结束日期（选填，默认起期 +1 年）
                </label>
                <input
                  id={`${tabBaseId}-act-end`}
                  type="date"
                  value={activateModal.service_end_date}
                  onChange={(e) => setActivateModal((s) => (s ? { ...s, service_end_date: e.target.value } : s))}
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-[#0F172A]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 font-semibold text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={activateModal.auto_push}
                onChange={(e) => setActivateModal((s) => (s ? { ...s, auto_push: e.target.checked } : s))}
                className="accent-[#0E3386]"
              />
              签发后自动入队 PUSH_LICENSE 云端推送指令，校端心跳自动拉取激活
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setActivateModal(null)} className="yq-btn-secondary">
                取消
              </button>
              <button type="submit" disabled={busy} className="yq-btn-primary">
                {busy ? '正在签发开通…' : '确认签发 1 年期 EDU-S1 授权'}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 通用原生 <dialog> 确认输入弹窗（替代浏览器 window.prompt） */}
      <NativeModalDialog
        open={Boolean(inputDialog)}
        title={inputDialog?.title ?? ''}
        subtitle={inputDialog?.subtitle}
        onClose={() => setInputDialog(null)}
      >
        {inputDialog && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!inputDialog.value.trim()) return;
              const current = inputDialog;
              void runAction(async () => {
                await current.onConfirm(current.value);
                setInputDialog(null);
              });
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="billing-action-input" className="block text-xs font-bold text-[#334155]">
                {inputDialog.fieldLabel}
              </label>
              <input
                id="billing-action-input"
                required
                value={inputDialog.value}
                onChange={(e) => setInputDialog((s) => (s ? { ...s, value: e.target.value } : s))}
                placeholder={inputDialog.placeholder}
                className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-sm font-medium text-[#0F172A] outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setInputDialog(null)} className="yq-btn-secondary">
                取消
              </button>
              <button
                type="submit"
                disabled={busy || !inputDialog.value.trim()}
                className={
                  inputDialog.danger
                    ? 'inline-flex items-center gap-1.5 rounded-xl bg-[#DC2626] px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer'
                    : 'yq-btn-primary'
                }
              >
                {busy ? '处理中…' : inputDialog.confirmLabel}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>
    </div>
  );
};
