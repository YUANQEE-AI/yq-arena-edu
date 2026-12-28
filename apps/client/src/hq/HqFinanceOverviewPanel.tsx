import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  CreditCard,
  FileSpreadsheet,
  Receipt,
  Settings,
  TrendingUp,
} from 'lucide-react';
import { CHANNEL_LABELS, DEAL_MODE_LABELS, formatYuan } from './HqBillingModals';
import type { HqBillingOrder, HqFinanceOverviewResp, HqPaymentChannelsResp } from './hq-types';

interface HqFinanceOverviewPanelProps {
  overview: HqFinanceOverviewResp | null;
  channelsResp: HqPaymentChannelsResp | null;
  orders: HqBillingOrder[];
  canMutate: boolean;
  onInitiateOrderPayment: (order: HqBillingOrder) => void;
  onDirectVerifyOrder: (order: HqBillingOrder) => void;
  onExportJournalCsv: () => void;
  onJumpChannelSettings: () => void;
  onJumpInvoices: () => void;
}

const AGING_BADGE: Record<'0_7d' | '8_30d' | 'over_30d', { label: string; cls: string }> = {
  '0_7d': { label: '0–7 天（正常账期）', cls: 'bg-[#E9F5EE] text-[#1D5C3B]' },
  '8_30d': { label: '8–30 天（需跟进）', cls: 'bg-[#FEF6E7] text-[#9A5B13]' },
  over_30d: { label: '超 30 天（逾期预警）', cls: 'bg-[#FEECEB] text-[#B91C1C]' },
};

const CHANNEL_BAR_COLORS: Record<string, string> = {
  wechat_native: 'bg-[#07C160]',
  alipay_page: 'bg-[#1677FF]',
  alipay_precreate: 'bg-[#38BDF8]',
  bank_transfer: 'bg-[#0E3386]',
};

export const HqFinanceOverviewPanel: React.FC<HqFinanceOverviewPanelProps> = ({
  overview,
  channelsResp,
  orders,
  canMutate,
  onInitiateOrderPayment,
  onDirectVerifyOrder,
  onExportJournalCsv,
  onJumpChannelSettings,
  onJumpInvoices,
}) => {
  const kpis = overview?.kpis;
  const trend = overview?.monthly_trend ?? [];
  const breakdown = overview?.channel_breakdown ?? [];
  const arRows = overview?.accounts_receivable ?? [];
  const orderById = new Map(orders.map((o) => [o.order_id, o]));

  const maxTrendVal = Math.max(
    1,
    ...trend.map((m) => Math.max(m.contract_yuan, m.cash_in_yuan, m.yuanqee_settled_yuan, m.invoiced_yuan)),
  );

  return (
    <div className="space-y-5">
      {/* 顶栏操作条：通道就绪概览 + 一键导出总账 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-black text-[#0F172A]">在线收款通道状态：</span>
          {(channelsResp?.channels ?? []).map((ch) => (
            <span
              key={ch.display_name}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-bold ${
                ch.configured ? 'bg-[#E9F5EE] text-[#1D5C3B]' : 'bg-[#FEF6E7] text-[#9A5B13]'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${ch.configured ? 'bg-[#16A34A]' : 'bg-[#D97706]'}`} />
              {ch.display_name}：{ch.configured ? '已就绪' : '待配置'}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onJumpChannelSettings} className="yq-btn-secondary">
            <Settings className="h-3.5 w-3.5" />
            配置收款渠道
          </button>
          <button type="button" onClick={onExportJournalCsv} className="yq-btn-primary">
            <FileSpreadsheet className="h-3.5 w-3.5" />
            导出财务总账 CSV
          </button>
        </div>
      </div>

      {/* 核心财务经营指标 4+4 */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[#0E3386]">
            <span>现金净流入（实收 - 退款）</span>
            <TrendingUp className="h-4 w-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-black text-[#0E3386]">
            {formatYuan(kpis?.net_cash_flow_yuan)}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#475569]">
            <span>累计实收 {formatYuan(kpis?.total_cash_in_yuan)}</span>
            <span className="text-[#B91C1C]">退款 {formatYuan(kpis?.total_refunded_yuan)}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[#475569]">
            <span>合同总额 / 元企已结算</span>
            <CreditCard className="h-4 w-4 text-[#0E3386]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-black text-[#0F172A]">
            {formatYuan(kpis?.total_yuanqee_settled_yuan)}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#64748B]">
            <span>校园合同额 {formatYuan(kpis?.total_contract_yuan)}</span>
            <span>预付池 {formatYuan(kpis?.prepayment_pool_yuan)}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#F4D9A6] bg-[#FFFBF2] p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[#9A5B13]">
            <span>应收账款 AR（未收款）</span>
            <Clock className="h-4 w-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-black text-[#9A5B13]">
            {formatYuan(kpis?.ar_unpaid_yuan)}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-2 text-[11px] text-[#64748B]">
            <span>共 {kpis?.ar_unpaid_count ?? 0} 笔</span>
            <span>0–7d: {formatYuan(kpis?.ar_0_7d_yuan)}</span>
            {(kpis?.ar_over_30d_yuan ?? 0) > 0 && (
              <span className="font-bold text-[#B91C1C]">超30天: {formatYuan(kpis?.ar_over_30d_yuan)}</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-bold text-[#475569]">
            <span>已开发票与销项税额</span>
            <button
              type="button"
              onClick={onJumpInvoices}
              className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#0E3386] hover:underline cursor-pointer"
            >
              发票管理
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
          <div className="mt-2 font-mono text-2xl font-black text-[#1D5C3B]">
            {formatYuan(kpis?.issued_invoice_yuan)}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#64748B]">
            <span>不含税 {formatYuan(kpis?.issued_net_revenue_yuan)}</span>
            <span>销项税 {formatYuan(kpis?.issued_output_tax_yuan)}</span>
          </div>
          {(kpis?.pending_invoice_count ?? 0) > 0 && (
            <div className="mt-1 text-[11px] font-bold text-[#EA5B18]">
              待开票申请：{kpis?.pending_invoice_count} 笔（{formatYuan(kpis?.pending_invoice_yuan)}）
            </div>
          )}
        </div>
      </div>

      {/* 中部两列：收款渠道占比 + 近 6 月经营收支趋势 */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-[#0F172A]">各收款通道实收占比</h2>
            <span className="text-[11px] text-[#64748B]">按实际到账现金流水统计</span>
          </div>
          <div className="mt-4 space-y-3">
            {breakdown.map((ch) => (
              <div key={ch.channel} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#334155]">{CHANNEL_LABELS[ch.channel] || ch.channel}</span>
                  <span className="font-mono font-bold text-[#0F172A]">
                    {formatYuan(ch.amount_yuan)}
                    <span className="ml-1.5 text-[11px] font-normal text-[#64748B]">
                      ({ch.count} 笔 · {ch.share_pct.toFixed(1)}%)
                    </span>
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EFF3F8]">
                  <div
                    className={`h-full rounded-full transition-all ${CHANNEL_BAR_COLORS[ch.channel] || 'bg-[#0E3386]'}`}
                    style={{ width: `${Math.min(100, Math.max(ch.amount_yuan > 0 ? 4 : 0, ch.share_pct))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl bg-[#F8FAFC] p-3 text-[11px] text-[#475569]">
            <div className="font-bold text-[#0F172A]">应收账龄结构分布</div>
            <div className="mt-1.5 grid grid-cols-3 gap-2 font-mono">
              <div>
                <div className="text-[#64748B]">0–7 天</div>
                <div className="font-black text-[#1D5C3B]">{formatYuan(kpis?.ar_0_7d_yuan)}</div>
              </div>
              <div>
                <div className="text-[#64748B]">8–30 天</div>
                <div className="font-black text-[#9A5B13]">{formatYuan(kpis?.ar_8_30d_yuan)}</div>
              </div>
              <div>
                <div className="text-[#64748B]">超 30 天</div>
                <div className="font-black text-[#B91C1C]">{formatYuan(kpis?.ar_over_30d_yuan)}</div>
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-[#0F172A]">近 6 个月签约 / 实收 / 开票趋势</h2>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-[#475569]">
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#CBD5E1]" />校园合同额</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#0E3386]" />渠道实收现金</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#16A34A]" />已开发票</span>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-6 gap-2.5">
            {trend.map((m) => {
              const hContract = Math.round((m.contract_yuan / maxTrendVal) * 100);
              const hCash = Math.round((m.cash_in_yuan / maxTrendVal) * 100);
              const hInv = Math.round((m.invoiced_yuan / maxTrendVal) * 100);
              return (
                <div key={m.month} className="flex flex-col items-center">
                  <div className="flex h-36 w-full items-end justify-center gap-1 rounded-xl bg-[#F8FAFC] px-1.5 pb-2 pt-3">
                    <div
                      title={`校园合同额 ${formatYuan(m.contract_yuan)} (${m.order_count}单)`}
                      className="w-3 rounded-t bg-[#CBD5E1] transition-all"
                      style={{ height: `${Math.max(m.contract_yuan > 0 ? 8 : 2, hContract)}%` }}
                    />
                    <div
                      title={`通道实收 ${formatYuan(m.cash_in_yuan)}`}
                      className="w-3 rounded-t bg-[#0E3386] transition-all"
                      style={{ height: `${Math.max(m.cash_in_yuan > 0 ? 8 : 2, hCash)}%` }}
                    />
                    <div
                      title={`已开发票 ${formatYuan(m.invoiced_yuan)}`}
                      className="w-3 rounded-t bg-[#16A34A] transition-all"
                      style={{ height: `${Math.max(m.invoiced_yuan > 0 ? 8 : 2, hInv)}%` }}
                    />
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] font-bold text-[#334155]">{m.month.slice(2)}</div>
                  <div className="font-mono text-[10px] text-[#64748B]">{m.order_count} 单</div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* 应收账款（AR）催收与一键核销明细表 */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-black text-[#0F172A]">应收账款（AR）待收催收明细</h2>
            {arRows.some((r) => r.aging_bucket === 'over_30d') && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FEECEB] px-2.5 py-0.5 text-[11px] font-bold text-[#B91C1C]">
                <AlertTriangle className="h-3 w-3" />
                存在超 30 天未收款订单
              </span>
            )}
          </div>
          <span className="text-xs text-[#64748B]">共 {arRows.length} 笔待收款订单，按挂账天数降序排列</span>
        </div>

        <div tabIndex={0} role="region" aria-label="应收账款待收催收表" className="max-h-[420px] overflow-auto rounded-2xl border border-[#E2E8F0]">
          <table className="w-full min-w-[960px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC] text-[#475569]">
              <tr className="border-b border-[#E2E8F0]">
                <th scope="col" className="px-3.5 py-3 font-bold">订单号 / 合同号</th>
                <th scope="col" className="px-3.5 py-3 font-bold">学校与城市</th>
                <th scope="col" className="px-3.5 py-3 font-bold">成交模式 / 签约方</th>
                <th scope="col" className="px-3.5 py-3 font-bold">应收元企结算款</th>
                <th scope="col" className="px-3.5 py-3 font-bold">账龄状态</th>
                <th scope="col" className="px-3.5 py-3 font-bold">快捷催收与核销</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {arRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#1D5C3B]">
                    <Receipt className="mx-auto mb-1.5 h-5 w-5 opacity-70" />
                    当前全部结算订单均已收清，无挂账应收款
                  </td>
                </tr>
              ) : (
                arRows.map((ar) => {
                  const badge = AGING_BADGE[ar.aging_bucket] ?? AGING_BADGE['0_7d'];
                  const fullOrder = orderById.get(ar.order_id);
                  return (
                    <tr key={ar.order_id} className="hover:bg-[#F8FAFC]">
                      <td className="px-3.5 py-3 font-mono">
                        <div className="font-black text-[#0F172A]">{ar.order_id}</div>
                        <div className="text-[11px] text-[#64748B]">{ar.contract_no || ar.school_code}</div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-bold text-[#0F172A]">{ar.school_name}</div>
                        <div className="text-[11px] text-[#64748B]">{ar.city} · 创建于 {ar.created_at.slice(0, 10)}</div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-semibold text-[#334155]">{DEAL_MODE_LABELS[ar.deal_mode] || ar.deal_mode}</div>
                        <div className="text-[11px] text-[#64748B]">{ar.signing_partner_name}</div>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 font-mono text-sm font-black text-[#9A5B13]">
                        {formatYuan(ar.yuanqee_settlement_yuan)}
                      </td>
                      <td className="px-3.5 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>
                          {ar.days_outstanding} 天 · {badge.label}
                        </span>
                      </td>
                      <td className="px-3.5 py-3">
                        {canMutate && fullOrder ? (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInitiateOrderPayment(fullOrder)}
                              className="rounded-lg bg-[#0E3386] px-2.5 py-1 font-bold text-white hover:bg-[#0b2768] cursor-pointer"
                            >
                              发起收款单
                            </button>
                            <button
                              type="button"
                              onClick={() => onDirectVerifyOrder(fullOrder)}
                              className="rounded-lg bg-[#EAEFFA] px-2.5 py-1 font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                            >
                              预付/直接核销
                            </button>
                          </div>
                        ) : (
                          <span className="text-[#94A3B8]">只读查看</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
