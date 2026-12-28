import React, { useEffect, useId, useRef } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  Calculator,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Landmark,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  HqBillingOrder,
  HqBillingQuoteResp,
  HqChannelPartner,
  HqPartnerDetailResp,
  HqPaymentTransaction,
  HqSchoolRegistration,
  HqSettlementSheetResp,
} from './hq-types';

export function formatYuan(v: number | null | undefined): string {
  const num = Number(v ?? 0);
  if (!Number.isFinite(num)) return '¥0.00';
  return `¥${num.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const DEAL_MODE_LABELS: Record<string, string> = {
  non_exclusive_ordinary: '非独家 · 普通伙伴',
  exclusive_direct: '独家城市 · 市代理直销',
  exclusive_distribution: '独家城市 · 伙伴向市代理采买',
  yuanqee_direct: '元企直签',
};

export const CHANNEL_LABELS: Record<string, string> = {
  wechat_native: '微信支付 V3 (扫码)',
  alipay_page: '支付宝 (PC 网页)',
  alipay_precreate: '支付宝 (当面付扫码)',
  bank_transfer: '对公银行转账',
};

/**
 * Native <dialog> modal wrapper following Modern Web Guidance:
 * uses showModal() for native top-layer, inert backdrop, Esc handling, and focus restoration.
 */
export const NativeModalDialog: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ open, title, subtitle, maxWidthClass = 'max-w-xl', onClose, children }) => {
  const ref = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  const isOutside = (e: React.PointerEvent<HTMLDialogElement>) => {
    const el = ref.current;
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutside(e);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutside(e)) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
      className={`m-auto w-[calc(100%-2rem)] ${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-3xl border border-[#E2E8F0] bg-white p-0 text-[#0F172A] shadow-2xl backdrop:bg-slate-900/45 backdrop:backdrop-blur-xs`}
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[#E2E8F0] bg-white/95 px-6 py-4 backdrop-blur-sm">
        <div>
          <h1 id={titleId} className="text-lg font-black text-[#0F172A]">
            {title}
          </h1>
          {subtitle && <p className="mt-0.5 text-xs text-[#64748B]">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭弹窗"
          className="rounded-lg p-1.5 text-[#64748B] transition hover:bg-[#EFF3F8] hover:text-[#0F172A] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="p-6">{children}</div>
    </dialog>
  );
};

export interface PartnerFormState {
  partner_name: string;
  partner_type: 'ordinary_partner' | 'city_exclusive_agent';
  province: string;
  city: string;
  district: string;
  authorization_scope: 'city_wide' | 'custom_districts';
  scope_description: string;
  contact_name: string;
  contact_phone: string;
  initial_prepayment_yuan: string;
  prepayment_reference_no: string;
  target_90d_schools: number;
  target_180d_schools: number;
  annual_target_schools: number;
  renewal_counts_toward_quota: boolean;
  notes: string;
}

export interface RegistrationFormState {
  school_name: string;
  province: string;
  city: string;
  district: string;
  reporting_partner_id: string;
  progress_summary: string;
  auto_approve: boolean;
}

export interface OrderFormState {
  contract_no: string;
  business_type: 'new_sign' | 'renewal';
  registration_id: string;
  school_code: string;
  school_name: string;
  province: string;
  city: string;
  district: string;
  signing_partner_id: string;
  school_payment_yuan: string;
  student_seats: number;
  teacher_accounts: number;
  assessment_year: string;
  invoice_title: string;
  notes: string;
}

export interface PayInitModalState {
  mode: 'order' | 'prepayment';
  order?: HqBillingOrder;
  partner?: HqChannelPartner;
  channel: 'bank_transfer' | 'wechat_native' | 'alipay_page' | 'alipay_precreate';
  use_prepayment: boolean;
  amount_yuan: string;
  detail: string;
}

export interface BankConfirmModalState {
  tx: HqPaymentTransaction;
  bank_voucher_ref: string;
  payer_account: string;
  invoice_title: string;
  note: string;
}

export interface HqBillingModalsProps {
  partners: HqChannelPartner[];
  busy: boolean;
  // Create Partner
  partnerForm: PartnerFormState | null;
  setPartnerForm: React.Dispatch<React.SetStateAction<PartnerFormState | null>>;
  onSubmitPartner: (e: React.FormEvent) => void;
  // Partner Assessment Detail
  partnerDetail: HqPartnerDetailResp | null;
  onClosePartnerDetail: () => void;
  // Create Registration
  regForm: RegistrationFormState | null;
  setRegForm: React.Dispatch<React.SetStateAction<RegistrationFormState | null>>;
  onSubmitRegistration: (e: React.FormEvent) => void;
  // Extend Registration
  extendModal: { reg: HqSchoolRegistration; extend_days: number; evidence: string } | null;
  setExtendModal: React.Dispatch<React.SetStateAction<{ reg: HqSchoolRegistration; extend_days: number; evidence: string } | null>>;
  onSubmitExtend: (e: React.FormEvent) => void;
  // Quote Calculator
  quoteOpen: boolean;
  onCloseQuote: () => void;
  quoteForm: { city: string; signing_partner_id: string; school_payment_yuan: string; use_prepayment: boolean };
  setQuoteForm: React.Dispatch<React.SetStateAction<{ city: string; signing_partner_id: string; school_payment_yuan: string; use_prepayment: boolean }>>;
  quoteResult: HqBillingQuoteResp['quote'] | null;
  onRunQuote: (e: React.FormEvent) => void;
  // Create Order
  orderForm: OrderFormState | null;
  setOrderForm: React.Dispatch<React.SetStateAction<OrderFormState | null>>;
  onSubmitOrder: (e: React.FormEvent) => void;
  // Settlement Sheet
  settlementSheet: HqSettlementSheetResp | null;
  onCloseSettlementSheet: () => void;
  // Initiate Payment
  payInitModal: PayInitModalState | null;
  setPayInitModal: React.Dispatch<React.SetStateAction<PayInitModalState | null>>;
  onSubmitPayInit: (e: React.FormEvent) => void;
  // Active Payment Inspection / Bank Guide / QR
  inspectTx: HqPaymentTransaction | null;
  onCloseInspectTx: () => void;
  // Bank Confirm
  bankConfirmModal: BankConfirmModalState | null;
  setBankConfirmModal: React.Dispatch<React.SetStateAction<BankConfirmModalState | null>>;
  onSubmitBankConfirm: (e: React.FormEvent) => void;
  onCopyText: (text: string, label: string) => void;
}

export const HqBillingModals: React.FC<HqBillingModalsProps> = ({
  partners,
  busy,
  partnerForm,
  setPartnerForm,
  onSubmitPartner,
  partnerDetail,
  onClosePartnerDetail,
  regForm,
  setRegForm,
  onSubmitRegistration,
  extendModal,
  setExtendModal,
  onSubmitExtend,
  quoteOpen,
  onCloseQuote,
  quoteForm,
  setQuoteForm,
  quoteResult,
  onRunQuote,
  orderForm,
  setOrderForm,
  onSubmitOrder,
  settlementSheet,
  onCloseSettlementSheet,
  payInitModal,
  setPayInitModal,
  onSubmitPayInit,
  inspectTx,
  onCloseInspectTx,
  bankConfirmModal,
  setBankConfirmModal,
  onSubmitBankConfirm,
  onCopyText,
}) => {
  const inputCls =
    'mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-sm font-medium text-[#0F172A] outline-none transition focus:border-[#0E3386] focus:bg-white focus:ring-2 focus:ring-[#0E3386]/15';

  const openHtmlCheckoutInTab = (formHtml: string) => {
    const blob = new Blob([formHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <>
      {/* 1. 新建渠道伙伴 / 城市独家代理 */}
      <NativeModalDialog
        open={Boolean(partnerForm)}
        title="新建 V2.1 渠道合作伙伴 / 城市独家代理"
        subtitle="普通合作伙伴 7.5 折（22,350 元，零代理费零任务）；城市独家代理 4 折（11,920 元，首批预付 35,760 元，同城唯一）"
        maxWidthClass="max-w-2xl"
        onClose={() => setPartnerForm(null)}
      >
        {partnerForm && (
          <form onSubmit={onSubmitPartner} className="space-y-4">
            <fieldset className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <legend className="px-1.5 text-xs font-black text-[#334155]">合作角色类型 *</legend>
              <div className="mt-1 grid gap-2.5 sm:grid-cols-2">
                <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${partnerForm.partner_type === 'ordinary_partner' ? 'border-[#0E3386] bg-[#EAEFFA]/60' : 'border-[#E2E8F0] bg-white'}`}>
                  <input
                    type="radio"
                    name="partner_type"
                    checked={partnerForm.partner_type === 'ordinary_partner'}
                    onChange={() => setPartnerForm((s) => (s ? { ...s, partner_type: 'ordinary_partner', initial_prepayment_yuan: '0.00' } : s))}
                    className="mt-1 accent-[#0E3386]"
                  />
                  <span>
                    <span className="block text-sm font-black text-[#0F172A]">普通合作伙伴（7.5 折）</span>
                    <span className="block text-xs text-[#64748B]">采购价 22,350 元/校/年 · 零代理费 · 零年任务</span>
                  </span>
                </label>
                <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${partnerForm.partner_type === 'city_exclusive_agent' ? 'border-[#EA5B18] bg-[#FFF3EC]' : 'border-[#E2E8F0] bg-white'}`}>
                  <input
                    type="radio"
                    name="partner_type"
                    checked={partnerForm.partner_type === 'city_exclusive_agent'}
                    onChange={() => setPartnerForm((s) => (s ? { ...s, partner_type: 'city_exclusive_agent', initial_prepayment_yuan: '35760.00' } : s))}
                    className="mt-1 accent-[#EA5B18]"
                  />
                  <span>
                    <span className="block text-sm font-black text-[#0F172A]">城市独家代理（4.0 折）</span>
                    <span className="block text-xs text-[#64748B]">结算价 11,920 元/校/年 · 首批预付 35,760 元（3 校）</span>
                  </span>
                </label>
              </div>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="p-name" className="block text-xs font-bold text-[#334155]">合作伙伴/代理公司全称 *</label>
                <input
                  id="p-name"
                  required
                  value={partnerForm.partner_name}
                  onChange={(e) => setPartnerForm((s) => (s ? { ...s, partner_name: e.target.value } : s))}
                  placeholder="例如：珠海智教科技有限公司"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="p-prov" className="block text-xs font-bold text-[#334155]">省份</label>
                <input
                  id="p-prov"
                  value={partnerForm.province}
                  onChange={(e) => setPartnerForm((s) => (s ? { ...s, province: e.target.value } : s))}
                  placeholder="例如：广东省"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="p-city" className="block text-xs font-bold text-[#334155]">
                  授权/所在城市 {partnerForm.partner_type === 'city_exclusive_agent' ? '*' : ''}
                </label>
                <input
                  id="p-city"
                  required={partnerForm.partner_type === 'city_exclusive_agent'}
                  value={partnerForm.city}
                  onChange={(e) => setPartnerForm((s) => (s ? { ...s, city: e.target.value } : s))}
                  placeholder="地级市/直辖市，如：珠海市"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="p-contact" className="block text-xs font-bold text-[#334155]">联系人</label>
                <input
                  id="p-contact"
                  value={partnerForm.contact_name}
                  onChange={(e) => setPartnerForm((s) => (s ? { ...s, contact_name: e.target.value } : s))}
                  placeholder="商务负责人姓名"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="p-phone" className="block text-xs font-bold text-[#334155]">联系电话</label>
                <input
                  id="p-phone"
                  type="tel"
                  value={partnerForm.contact_phone}
                  onChange={(e) => setPartnerForm((s) => (s ? { ...s, contact_phone: e.target.value } : s))}
                  placeholder="138xxxx0000"
                  className={inputCls}
                />
              </div>
            </div>

            {partnerForm.partner_type === 'city_exclusive_agent' && (
              <div className="space-y-3 rounded-2xl border border-[#F4C4AC] bg-[#FFF9F5] p-4">
                <div className="text-xs font-black text-[#9A3412]">城市独家授权范围、预付款与年度考核参数</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="p-scope" className="block text-xs font-bold text-[#334155]">授权范围模式</label>
                    <select
                      id="p-scope"
                      value={partnerForm.authorization_scope}
                      onChange={(e) => setPartnerForm((s) => (s ? { ...s, authorization_scope: e.target.value as 'city_wide' | 'custom_districts' } : s))}
                      className={inputCls}
                    >
                      <option value="city_wide">地级市全市独家（默认）</option>
                      <option value="custom_districts">直辖市/超大城市按区片授权</option>
                    </select>
                  </div>
                  {partnerForm.authorization_scope === 'custom_districts' && (
                    <div>
                      <label htmlFor="p-scope-desc" className="block text-xs font-bold text-[#334155]">授权区片说明 *</label>
                      <input
                        id="p-scope-desc"
                        required
                        value={partnerForm.scope_description}
                        onChange={(e) => setPartnerForm((s) => (s ? { ...s, scope_description: e.target.value } : s))}
                        placeholder="如：朝阳区、海淀区"
                        className={inputCls}
                      />
                    </div>
                  )}
                  <div>
                    <label htmlFor="p-prepay" className="block text-xs font-bold text-[#334155]">首批预付款（元）*</label>
                    <input
                      id="p-prepay"
                      type="text"
                      inputMode="decimal"
                      required
                      value={partnerForm.initial_prepayment_yuan}
                      onChange={(e) => setPartnerForm((s) => (s ? { ...s, initial_prepayment_yuan: e.target.value } : s))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="p-prepay-ref" className="block text-xs font-bold text-[#334155]">打款凭证/合同号</label>
                    <input
                      id="p-prepay-ref"
                      value={partnerForm.prepayment_reference_no}
                      onChange={(e) => setPartnerForm((s) => (s ? { ...s, prepayment_reference_no: e.target.value } : s))}
                      placeholder="例如：PREPAY-2026-001"
                      className={inputCls}
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="p-t90" className="block text-xs font-bold text-[#334155]">90 天考核（校）</label>
                    <input
                      id="p-t90"
                      type="number"
                      min={0}
                      max={200}
                      value={partnerForm.target_90d_schools}
                      onChange={(e) => setPartnerForm((s) => (s ? { ...s, target_90d_schools: Number(e.target.value) } : s))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="p-t180" className="block text-xs font-bold text-[#334155]">180 天考核（校）</label>
                    <input
                      id="p-t180"
                      type="number"
                      min={0}
                      max={200}
                      value={partnerForm.target_180d_schools}
                      onChange={(e) => setPartnerForm((s) => (s ? { ...s, target_180d_schools: Number(e.target.value) } : s))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="p-tyear" className="block text-xs font-bold text-[#334155]">年度任务目标（校）</label>
                    <input
                      id="p-tyear"
                      type="number"
                      min={0}
                      max={500}
                      value={partnerForm.annual_target_schools}
                      onChange={(e) => setPartnerForm((s) => (s ? { ...s, annual_target_schools: Number(e.target.value) } : s))}
                      className={inputCls}
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
                  <input
                    type="checkbox"
                    checked={partnerForm.renewal_counts_toward_quota}
                    onChange={(e) => setPartnerForm((s) => (s ? { ...s, renewal_counts_toward_quota: e.target.checked } : s))}
                    className="accent-[#0E3386]"
                  />
                  续费订单计入年度考核任务（默认按新签落地校统计，以协议约定为准）
                </label>
              </div>
            )}

            <div>
              <label htmlFor="p-notes" className="block text-xs font-bold text-[#334155]">备注</label>
              <textarea
                id="p-notes"
                rows={2}
                value={partnerForm.notes}
                onChange={(e) => setPartnerForm((s) => (s ? { ...s, notes: e.target.value } : s))}
                placeholder="授权协议补充约定或例外条款说明"
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPartnerForm(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">
                {busy ? '提交中…' : '确认创建伙伴档案'}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 2. 伙伴考核与不可变预付款账本详情 */}
      <NativeModalDialog
        open={Boolean(partnerDetail)}
        title={partnerDetail ? `${partnerDetail.partner.partner_name} · 考核与预付款账本` : ''}
        subtitle={partnerDetail ? `${partnerDetail.partner.partner_code} · ${partnerDetail.partner.city || '全国非独家'} · ${partnerDetail.partner.discount_rate_label} (${formatYuan(partnerDetail.partner.unit_purchase_price_yuan)}/校/年)` : ''}
        maxWidthClass="max-w-4xl"
        onClose={onClosePartnerDetail}
      >
        {partnerDetail && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <div className="text-xs font-bold text-[#64748B]">当前预付款余额</div>
                <div className="mt-1 font-mono text-xl font-black text-[#0E3386]">
                  {formatYuan(partnerDetail.partner.prepayment_balance_yuan)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">已累计抵扣 {formatYuan(partnerDetail.partner.prepayment_deducted_total_yuan)}</div>
              </div>
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <div className="text-xs font-bold text-[#64748B]">90天 / 180天 / 年度达标</div>
                <div className="mt-1 font-mono text-lg font-black text-[#0F172A]">
                  {partnerDetail.assessment.milestones.achieved_90d_schools}/{partnerDetail.assessment.milestones.target_90d_schools} ·{' '}
                  {partnerDetail.assessment.milestones.achieved_180d_schools}/{partnerDetail.assessment.milestones.target_180d_schools} ·{' '}
                  {partnerDetail.assessment.milestones.achieved_annual_schools}/{partnerDetail.assessment.milestones.annual_target_schools}
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">已授权 {partnerDetail.assessment.milestones.days_elapsed} 天（同校每年仅计 1 次）</div>
              </div>
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <div className="text-xs font-bold text-[#64748B]">直销 / 分销已开通</div>
                <div className="mt-1 font-mono text-xl font-black text-[#1D5C3B]">
                  {partnerDetail.assessment.direct_activated_schools} / {partnerDetail.assessment.distribution_activated_schools} 校
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">计入考核 {partnerDetail.assessment.counted_quota_schools} 校</div>
              </div>
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <div className="text-xs font-bold text-[#64748B]">累计毛利（市代 / 伙伴）</div>
                <div className="mt-1 font-mono text-base font-black text-[#EA5B18]">
                  {formatYuan(partnerDetail.assessment.financials.total_city_agent_margin_yuan)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  普通伙伴毛利 {formatYuan(partnerDetail.assessment.financials.total_partner_margin_yuan)}
                </div>
              </div>
            </div>

            <div>
              <h2 className="mb-2 text-sm font-black text-[#0F172A]">不可变预付款流水账本（最近 200 条）</h2>
              <div tabIndex={0} role="region" aria-label="预付款流水账本" className="max-h-72 overflow-auto rounded-2xl border border-[#E2E8F0]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-[#F8FAFC] text-[#475569]">
                    <tr className="border-b border-[#E2E8F0]">
                      <th className="px-3 py-2.5 font-bold">时间</th>
                      <th className="px-3 py-2.5 font-bold">类型</th>
                      <th className="px-3 py-2.5 font-bold">变动金额</th>
                      <th className="px-3 py-2.5 font-bold">变动后余额</th>
                      <th className="px-3 py-2.5 font-bold">关联订单/凭证</th>
                      <th className="px-3 py-2.5 font-bold">说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {partnerDetail.prepayment_ledger.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-[#94A3B8]">暂无预付款流水记录</td>
                      </tr>
                    ) : (
                      partnerDetail.prepayment_ledger.map((e) => (
                        <tr key={e.id} className="hover:bg-[#F8FAFC]">
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[#64748B]">{e.created_at.slice(0, 19).replace('T', ' ')}</td>
                          <td className="px-3 py-2 font-bold">{e.entry_type}</td>
                          <td className={`whitespace-nowrap px-3 py-2 font-mono font-bold ${e.delta_yuan >= 0 ? 'text-[#1D5C3B]' : 'text-[#B91C1C]'}`}>
                            {e.delta_yuan >= 0 ? `+${formatYuan(e.delta_yuan)}` : formatYuan(e.delta_yuan)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-bold text-[#0F172A]">{formatYuan(e.balance_after_yuan)}</td>
                          <td className="px-3 py-2 font-mono text-[#475569]">{e.order_id || e.reference_no || '—'}</td>
                          <td className="px-3 py-2 text-[#334155]">{e.detail}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {partnerDetail.partner.prior_rights_snapshot_json && (
              <details className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs">
                <summary className="cursor-pointer font-bold text-[#334155]">查看独家授权生效前「既有权益快照」(prior_rights_snapshot)</summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded-xl bg-slate-900 p-3 font-mono text-[11px] text-emerald-300">
                  {partnerDetail.partner.prior_rights_snapshot_json}
                </pre>
              </details>
            )}
          </div>
        )}
      </NativeModalDialog>

      {/* 3. 提交单校报备 */}
      <NativeModalDialog
        open={Boolean(regForm)}
        title="提交单校项目报备（30天保护 / 最长90天）"
        subtitle="系统按「城市 + 标准化校名」自动防撞单，并分配全生命周期唯一 school_code"
        onClose={() => setRegForm(null)}
      >
        {regForm && (
          <form onSubmit={onSubmitRegistration} className="space-y-3.5">
            <div>
              <label htmlFor="r-school" className="block text-xs font-bold text-[#334155]">报备学校全称 *</label>
              <input
                id="r-school"
                required
                value={regForm.school_name}
                onChange={(e) => setRegForm((s) => (s ? { ...s, school_name: e.target.value } : s))}
                placeholder="例如：珠海市香洲区实验小学"
                className={inputCls}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="r-prov" className="block text-xs font-bold text-[#334155]">省份</label>
                <input id="r-prov" value={regForm.province} onChange={(e) => setRegForm((s) => (s ? { ...s, province: e.target.value } : s))} placeholder="广东省" className={inputCls} />
              </div>
              <div>
                <label htmlFor="r-city" className="block text-xs font-bold text-[#334155]">城市 *</label>
                <input id="r-city" required value={regForm.city} onChange={(e) => setRegForm((s) => (s ? { ...s, city: e.target.value } : s))} placeholder="珠海市" className={inputCls} />
              </div>
              <div>
                <label htmlFor="r-dist" className="block text-xs font-bold text-[#334155]">区县</label>
                <input id="r-dist" value={regForm.district} onChange={(e) => setRegForm((s) => (s ? { ...s, district: e.target.value } : s))} placeholder="香洲区" className={inputCls} />
              </div>
            </div>
            <div>
              <label htmlFor="r-partner" className="block text-xs font-bold text-[#334155]">报备合作伙伴 *</label>
              <select
                id="r-partner"
                required
                value={regForm.reporting_partner_id}
                onChange={(e) => setRegForm((s) => (s ? { ...s, reporting_partner_id: e.target.value } : s))}
                className={inputCls}
              >
                <option value="">请选择报备伙伴…</option>
                {partners.filter((p) => p.status === 'active' || p.status === 'downgraded').map((p) => (
                  <option key={p.partner_id} value={p.partner_id}>
                    {p.partner_name}（{p.partner_type === 'city_exclusive_agent' ? '城市独家 4折' : '普通伙伴 7.5折'} · {p.city || '跨区'}）
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="r-prog" className="block text-xs font-bold text-[#334155]">当前推进进展说明</label>
              <textarea
                id="r-prog"
                rows={2}
                value={regForm.progress_summary}
                onChange={(e) => setRegForm((s) => (s ? { ...s, progress_summary: e.target.value } : s))}
                placeholder="例如：已完成信息科技教研组对接，预约下周三进校演示"
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-[#334155]">
              <input
                type="checkbox"
                checked={regForm.auto_approve}
                onChange={(e) => setRegForm((s) => (s ? { ...s, auto_approve: e.target.checked } : s))}
                className="accent-[#0E3386]"
              />
              提交时同步审批通过（立即开启 30 天单校保护期）
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRegForm(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">{busy ? '提交中…' : '提交报备'}</button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 4. 单校报备延期 */}
      <NativeModalDialog
        open={Boolean(extendModal)}
        title="申请单校报备保护期延期"
        subtitle={extendModal ? `${extendModal.reg.school_name} · 当前保护至 ${extendModal.reg.protection_end_date} · 累计上限 ${extendModal.reg.max_protection_end_date}（90天封顶）` : ''}
        onClose={() => setExtendModal(null)}
      >
        {extendModal && (
          <form onSubmit={onSubmitExtend} className="space-y-4">
            <div>
              <label htmlFor="ext-days" className="block text-xs font-bold text-[#334155]">本次延期天数（1–60 天）*</label>
              <input
                id="ext-days"
                type="number"
                min={1}
                max={60}
                required
                value={extendModal.extend_days}
                onChange={(e) => setExtendModal((s) => (s ? { ...s, extend_days: Number(e.target.value) } : s))}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="ext-ev" className="block text-xs font-bold text-[#334155]">推进凭证说明（演示 / 试用 / 立项审批记录）*</label>
              <textarea
                id="ext-ev"
                rows={3}
                required
                value={extendModal.evidence}
                onChange={(e) => setExtendModal((s) => (s ? { ...s, evidence: e.target.value } : s))}
                placeholder="例如：2026-12-26 已完成公开课试讲，校方已提交年度采购上会审批"
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-sm outline-none focus:border-[#0E3386] focus:bg-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setExtendModal(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">{busy ? '提交中…' : '确认延期'}</button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 5. V2.1 实时结算试算器 */}
      <NativeModalDialog
        open={quoteOpen}
        title="V2.1 渠道结算与毛利试算器"
        subtitle="按城市独家归属、伙伴类型与实际校方成交价实时计算元企结算、预付款抵扣及各级毛利"
        maxWidthClass="max-w-2xl"
        onClose={onCloseQuote}
      >
        <form onSubmit={onRunQuote} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="q-city" className="block text-xs font-bold text-[#334155]">学校所在城市 *</label>
              <input
                id="q-city"
                required
                value={quoteForm.city}
                onChange={(e) => setQuoteForm((s) => ({ ...s, city: e.target.value }))}
                placeholder="例如：珠海市"
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="q-partner" className="block text-xs font-bold text-[#334155]">签约伙伴（不选则直签/市代直销）</label>
              <select
                id="q-partner"
                value={quoteForm.signing_partner_id}
                onChange={(e) => setQuoteForm((s) => ({ ...s, signing_partner_id: e.target.value }))}
                className={inputCls}
              >
                <option value="">自动识别（城市独家直销 / 元企直签）</option>
                {partners.filter((p) => p.status === 'active' || p.status === 'downgraded').map((p) => (
                  <option key={p.partner_id} value={p.partner_id}>
                    {p.partner_name} ({p.discount_rate_label})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="q-price" className="block text-xs font-bold text-[#334155]">学校实际成交价（元）*</label>
              <input
                id="q-price"
                type="text"
                inputMode="decimal"
                required
                value={quoteForm.school_payment_yuan}
                onChange={(e) => setQuoteForm((s) => ({ ...s, school_payment_yuan: e.target.value }))}
                className={inputCls}
              />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#334155]">
              <input
                type="checkbox"
                checked={quoteForm.use_prepayment}
                onChange={(e) => setQuoteForm((s) => ({ ...s, use_prepayment: e.target.checked }))}
                className="accent-[#0E3386]"
              />
              优先使用可用预付款抵扣元企结算款
            </label>
            <button type="submit" disabled={busy} className="yq-btn-primary">
              <Calculator className="h-4 w-4" />
              {busy ? '试算中…' : '立即试算'}
            </button>
          </div>
        </form>

        {quoteResult && (
          <div className="mt-5 rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E3386] px-3 py-1 text-xs font-bold text-white">
                {DEAL_MODE_LABELS[quoteResult.deal_mode] || quoteResult.deal_mode}
              </span>
              <span className="text-xs font-semibold text-[#475569]">
                供货上游：{quoteResult.upstream_supplier_type === 'city_exclusive_agent' ? `城市独家代理（${quoteResult.city_agent_name || ''}）` : '元企科技'}
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-white p-3 ring-1 ring-[#E2E8F0]">
                <div className="text-[11px] font-bold text-[#64748B]">元企结算价</div>
                <div className="mt-0.5 font-mono text-lg font-black text-[#0E3386]">{formatYuan(quoteResult.yuanqee_settlement_yuan)}</div>
                <div className="text-[11px] text-[#64748B]">预付抵扣 {formatYuan(quoteResult.prepayment_deducted_yuan)} · 另付 {formatYuan(quoteResult.additional_payable_yuan)}</div>
              </div>
              <div className="rounded-xl bg-white p-3 ring-1 ring-[#E2E8F0]">
                <div className="text-[11px] font-bold text-[#64748B]">城市独家代理毛利</div>
                <div className="mt-0.5 font-mono text-lg font-black text-[#EA5B18]">{formatYuan(quoteResult.city_agent_margin_yuan)}</div>
                <div className="text-[11px] text-[#64748B]">抵扣后预付余额 {formatYuan(quoteResult.prepayment_balance_after_yuan)}</div>
              </div>
              <div className="rounded-xl bg-white p-3 ring-1 ring-[#E2E8F0]">
                <div className="text-[11px] font-bold text-[#64748B]">普通合作伙伴毛利</div>
                <div className="mt-0.5 font-mono text-lg font-black text-[#1D5C3B]">{formatYuan(quoteResult.partner_margin_yuan)}</div>
                <div className="text-[11px] text-[#64748B]">普通伙伴采购价 {formatYuan(quoteResult.partner_purchase_price_yuan)}</div>
              </div>
            </div>
          </div>
        )}
      </NativeModalDialog>

      {/* 6. 新建单校年度服务结算订单 */}
      <NativeModalDialog
        open={Boolean(orderForm)}
        title="创建 V2.1 单校年度服务结算订单"
        subtitle="自动校验保护期防跳单与单校 school_code 延续，标准配置 45 席 / 1 年期 EDU-S1"
        maxWidthClass="max-w-2xl"
        onClose={() => setOrderForm(null)}
      >
        {orderForm && (
          <form onSubmit={onSubmitOrder} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="o-school" className="block text-xs font-bold text-[#334155]">学校名称 *</label>
                <input
                  id="o-school"
                  required
                  value={orderForm.school_name}
                  onChange={(e) => setOrderForm((s) => (s ? { ...s, school_name: e.target.value } : s))}
                  placeholder="例如：珠海市香洲区实验小学"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="o-contract" className="block text-xs font-bold text-[#334155]">合同编号</label>
                <input
                  id="o-contract"
                  value={orderForm.contract_no}
                  onChange={(e) => setOrderForm((s) => (s ? { ...s, contract_no: e.target.value } : s))}
                  placeholder="例如：YQ-V21-2026-0002"
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="o-prov" className="block text-xs font-bold text-[#334155]">省份</label>
                <input id="o-prov" value={orderForm.province} onChange={(e) => setOrderForm((s) => (s ? { ...s, province: e.target.value } : s))} className={inputCls} />
              </div>
              <div>
                <label htmlFor="o-city" className="block text-xs font-bold text-[#334155]">城市 *</label>
                <input id="o-city" required value={orderForm.city} onChange={(e) => setOrderForm((s) => (s ? { ...s, city: e.target.value } : s))} className={inputCls} />
              </div>
              <div>
                <label htmlFor="o-partner" className="block text-xs font-bold text-[#334155]">签约伙伴</label>
                <select
                  id="o-partner"
                  value={orderForm.signing_partner_id}
                  onChange={(e) => setOrderForm((s) => (s ? { ...s, signing_partner_id: e.target.value } : s))}
                  className={inputCls}
                >
                  <option value="">元企直签 / 自动归属城市独家</option>
                  {partners.filter((p) => p.status === 'active' || p.status === 'downgraded').map((p) => (
                    <option key={p.partner_id} value={p.partner_id}>
                      {p.partner_name} ({p.discount_rate_label})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="o-btype" className="block text-xs font-bold text-[#334155]">业务类型</label>
                <select
                  id="o-btype"
                  value={orderForm.business_type}
                  onChange={(e) => setOrderForm((s) => (s ? { ...s, business_type: e.target.value as 'new_sign' | 'renewal' } : s))}
                  className={inputCls}
                >
                  <option value="new_sign">新签（首年年度服务）</option>
                  <option value="renewal">续费（次年延续服务）</option>
                </select>
              </div>
              <div>
                <label htmlFor="o-price" className="block text-xs font-bold text-[#334155]">学校实际成交价（元）*</label>
                <input
                  id="o-price"
                  type="text"
                  inputMode="decimal"
                  required
                  value={orderForm.school_payment_yuan}
                  onChange={(e) => setOrderForm((s) => (s ? { ...s, school_payment_yuan: e.target.value } : s))}
                  className={inputCls}
                />
              </div>
              <div>
                <label htmlFor="o-year" className="block text-xs font-bold text-[#334155]">考核年度</label>
                <input id="o-year" value={orderForm.assessment_year} onChange={(e) => setOrderForm((s) => (s ? { ...s, assessment_year: e.target.value } : s))} className={inputCls} />
              </div>
              <div>
                <label htmlFor="o-seats" className="block text-xs font-bold text-[#334155]">机房学生席位</label>
                <input id="o-seats" type="number" min={10} max={200} value={orderForm.student_seats} onChange={(e) => setOrderForm((s) => (s ? { ...s, student_seats: Number(e.target.value) } : s))} className={inputCls} />
              </div>
              <div>
                <label htmlFor="o-inv" className="block text-xs font-bold text-[#334155]">开票抬头</label>
                <input id="o-inv" value={orderForm.invoice_title} onChange={(e) => setOrderForm((s) => (s ? { ...s, invoice_title: e.target.value } : s))} placeholder="学校或渠道采购方抬头" className={inputCls} />
              </div>
            </div>
            <div>
              <label htmlFor="o-notes" className="block text-xs font-bold text-[#334155]">备注</label>
              <input id="o-notes" value={orderForm.notes} onChange={(e) => setOrderForm((s) => (s ? { ...s, notes: e.target.value } : s))} className={inputCls} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOrderForm(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">{busy ? '创建中…' : '创建结算订单'}</button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 7. V2.1 附表《单校报备与结算记录表》预览 */}
      <NativeModalDialog
        open={Boolean(settlementSheet)}
        title="V2.1 附表 · 单校报备与结算记录表"
        subtitle={settlementSheet ? `模板：${settlementSheet.template} · 当前状态：${settlementSheet.status}` : ''}
        maxWidthClass="max-w-3xl"
        onClose={onCloseSettlementSheet}
      >
        {settlementSheet && (
          <div className="space-y-4 text-xs">
            {[
              { title: '一、基本信息与渠道归属', icon: Building2, data: settlementSheet.basic_info },
              { title: '二、结算与预付款抵扣明细', icon: Banknote, data: settlementSheet.settlement_info },
              { title: '三、交付验收、考核与双人复核', icon: ShieldCheck, data: settlementSheet.delivery_and_assessment },
            ].map(({ title, icon: SectionIcon, data }) => (
              <section key={title} className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <h2 className="mb-3 flex items-center gap-1.5 text-sm font-black text-[#0F172A]">
                  <SectionIcon className="h-4 w-4 text-[#0E3386]" />
                  {title}
                </h2>
                <dl className="grid gap-2 sm:grid-cols-2">
                  {Object.entries(data).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-[#E2E8F0]/70">
                      <dt className="font-semibold text-[#64748B]">{k}</dt>
                      <dd className="truncate font-mono font-bold text-[#0F172A]">
                        {v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : String(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        )}
      </NativeModalDialog>

      {/* 8. 发起官方支付单（订单另付款 / 渠道预付款充值） */}
      <NativeModalDialog
        open={Boolean(payInitModal)}
        title={payInitModal?.mode === 'order' ? '发起官方支付单（单校结算款）' : '发起官方支付单（渠道预付款充值）'}
        subtitle={
          payInitModal?.mode === 'order'
            ? `订单 ${payInitModal.order?.order_id} · ${payInitModal.order?.school_name} · 元企结算 ${formatYuan(payInitModal.order?.yuanqee_settlement_yuan)}`
            : `伙伴 ${payInitModal?.partner?.partner_name} · 当前预付余额 ${formatYuan(payInitModal?.partner?.prepayment_balance_yuan)}`
        }
        onClose={() => setPayInitModal(null)}
      >
        {payInitModal && (
          <form onSubmit={onSubmitPayInit} className="space-y-4">
            <fieldset className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <legend className="px-1.5 text-xs font-black text-[#334155]">选择官方直连支付通道 *</legend>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {(
                  [
                    { id: 'bank_transfer', label: '对公银行转账', desc: '生成唯一附言码，电子回单核销（推荐大额 B2B）', Icon: Landmark },
                    { id: 'wechat_native', label: '微信支付 V3 扫码', desc: '官方 wechatpay-java Native 二维码', Icon: QrCode },
                    { id: 'alipay_page', label: '支付宝 PC 收银台', desc: '官方 alipay-sdk-java 电脑网站跳转', Icon: CreditCard },
                    { id: 'alipay_precreate', label: '支付宝当面付扫码', desc: '官方 alipay-sdk-java 扫码支付', Icon: QrCode },
                  ] as const
                ).map(({ id, label, desc, Icon }) => (
                  <label key={id} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${payInitModal.channel === id ? 'border-[#0E3386] bg-[#EAEFFA]/60' : 'border-[#E2E8F0] bg-white'}`}>
                    <input
                      type="radio"
                      name="pay_channel"
                      checked={payInitModal.channel === id}
                      onChange={() => setPayInitModal((s) => (s ? { ...s, channel: id } : s))}
                      className="mt-0.5 accent-[#0E3386]"
                    />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1 text-xs font-black text-[#0F172A]">
                        <Icon className="h-3.5 w-3.5 text-[#0E3386]" />
                        {label}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-[#64748B]">{desc}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {payInitModal.mode === 'order' ? (
              <label className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs font-semibold text-[#334155]">
                <input
                  type="checkbox"
                  checked={payInitModal.use_prepayment}
                  onChange={(e) => setPayInitModal((s) => (s ? { ...s, use_prepayment: e.target.checked } : s))}
                  className="accent-[#0E3386]"
                />
                优先抵扣渠道预付款（仅对抵扣后剩余另付现金发起支付单；若余款为 0 将提示零现金核销）
              </label>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="topup-amt" className="block text-xs font-bold text-[#334155]">充值金额（元）*</label>
                  <input
                    id="topup-amt"
                    type="text"
                    inputMode="decimal"
                    required
                    value={payInitModal.amount_yuan}
                    onChange={(e) => setPayInitModal((s) => (s ? { ...s, amount_yuan: e.target.value } : s))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="topup-detail" className="block text-xs font-bold text-[#334155]">款项说明</label>
                  <input
                    id="topup-detail"
                    value={payInitModal.detail}
                    onChange={(e) => setPayInitModal((s) => (s ? { ...s, detail: e.target.value } : s))}
                    placeholder="如：城市独家首批 3 校预付款"
                    className={inputCls}
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayInitModal(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">
                {busy
                  ? '正在调用通道…'
                  : payInitModal.mode === 'prepayment'
                    ? `生成支付单 ${formatYuan(Number(payInitModal.amount_yuan || 0))}`
                    : '生成官方支付单'}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 9. 支付单指引 / 二维码 / PC 收银台 */}
      <NativeModalDialog
        open={Boolean(inspectTx)}
        title="支付单收银指引与通道详情"
        subtitle={inspectTx ? `${inspectTx.payment_id} · 商户单号 ${inspectTx.out_trade_no}` : ''}
        onClose={onCloseInspectTx}
      >
        {inspectTx && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-4">
              <div>
                <div className="font-bold text-[#475569]">{inspectTx.subject}</div>
                <div className="mt-0.5 text-[#64748B]">通道：{CHANNEL_LABELS[inspectTx.channel] || inspectTx.channel} · 状态：{inspectTx.status}</div>
              </div>
              <div className="font-mono text-2xl font-black text-[#0E3386]">{formatYuan(inspectTx.amount_yuan)}</div>
            </div>

            {inspectTx.bank_instructions && (
              <div className="space-y-2 rounded-2xl border border-[#F4C4AC] bg-[#FFF9F5] p-4">
                <div className="flex items-center gap-1.5 text-sm font-black text-[#9A3412]">
                  <Landmark className="h-4 w-4" />
                  对公银行转账收款账户信息
                </div>
                <div className="grid gap-1.5 text-[#334155]">
                  <div>收款户名：<span className="font-bold">{inspectTx.bank_instructions.account_name}</span></div>
                  <div>开户银行：<span className="font-bold">{inspectTx.bank_instructions.bank_name}</span></div>
                  <div>对公账号：<span className="font-mono font-bold">{inspectTx.bank_instructions.account_number}</span></div>
                  <div className="flex items-center gap-2 pt-1">
                    汇款附言识别码：
                    <span className="rounded-lg bg-[#EA5B18] px-2.5 py-1 font-mono text-sm font-black text-white">
                      {inspectTx.bank_instructions.remittance_memo_code}
                    </span>
                    <button
                      type="button"
                      onClick={() => onCopyText(inspectTx.bank_instructions!.remittance_memo_code, '汇款附言码')}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 font-bold text-[#0E3386] ring-1 ring-[#C5D6F5] cursor-pointer"
                    >
                      <Copy className="h-3 w-3" /> 复制
                    </button>
                  </div>
                </div>
                <p className="pt-1 text-[11px] text-[#9A3412]">{inspectTx.bank_instructions.instruction}</p>
              </div>
            )}

            {inspectTx.code_url && (
              <div className="space-y-2 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="font-bold text-[#0F172A]">官方扫码支付链接（code_url）</div>
                <div className="break-all rounded-xl bg-white p-3 font-mono text-[11px] text-[#334155] ring-1 ring-[#E2E8F0]">
                  {inspectTx.code_url}
                </div>
                <button
                  type="button"
                  onClick={() => onCopyText(inspectTx.code_url!, '支付二维码链接')}
                  className="yq-btn-secondary"
                >
                  <Copy className="h-3.5 w-3.5" /> 复制支付链接
                </button>
              </div>
            )}

            {inspectTx.form_html && (
              <div className="flex items-center justify-between rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA]/50 p-4">
                <span className="font-bold text-[#0E3386]">支付宝电脑网站官方收银台表单已就绪</span>
                <button type="button" onClick={() => openHtmlCheckoutInTab(inspectTx.form_html!)} className="yq-btn-primary">
                  <ExternalLink className="h-4 w-4" /> 新窗口打开支付宝收银台
                </button>
              </div>
            )}

            {inspectTx.failure_reason && (
              <div className="flex items-start gap-2 rounded-xl border border-[#F5BDBD] bg-[#FEECEB] p-3 text-[#B91C1C]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{inspectTx.failure_reason}</span>
              </div>
            )}
          </div>
        )}
      </NativeModalDialog>

      {/* 10. 对公银行回单财务核销 */}
      <NativeModalDialog
        open={Boolean(bankConfirmModal)}
        title="对公银行转账电子回单核销"
        subtitle={bankConfirmModal ? `${bankConfirmModal.tx.payment_id} · 附言码 ${bankConfirmModal.tx.bank_memo_code || '—'} · 应收 ${formatYuan(bankConfirmModal.tx.amount_yuan)}` : ''}
        onClose={() => setBankConfirmModal(null)}
      >
        {bankConfirmModal && (
          <form onSubmit={onSubmitBankConfirm} className="space-y-3.5">
            <div>
              <label htmlFor="bc-ref" className="block text-xs font-bold text-[#334155]">银行电子回单号 / 流水号 *</label>
              <input
                id="bc-ref"
                required
                value={bankConfirmModal.bank_voucher_ref}
                onChange={(e) => setBankConfirmModal((s) => (s ? { ...s, bank_voucher_ref: e.target.value } : s))}
                placeholder="例如：CCB-20261228-88001234"
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="bc-payer" className="block text-xs font-bold text-[#334155]">付款单位户名 / 账号尾号</label>
              <input
                id="bc-payer"
                value={bankConfirmModal.payer_account}
                onChange={(e) => setBankConfirmModal((s) => (s ? { ...s, payer_account: e.target.value } : s))}
                placeholder="例如：珠海智教科技有限公司"
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="bc-inv" className="block text-xs font-bold text-[#334155]">开票抬头（可选）</label>
              <input
                id="bc-inv"
                value={bankConfirmModal.invoice_title}
                onChange={(e) => setBankConfirmModal((s) => (s ? { ...s, invoice_title: e.target.value } : s))}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="bc-note" className="block text-xs font-bold text-[#334155]">财务核销备注</label>
              <input
                id="bc-note"
                value={bankConfirmModal.note}
                onChange={(e) => setBankConfirmModal((s) => (s ? { ...s, note: e.target.value } : s))}
                className={inputCls}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setBankConfirmModal(null)} className="yq-btn-secondary">取消</button>
              <button type="submit" disabled={busy} className="yq-btn-primary">
                <CheckCircle2 className="h-4 w-4" />
                {busy ? '核销入账中…' : `确认收款 ${formatYuan(bankConfirmModal.tx.amount_yuan)}`}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>
    </>
  );
};
