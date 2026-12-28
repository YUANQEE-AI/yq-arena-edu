import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Plus,
  Receipt,
  Search,
} from 'lucide-react';
import { formatYuan, NativeModalDialog } from './HqBillingModals';
import type { HqBillingOrder, HqChannelConfigsResp, HqFinanceInvoice } from './hq-types';

export interface CreateInvoiceFormState {
  order_id: string;
  invoice_type: 'vat_normal' | 'vat_special';
  buyer_title: string;
  buyer_tax_no: string;
  buyer_bank_info: string;
  buyer_address_phone: string;
  buyer_email: string;
  amount_yuan: string;
  tax_rate_bps: number;
  notes: string;
}

interface HqFinanceInvoicesPanelProps {
  invoices: HqFinanceInvoice[];
  orders: HqBillingOrder[];
  policy: HqChannelConfigsResp['finance_policy'] | null;
  canMutate: boolean;
  isSuperAdmin: boolean;
  busy: boolean;
  createForm: CreateInvoiceFormState | null;
  setCreateForm: React.Dispatch<React.SetStateAction<CreateInvoiceFormState | null>>;
  onCreateInvoice: (form: CreateInvoiceFormState) => Promise<void>;
  onIssueInvoice: (
    invoiceId: string,
    payload: { invoice_code: string; invoice_no: string; pdf_url: string; notes: string },
  ) => Promise<void>;
  onReverseInvoice: (invoice: HqFinanceInvoice) => void;
  onExportInvoicesCsv: () => void;
}

const INV_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  requested: { label: '待开票', cls: 'bg-[#FEF6E7] text-[#9A5B13]' },
  issued: { label: '已开具', cls: 'bg-[#E9F5EE] text-[#1D5C3B]' },
  red_reversed: { label: '已红冲', cls: 'bg-[#FEECEB] text-[#B91C1C]' },
  rejected: { label: '已驳回', cls: 'bg-[#F1F5F9] text-[#64748B]' },
};

const TAX_RATE_OPTIONS = [
  { bps: 600, label: '6%（信息技术/软件服务）' },
  { bps: 300, label: '3%（小规模征收率）' },
  { bps: 100, label: '1%（阶段性优惠征收率）' },
  { bps: 1300, label: '13%（软件产品/硬件销售）' },
  { bps: 0, label: '0%（免税/不征税）' },
];

export function computeVatPreview(amountYuanStr: string, taxRateBps: number) {
  const amt = Number(amountYuanStr);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { amount: 0, net: 0, tax: 0 };
  }
  const amountFen = Math.round(amt * 100);
  const netFen = Math.round((amountFen * 10000) / (10000 + Math.max(0, taxRateBps)));
  const taxFen = amountFen - netFen;
  return { amount: amountFen / 100, net: netFen / 100, tax: taxFen / 100 };
}

export const HqFinanceInvoicesPanel: React.FC<HqFinanceInvoicesPanelProps> = ({
  invoices,
  orders,
  policy,
  canMutate,
  isSuperAdmin,
  busy,
  createForm,
  setCreateForm,
  onCreateInvoice,
  onIssueInvoice,
  onReverseInvoice,
  onExportInvoicesCsv,
}) => {
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [issueModal, setIssueModal] = useState<{
    invoice: HqFinanceInvoice;
    invoice_code: string;
    invoice_no: string;
    pdf_url: string;
    notes: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const kw = searchText.trim().toLowerCase();
    return invoices.filter((i) => {
      if (statusFilter !== 'all' && i.status !== statusFilter) return false;
      if (!kw) return true;
      return (
        i.invoice_id.toLowerCase().includes(kw) ||
        i.buyer_title.toLowerCase().includes(kw) ||
        (i.invoice_no ?? '').toLowerCase().includes(kw) ||
        (i.order_id ?? '').toLowerCase().includes(kw) ||
        (i.school_code ?? '').toLowerCase().includes(kw)
      );
    });
  }, [invoices, statusFilter, searchText]);

  const vatPreview = useMemo(
    () =>
      createForm
        ? computeVatPreview(createForm.amount_yuan, createForm.tax_rate_bps)
        : { amount: 0, net: 0, tax: 0 },
    [createForm],
  );

  const openBlankInvoiceModal = () => {
    setCreateForm({
      order_id: '',
      invoice_type: policy?.default_invoice_type ?? 'vat_normal',
      buyer_title: '',
      buyer_tax_no: '',
      buyer_bank_info: '',
      buyer_address_phone: '',
      buyer_email: '',
      amount_yuan: '29800.00',
      tax_rate_bps: policy?.default_tax_rate_bps ?? 600,
      notes: '',
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <search className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="search"
              name="invoice_q"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索购方抬头、发票号、订单号或学校编码…"
              aria-label="搜索增值税发票台账"
              className="h-9 w-72 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-3 text-xs outline-none focus:border-[#0E3386] focus:bg-white"
            />
          </div>
          <select
            name="invoice_status"
            aria-label="按开票状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A]"
          >
            <option value="all">全部开票状态</option>
            <option value="requested">待开票申请</option>
            <option value="issued">已开具</option>
            <option value="red_reversed">已红冲</option>
            <option value="rejected">已驳回</option>
          </select>
        </search>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onExportInvoicesCsv} className="yq-btn-secondary">
            <FileSpreadsheet className="h-4 w-4" />
            导出发票台账 CSV
          </button>
          {canMutate && (
            <button type="button" onClick={openBlankInvoiceModal} className="yq-btn-primary">
              <Plus className="h-4 w-4" />
              申请开票
            </button>
          )}
        </div>
      </div>

      {/* 销方信息提示条 */}
      {policy && (
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs text-[#475569]">
          <span className="font-bold text-[#0F172A]">当前销方抬头：</span>
          {policy.seller_company_name || '未配置'}
          {policy.seller_tax_no ? ` · 销方税号 ${policy.seller_tax_no}` : '（可在「收款渠道配置 → 财务开票策略」补充销方税号与开票地址）'}
          {' · '}默认税率 <span className="font-mono font-bold text-[#0E3386]">{(policy.default_tax_rate_bps / 100).toFixed(2)}%</span>
        </div>
      )}

      <div tabIndex={0} role="region" aria-label="B2B 增值税发票与销项税台账表" className="max-h-[540px] overflow-auto rounded-2xl border border-[#E2E8F0]">
        <table className="w-full min-w-[1060px] border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
            <tr className="border-b border-[#E2E8F0]">
              <th scope="col" className="px-3.5 py-3 font-bold">发票单号 / 关联订单</th>
              <th scope="col" className="px-3.5 py-3 font-bold">票种与购方抬头 / 税号</th>
              <th scope="col" className="px-3.5 py-3 font-bold">含税 / 不含税 / 销项税（元）</th>
              <th scope="col" className="px-3.5 py-3 font-bold">状态与发票号码</th>
              <th scope="col" className="px-3.5 py-3 font-bold">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-[#94A3B8]">
                  <Receipt className="mx-auto mb-1.5 h-5 w-5 opacity-60" />
                  暂无增值税发票记录，可点击右上角「申请开票」或在结算订单行点击「申请开票」
                </td>
              </tr>
            ) : (
              filtered.map((inv) => {
                const badge = INV_STATUS_BADGE[inv.status] ?? { label: inv.status, cls: 'bg-[#F1F5F9] text-[#475569]' };
                return (
                  <tr key={inv.invoice_id} className="align-top hover:bg-[#F8FAFC]/80">
                    <td className="px-3.5 py-3 font-mono">
                      <div className="font-black text-[#0F172A]">{inv.invoice_id}</div>
                      {inv.order_id && <div className="mt-0.5 text-[11px] text-[#0E3386]">订单：{inv.order_id}</div>}
                      {inv.school_code && <div className="text-[11px] text-[#64748B]">{inv.school_code}</div>}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
                            inv.invoice_type === 'vat_special'
                              ? 'bg-[#FFF3EC] text-[#C2410C]'
                              : 'bg-[#EAEFFA] text-[#0E3386]'
                          }`}
                        >
                          {inv.invoice_type === 'vat_special' ? '专票' : '普票'}
                        </span>
                        <span className="font-bold text-[#0F172A]">{inv.buyer_title}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#475569]">
                        税号：{inv.buyer_tax_no || '—'}
                      </div>
                      {inv.buyer_email && <div className="text-[11px] text-[#64748B]">收票邮箱：{inv.buyer_email}</div>}
                    </td>
                    <td className="px-3.5 py-3 font-mono">
                      <div className="font-black text-[#0F172A]">
                        含税 {formatYuan(inv.amount_yuan)}{' '}
                        <span className="text-[11px] font-normal text-[#64748B]">({inv.tax_rate_pct}%)</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#475569]">
                        不含税 {formatYuan(inv.net_amount_yuan)} · 销项税{' '}
                        <span className="font-bold text-[#EA5B18]">{formatYuan(inv.tax_amount_yuan)}</span>
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>{badge.label}</span>
                      {inv.invoice_no && (
                        <div className="mt-1 font-mono text-[11px] font-bold text-[#1D5C3B]">
                          号码：{inv.invoice_no}
                          {inv.invoice_code ? ` (代码 ${inv.invoice_code})` : ''}
                        </div>
                      )}
                      {inv.issued_at && (
                        <div className="font-mono text-[11px] text-[#64748B]">
                          {inv.issued_by} · {inv.issued_at.slice(0, 16).replace('T', ' ')}
                        </div>
                      )}
                      {inv.red_reason && (
                        <div className="mt-1 text-[11px] font-semibold text-[#B91C1C]">红冲/驳回：{inv.red_reason}</div>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {canMutate && inv.status === 'requested' && (
                          <button
                            type="button"
                            onClick={() =>
                              setIssueModal({
                                invoice: inv,
                                invoice_code: '',
                                invoice_no: '',
                                pdf_url: '',
                                notes: '',
                              })
                            }
                            className="rounded-lg bg-[#16A34A] px-2.5 py-1 font-bold text-white hover:bg-[#15803D] cursor-pointer"
                          >
                            登记开票
                          </button>
                        )}
                        {inv.pdf_url && (
                          <a
                            href={inv.pdf_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-[#EAEFFA] px-2 py-1 font-bold text-[#0E3386] hover:bg-[#dce7fa]"
                          >
                            电子票
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {isSuperAdmin && (inv.status === 'requested' || inv.status === 'issued') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onReverseInvoice(inv)}
                            className="rounded-lg bg-[#FEECEB] px-2 py-1 font-bold text-[#B91C1C] hover:bg-[#fddad7] cursor-pointer"
                          >
                            {inv.status === 'issued' ? '红冲作废' : '驳回申请'}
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

      {/* 原生 <dialog>：提交 B2B 增值税发票申请 */}
      <NativeModalDialog
        open={Boolean(createForm)}
        title="提交 B2B 增值税发票申请"
        subtitle="支持从结算订单一键回填抬头与金额；保存时购方税号/开户行均通过 AES-256-GCM 密文落库"
        maxWidthClass="max-w-2xl"
        onClose={() => setCreateForm(null)}
      >
        {createForm && (
          <form
            aria-label="提交增值税发票申请"
            onSubmit={(e) => {
              e.preventDefault();
              void onCreateInvoice(createForm);
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="inv-order-select" className="block text-xs font-bold text-[#334155]">
                关联结算订单（可选，选中后自动回填）
              </label>
              <select
                id="inv-order-select"
                name="order_id"
                value={createForm.order_id}
                onChange={(e) => {
                  const oid = e.target.value;
                  const ord = orders.find((o) => o.order_id === oid);
                  setCreateForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          order_id: oid,
                          buyer_title: ord ? ord.invoice_title || ord.school_name : prev.buyer_title,
                          amount_yuan: ord ? String(ord.yuanqee_settlement_yuan) : prev.amount_yuan,
                        }
                      : prev,
                  );
                }}
                className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-sm font-medium text-[#0F172A]"
              >
                <option value="">不关联特定订单（手动填报）</option>
                {orders.map((o) => (
                  <option key={o.order_id} value={o.order_id}>
                    {o.order_id} · {o.school_name} · 元企结算 {formatYuan(o.yuanqee_settlement_yuan)}
                    {o.invoice_no ? ` [已开 ${o.invoice_no}]` : ''}
                  </option>
                ))}
              </select>
            </div>

            <fieldset className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <legend className="px-1 text-xs font-bold text-[#334155]">发票类型 *</legend>
              <div className="mt-1 flex flex-wrap gap-5 text-sm font-bold text-[#0F172A]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="invoice_type"
                    value="vat_normal"
                    checked={createForm.invoice_type === 'vat_normal'}
                    onChange={() => setCreateForm((p) => (p ? { ...p, invoice_type: 'vat_normal' } : p))}
                    className="h-4 w-4 accent-[#0E3386]"
                  />
                  增值税普通发票（普票）
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="invoice_type"
                    value="vat_special"
                    checked={createForm.invoice_type === 'vat_special'}
                    onChange={() => setCreateForm((p) => (p ? { ...p, invoice_type: 'vat_special' } : p))}
                    className="h-4 w-4 accent-[#0E3386]"
                  />
                  增值税专用发票（专票，必填税号）
                </label>
              </div>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="inv-buyer-title" className="block text-xs font-bold text-[#334155]">
                  购方开票抬头 <span aria-hidden="true">*</span>
                </label>
                <input
                  id="inv-buyer-title"
                  name="buyer_title"
                  required
                  value={createForm.buyer_title}
                  onChange={(e) => setCreateForm((p) => (p ? { ...p, buyer_title: e.target.value } : p))}
                  placeholder="学校全称或渠道合作企业全称"
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-buyer-tax" className="block text-xs font-bold text-[#334155]">
                  纳税人识别号 {createForm.invoice_type === 'vat_special' && <span aria-hidden="true">*</span>}
                </label>
                <input
                  id="inv-buyer-tax"
                  name="buyer_tax_no"
                  required={createForm.invoice_type === 'vat_special'}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={createForm.buyer_tax_no}
                  onChange={(e) => setCreateForm((p) => (p ? { ...p, buyer_tax_no: e.target.value } : p))}
                  placeholder="18 位统一社会信用代码"
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-amount" className="block text-xs font-bold text-[#334155]">
                  含税开票金额（元） <span aria-hidden="true">*</span>
                </label>
                <input
                  id="inv-amount"
                  name="amount_yuan"
                  type="text"
                  inputMode="decimal"
                  required
                  value={createForm.amount_yuan}
                  onChange={(e) => setCreateForm((p) => (p ? { ...p, amount_yuan: e.target.value } : p))}
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label htmlFor="inv-tax-rate" className="block text-xs font-bold text-[#334155]">
                  适用增值税税率
                </label>
                <select
                  id="inv-tax-rate"
                  name="tax_rate_bps"
                  value={createForm.tax_rate_bps}
                  onChange={(e) => setCreateForm((p) => (p ? { ...p, tax_rate_bps: Number(e.target.value) } : p))}
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm font-bold"
                >
                  {TAX_RATE_OPTIONS.map((opt) => (
                    <option key={opt.bps} value={opt.bps}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 实时价税分离预览 */}
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#C5D6F5] bg-[#F5F8FF] p-3 font-mono text-xs">
              <div>
                <div className="text-[#475569]">含税总额</div>
                <div className="mt-0.5 text-sm font-black text-[#0F172A]">{formatYuan(vatPreview.amount)}</div>
              </div>
              <div>
                <div className="text-[#475569]">不含税收入</div>
                <div className="mt-0.5 text-sm font-black text-[#0E3386]">{formatYuan(vatPreview.net)}</div>
              </div>
              <div>
                <div className="text-[#475569]">销项税额</div>
                <div className="mt-0.5 text-sm font-black text-[#EA5B18]">{formatYuan(vatPreview.tax)}</div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="inv-buyer-bank" className="block text-xs font-bold text-[#334155]">
                  购方开户行与账号（专票建议填写）
                </label>
                <input
                  id="inv-buyer-bank"
                  name="buyer_bank_info"
                  value={createForm.buyer_bank_info}
                  onChange={(e) => setCreateForm((p) => (p ? { ...p, buyer_bank_info: e.target.value } : p))}
                  placeholder="开户银行 + 银行账号"
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="inv-buyer-email" className="block text-xs font-bold text-[#334155]">
                  电子发票交付邮箱
                </label>
                <input
                  id="inv-buyer-email"
                  name="buyer_email"
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  autoCapitalize="none"
                  value={createForm.buyer_email}
                  onChange={(e) => setCreateForm((p) => (p ? { ...p, buyer_email: e.target.value } : p))}
                  placeholder="finance@school.edu.cn"
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="inv-buyer-addr" className="block text-xs font-bold text-[#334155]">
                购方注册地址与电话
              </label>
              <input
                id="inv-buyer-addr"
                name="buyer_address_phone"
                value={createForm.buyer_address_phone}
                onChange={(e) => setCreateForm((p) => (p ? { ...p, buyer_address_phone: e.target.value } : p))}
                placeholder="地址与联系电话"
                className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="inv-notes" className="block text-xs font-bold text-[#334155]">
                开票备注
              </label>
              <textarea
                id="inv-notes"
                name="notes"
                rows={2}
                value={createForm.notes}
                onChange={(e) => setCreateForm((p) => (p ? { ...p, notes: e.target.value } : p))}
                placeholder="例如：开票品名、交付日期或分期合同说明"
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreateForm(null)} className="yq-btn-secondary">
                取消
              </button>
              <button type="submit" disabled={busy} className="yq-btn-primary">
                {busy ? '提交中…' : '提交开票申请'}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>

      {/* 原生 <dialog>：财务登记开票号码并自动回写订单 */}
      <NativeModalDialog
        open={Boolean(issueModal)}
        title={`财务登记开票 · ${issueModal?.invoice.invoice_id ?? ''}`}
        subtitle={
          issueModal
            ? `${issueModal.invoice.buyer_title} · 含税 ${formatYuan(issueModal.invoice.amount_yuan)}（登记后自动回写关联结算订单发票号）`
            : undefined
        }
        onClose={() => setIssueModal(null)}
      >
        {issueModal && (
          <form
            aria-label="财务登记开票信息"
            onSubmit={(e) => {
              e.preventDefault();
              void onIssueInvoice(issueModal.invoice.invoice_id, {
                invoice_code: issueModal.invoice_code,
                invoice_no: issueModal.invoice_no,
                pdf_url: issueModal.pdf_url,
                notes: issueModal.notes,
              }).then(() => setIssueModal(null));
            }}
            className="space-y-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="issue-inv-no" className="block text-xs font-bold text-[#334155]">
                  发票号码（数电票 20 位或纸票号码） <span aria-hidden="true">*</span>
                </label>
                <input
                  id="issue-inv-no"
                  name="invoice_no"
                  required
                  spellCheck={false}
                  autoCapitalize="none"
                  value={issueModal.invoice_no}
                  onChange={(e) => setIssueModal((m) => (m ? { ...m, invoice_no: e.target.value } : m))}
                  placeholder="例如：26442000123456789012"
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm font-bold"
                />
              </div>
              <div>
                <label htmlFor="issue-inv-code" className="block text-xs font-bold text-[#334155]">
                  发票代码（数电票可留空）
                </label>
                <input
                  id="issue-inv-code"
                  name="invoice_code"
                  spellCheck={false}
                  autoCapitalize="none"
                  value={issueModal.invoice_code}
                  onChange={(e) => setIssueModal((m) => (m ? { ...m, invoice_code: e.target.value } : m))}
                  placeholder="如：044002600111"
                  className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="issue-inv-pdf" className="block text-xs font-bold text-[#334155]">
                电子发票归档下载链接（可选）
              </label>
              <input
                id="issue-inv-pdf"
                name="pdf_url"
                type="url"
                spellCheck={false}
                autoCapitalize="none"
                value={issueModal.pdf_url}
                onChange={(e) => setIssueModal((m) => (m ? { ...m, pdf_url: e.target.value } : m))}
                placeholder="https://..."
                className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm"
              />
            </div>

            <div>
              <label htmlFor="issue-inv-notes" className="block text-xs font-bold text-[#334155]">
                开票登记说明
              </label>
              <input
                id="issue-inv-notes"
                name="notes"
                value={issueModal.notes}
                onChange={(e) => setIssueModal((m) => (m ? { ...m, notes: e.target.value } : m))}
                placeholder="例如：已通过数电票平台开具并发送至学校财务邮箱"
                className="mt-1 h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIssueModal(null)} className="yq-btn-secondary">
                取消
              </button>
              <button type="submit" disabled={busy || !issueModal.invoice_no.trim()} className="yq-btn-primary">
                <CheckCircle2 className="h-4 w-4" />
                {busy ? '登记中…' : '确认开票并同步订单'}
              </button>
            </div>
          </form>
        )}
      </NativeModalDialog>
    </div>
  );
};
