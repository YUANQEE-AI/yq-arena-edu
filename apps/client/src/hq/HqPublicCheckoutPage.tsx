import React, { useCallback, useEffect, useId, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Landmark,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { HQ_API_BASE } from './hq-api';

interface PublicCheckoutResp {
  ok: boolean;
  brand: {
    brand_name: string;
    brand_subtitle?: string | null;
    brand_primary_color?: string;
    seller_company_name?: string | null;
    contact_name?: string | null;
    contact_phone?: string | null;
  };
  payment: {
    payment_id: string;
    out_trade_no: string;
    business_purpose: string;
    order_id?: string | null;
    school_code?: string | null;
    channel: string;
    subject: string;
    amount_yuan: number;
    currency: string;
    status: string;
    code_url?: string | null;
    pay_url?: string | null;
    bank_memo_code?: string | null;
    expire_at?: string | null;
    paid_at?: string | null;
    closed_at?: string | null;
    created_at: string;
  };
  bank_instructions?: {
    account_name?: string;
    bank_name?: string;
    account_number?: string;
    bank_branch_code?: string;
    bank_memo_code?: string;
  } | null;
  order?: {
    order_id: string;
    school_code: string;
    school_name: string;
    city: string;
    business_type: string;
    status: string;
    license_id?: string | null;
    service_start_date?: string | null;
    service_end_date?: string | null;
  } | null;
  partner?: {
    partner_id: string;
    partner_code: string;
    partner_name: string;
    partner_type: string;
    city?: string | null;
    prepayment_balance_yuan: number;
  } | null;
  invoice?: {
    invoice_id: string;
    invoice_type: string;
    buyer_title: string;
    buyer_tax_no?: string | null;
    buyer_email?: string | null;
    amount_yuan: number;
    tax_rate_pct?: number;
    status: string;
    invoice_code?: string | null;
    invoice_no?: string | null;
    pdf_url?: string | null;
    issued_at?: string | null;
    created_at: string;
  } | null;
}

const CHANNEL_NAMES: Record<string, string> = {
  wechat_native: '微信支付（扫码付款）',
  wechat_v3_native: '微信支付（扫码付款）',
  alipay_page: '支付宝（网页收银台）',
  alipay_precreate: '支付宝（当面付扫码）',
  bank_transfer: '对公银行转账汇款',
};

function fmtYuan(n?: number | null): string {
  const num = Number(n ?? 0);
  return num.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const HqPublicCheckoutPage: React.FC<{ paymentId: string }> = ({ paymentId }) => {
  const uid = useId();
  const [token] = useState<string>(() => new URLSearchParams(window.location.search).get('t') ?? '');
  const [data, setData] = useState<PublicCheckoutResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copyToast, setCopyToast] = useState<string | null>(null);

  // Self-service VAT invoice form state
  const [invType, setInvType] = useState<'vat_normal' | 'vat_special'>('vat_normal');
  const [buyerTitle, setBuyerTitle] = useState('');
  const [buyerTaxNo, setBuyerTaxNo] = useState('');
  const [buyerBankInfo, setBuyerBankInfo] = useState('');
  const [buyerAddressPhone, setBuyerAddressPhone] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [invNotes, setInvNotes] = useState('');
  const [invBusy, setInvBusy] = useState(false);
  const [invFeedback, setInvFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const showCopy = useCallback((text: string, label: string) => {
    void navigator.clipboard?.writeText(text);
    setCopyToast(`已复制${label}`);
    window.setTimeout(() => setCopyToast(null), 2400);
  }, []);

  const fetchCheckout = useCallback(async (isPoll = false) => {
    if (!token) {
      setErrMsg('缺少有效的收银台访问凭证（t），请联系商务人员重新获取完整链接。');
      setLoading(false);
      return;
    }
    try {
      const endpoint = isPoll
        ? `${HQ_API_BASE}/public/checkout/${encodeURIComponent(paymentId)}/status?t=${encodeURIComponent(token)}`
        : `${HQ_API_BASE}/public/checkout/${encodeURIComponent(paymentId)}?t=${encodeURIComponent(token)}`;
      const res = await fetch(endpoint, { headers: { Accept: 'application/json' } });
      const json = (await res.json().catch(() => ({}))) as PublicCheckoutResp & { message?: string };
      if (!res.ok || !json.ok) {
        if (!isPoll) {
          setErrMsg(json.message || '收银台链接无效或已过期，请联系商务重新获取。');
        }
        return;
      }
      setData(json);
      setErrMsg(null);
      if (json.brand?.brand_name) {
        document.title = `在线收银台 · ${json.brand.brand_name}`;
      }
      if (!buyerTitle && (json.order?.school_name || json.partner?.partner_name)) {
        setBuyerTitle(json.order?.school_name || json.partner?.partner_name || '');
      }
    } catch {
      if (!isPoll) {
        setErrMsg('网络连接异常，请刷新页面重试。');
      }
    } finally {
      if (!isPoll) setLoading(false);
    }
  }, [paymentId, token, buyerTitle]);

  useEffect(() => {
    void fetchCheckout(false);
  }, [fetchCheckout]);

  // Generate offline local QR DataURL whenever code_url is available
  useEffect(() => {
    const url = data?.payment?.code_url;
    if (!url) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(url, { width: 240, margin: 2, color: { dark: '#0F172A', light: '#FFFFFF' } })
      .then((d) => {
        if (!cancelled) setQrDataUrl(d);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [data?.payment?.code_url]);

  // Auto-poll every 3.5s while pending
  useEffect(() => {
    if (!data || data.payment.status !== 'pending') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchCheckout(true);
      }
    }, 3500);
    return () => window.clearInterval(timer);
  }, [data, fetchCheckout]);

  const handleSubmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buyerTitle.trim()) {
      setInvFeedback({ tone: 'err', text: '请填写完整的单位发票抬头' });
      return;
    }
    setInvBusy(true);
    setInvFeedback(null);
    try {
      const res = await fetch(
        `${HQ_API_BASE}/public/checkout/${encodeURIComponent(paymentId)}/invoice-request?t=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            invoice_type: invType,
            buyer_title: buyerTitle.trim(),
            buyer_tax_no: buyerTaxNo.trim(),
            buyer_bank_info: buyerBankInfo.trim(),
            buyer_address_phone: buyerAddressPhone.trim(),
            buyer_email: buyerEmail.trim(),
            notes: invNotes.trim(),
          }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok || !json.ok) {
        setInvFeedback({ tone: 'err', text: json.message || '提交开票申请失败，请检查表单信息' });
        return;
      }
      setInvFeedback({ tone: 'ok', text: json.message || '开票申请提交成功，财务开具后将同步至本页！' });
      await fetchCheckout(false);
    } catch {
      setInvFeedback({ tone: 'err', text: '网络异常，请稍后重试' });
    } finally {
      setInvBusy(false);
    }
  };

  const accentColor = data?.brand?.brand_primary_color || '#0E3386';
  const isPaid = data?.payment?.status === 'succeeded' || data?.payment?.status === 'paid';

  return (
    <div className="min-h-screen bg-[#F3F6FA] px-4 py-8 text-[#0F172A]">
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Top White-Label Header */}
        <header
          className="overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-sm"
          style={{ borderTopWidth: '4px', borderTopColor: accentColor }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5" style={{ color: accentColor }} aria-hidden="true" />
                <h1 className="text-lg font-black text-[#0F172A]">
                  {data?.brand?.brand_name || 'YQ Arena 官方在线收银台'}
                </h1>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                {data?.brand?.brand_subtitle || '安全加密签名收款与增值税发票自助申请通道'}
              </p>
            </div>
            {data?.brand?.seller_company_name && (
              <div className="rounded-xl bg-[#F8FAFC] px-3 py-1.5 text-right text-[11px] ring-1 ring-[#E2E8F0]">
                <div className="text-[#64748B]">收款方主体</div>
                <div className="font-bold text-[#0F172A]">{data.brand.seller_company_name}</div>
              </div>
            )}
          </div>
        </header>

        {loading && (
          <div className="rounded-3xl border border-[#E2E8F0] bg-white p-12 text-center text-sm font-semibold text-[#64748B]">
            正在安全校验收银台签名凭证…
          </div>
        )}

        {!loading && errMsg && (
          <div role="alert" className="rounded-3xl border border-[#F5BDBD] bg-white p-8 text-center shadow-sm">
            <AlertTriangle className="mx-auto h-10 w-10 text-[#DC2626]" aria-hidden="true" />
            <h2 className="mt-3 text-base font-black text-[#0F172A]">无法加载收银台</h2>
            <p className="mt-1.5 text-sm text-[#475569]">{errMsg}</p>
          </div>
        )}

        {!loading && data && (
          <>
            {/* Payment Summary Card */}
            <section className="rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        isPaid
                          ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                          : data.payment.status === 'pending'
                            ? 'bg-[#FEF6E7] text-[#9A5B13]'
                            : 'bg-[#F1F5F9] text-[#64748B]'
                      }`}
                    >
                      {isPaid ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {isPaid
                        ? '已收款完成'
                        : data.payment.status === 'pending'
                          ? '待完成付款'
                          : data.payment.status === 'refunded'
                            ? '已原路退款'
                            : '已关闭 / 过期'}
                    </span>
                    <span className="rounded-full bg-[#EAEFFA] px-2.5 py-0.5 text-xs font-bold text-[#0E3386]">
                      {CHANNEL_NAMES[data.payment.channel] || data.payment.channel}
                    </span>
                  </div>
                  <h2 className="mt-2.5 text-base font-black text-[#0F172A]">{data.payment.subject}</h2>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-[#64748B]">
                    <span>支付单号：{data.payment.payment_id}</span>
                    <span>商户单号：{data.payment.out_trade_no}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-semibold text-[#64748B]">应付金额（人民币）</div>
                  <div className="mt-1 font-mono text-3xl font-black tracking-tight" style={{ color: accentColor }}>
                    ¥{fmtYuan(data.payment.amount_yuan)}
                  </div>
                </div>
              </div>

              {data.order && (
                <div className="mt-4 grid gap-2 rounded-2xl bg-[#F8FAFC] p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-[#64748B]">采购学校/单位</span>
                    <div className="mt-0.5 font-bold text-[#0F172A]">{data.order.school_name}</div>
                  </div>
                  <div>
                    <span className="text-[#64748B]">订单编号 / 地区</span>
                    <div className="mt-0.5 font-mono font-bold text-[#334155]">
                      {data.order.order_id} · {data.order.city}
                    </div>
                  </div>
                  <div>
                    <span className="text-[#64748B]">授权开通状态</span>
                    <div className="mt-0.5 font-bold text-[#1D5C3B]">
                      {data.order.license_id
                        ? `已签发 ${data.order.license_id}`
                        : isPaid
                          ? '款项已核销，待正式开通授权'
                          : '付款完成后立即开通'}
                    </div>
                  </div>
                </div>
              )}

              {!data.order && data.partner && (
                <div className="mt-4 grid gap-2 rounded-2xl bg-[#F8FAFC] p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-[#64748B]">预付款充值渠道商</span>
                    <div className="mt-0.5 font-bold text-[#0F172A]">{data.partner.partner_name}</div>
                  </div>
                  <div>
                    <span className="text-[#64748B]">渠道编码 / 授权城市</span>
                    <div className="mt-0.5 font-mono font-bold text-[#334155]">
                      {data.partner.partner_code}
                      {data.partner.city ? ` · ${data.partner.city}` : ''}
                    </div>
                  </div>
                  <div>
                    <span className="text-[#64748B]">当前账户预付款余额</span>
                    <div className="mt-0.5 font-mono font-black text-[#0E3386]">
                      ¥{fmtYuan(data.partner.prepayment_balance_yuan)}
                    </div>
                  </div>
                </div>
              )}

              {/* Pending Payment Execution Area */}
              {data.payment.status === 'pending' && (
                <div className="mt-5 space-y-4">
                  {/* QR Code Scan Area */}
                  {data.payment.code_url && (
                    <div className="flex flex-col items-center rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center">
                      <div className="flex items-center gap-1.5 text-sm font-black text-[#0F172A]">
                        <QrCode className="h-4 w-4 text-[#0E3386]" aria-hidden="true" />
                        请使用{data.payment.channel.includes('alipay') ? '支付宝' : '微信'}扫一扫完成付款
                      </div>
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt="官方支付二维码"
                          className="mt-4 h-56 w-56 rounded-2xl border border-[#E2E8F0] bg-white p-2 shadow-xs"
                        />
                      ) : (
                        <div className="mt-4 break-all rounded-xl bg-white p-3 font-mono text-xs text-[#334155] ring-1 ring-[#E2E8F0]">
                          {data.payment.code_url}
                        </div>
                      )}
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => void fetchCheckout(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-4 py-2 text-xs font-bold text-white hover:bg-[#0a2666] cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          我已完成扫码，立即刷新状态
                        </button>
                        <button
                          type="button"
                          onClick={() => showCopy(data.payment.code_url!, '支付链接')}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#334155] ring-1 ring-[#CBD5E1] hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          复制链接
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Alipay Direct Redirect */}
                  {data.payment.pay_url && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C5D6F5] bg-[#EAEFFA]/60 p-4">
                      <div>
                        <div className="text-sm font-black text-[#0E3386]">支付宝官方收银台链接已就绪</div>
                        <p className="mt-0.5 text-xs text-[#475569]">点击前往支付宝完成支付，完成后本页自动刷新状态</p>
                      </div>
                      <a
                        href={data.payment.pay_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0a2666]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        前往支付宝付款
                      </a>
                    </div>
                  )}

                  {/* Corporate Bank Transfer Instructions */}
                  {data.bank_instructions && (
                    <div className="space-y-3 rounded-2xl border border-[#F4C4AC] bg-[#FFF8F3] p-5">
                      <div className="flex items-center gap-2 text-sm font-black text-[#9A3412]">
                        <Landmark className="h-4 w-4" aria-hidden="true" />
                        对公银行转账收款账户信息
                      </div>
                      <dl className="grid gap-2.5 text-xs sm:grid-cols-2">
                        <div className="rounded-xl bg-white p-3 ring-1 ring-[#F4D9A6]">
                          <dt className="text-[#64748B]">收款户名</dt>
                          <dd className="mt-1 flex items-center justify-between gap-2 font-bold text-[#0F172A]">
                            <span>{data.bank_instructions.account_name || '—'}</span>
                            {data.bank_instructions.account_name && (
                              <button
                                type="button"
                                onClick={() => showCopy(data.bank_instructions!.account_name!, '收款户名')}
                                className="shrink-0 text-[#0E3386] hover:underline cursor-pointer"
                              >
                                复制
                              </button>
                            )}
                          </dd>
                        </div>
                        <div className="rounded-xl bg-white p-3 ring-1 ring-[#F4D9A6]">
                          <dt className="text-[#64748B]">开户银行</dt>
                          <dd className="mt-1 font-bold text-[#0F172A]">{data.bank_instructions.bank_name || '—'}</dd>
                        </div>
                        <div className="rounded-xl bg-white p-3 ring-1 ring-[#F4D9A6]">
                          <dt className="text-[#64748B]">银行账号</dt>
                          <dd className="mt-1 flex items-center justify-between gap-2 font-mono font-black text-[#0F172A]">
                            <span>{data.bank_instructions.account_number || '—'}</span>
                            {data.bank_instructions.account_number && (
                              <button
                                type="button"
                                onClick={() => showCopy(data.bank_instructions!.account_number!, '银行账号')}
                                className="shrink-0 font-sans font-bold text-[#0E3386] hover:underline cursor-pointer"
                              >
                                复制
                              </button>
                            )}
                          </dd>
                        </div>
                        <div className="rounded-xl bg-white p-3 ring-1 ring-[#EA5B18]/40">
                          <dt className="font-bold text-[#C2410C]">必填汇款附言码（用于快速核销）</dt>
                          <dd className="mt-1 flex items-center justify-between gap-2">
                            <span className="rounded-md bg-[#EA5B18] px-2 py-0.5 font-mono text-sm font-black text-white">
                              {data.bank_instructions.bank_memo_code || data.payment.bank_memo_code || '—'}
                            </span>
                            {(data.bank_instructions.bank_memo_code || data.payment.bank_memo_code) && (
                              <button
                                type="button"
                                onClick={() =>
                                  showCopy(
                                    data.bank_instructions!.bank_memo_code || data.payment.bank_memo_code || '',
                                    '汇款附言码',
                                  )
                                }
                                className="shrink-0 font-bold text-[#0E3386] hover:underline cursor-pointer"
                              >
                                复制
                              </button>
                            )}
                          </dd>
                        </div>
                      </dl>
                      <p className="text-[11px] leading-relaxed text-[#9A3412]">
                        请通过贵单位对公账户准确汇入 ¥{fmtYuan(data.payment.amount_yuan)}，并在银行备注/附言栏填写上方附言码。财务核销电子回单后，本页面将自动更新为「已收款完成」并开放增值税发票自助申请。
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Paid Confirmation Banner */}
              {isPaid && (
                <div className="mt-5 flex items-start gap-3 rounded-2xl border border-[#B6DFC7] bg-[#E9F5EE] p-4 text-xs text-[#1D5C3B]">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-black">款项已确认到账！</div>
                    <div className="mt-0.5">
                      入账时间：{data.payment.paid_at ? data.payment.paid_at.slice(0, 19).replace('T', ' ') : '已确认'}。
                      您可以在下方自助填写开票抬头申请电子增值税发票，并随时刷新本页查看开票与下载进度。
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Post-Payment Self-Service B2B VAT Invoice Section */}
            {isPaid && (
              <section className="rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
                <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3.5">
                  <FileText className="h-5 w-5 text-[#0E3386]" aria-hidden="true" />
                  <h2 className="text-base font-black text-[#0F172A]">增值税发票自助申请与下载</h2>
                </div>

                {data.invoice ? (
                  <div className="mt-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F8FAFC] p-4 ring-1 ring-[#E2E8F0]">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-black text-[#0F172A]">{data.invoice.invoice_id}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-bold ${
                              data.invoice.status === 'issued'
                                ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                                : 'bg-[#FEF6E7] text-[#9A5B13]'
                            }`}
                          >
                            {data.invoice.status === 'issued' ? '已开具' : '开票处理中'}
                          </span>
                        </div>
                        <div className="mt-1.5 font-bold text-[#0F172A]">
                          抬头：{data.invoice.buyer_title}
                          {data.invoice.buyer_tax_no ? ` · 税号 ${data.invoice.buyer_tax_no}` : ''}
                        </div>
                        <div className="mt-1 text-[#64748B]">
                          类型：{data.invoice.invoice_type === 'vat_special' ? '增值税专用发票' : '增值税普通发票'} · 含税金额 ¥{fmtYuan(data.invoice.amount_yuan)}
                          {data.invoice.buyer_email ? ` · 接收邮箱 ${data.invoice.buyer_email}` : ''}
                        </div>
                        {data.invoice.invoice_no && (
                          <div className="mt-1 font-mono font-bold text-[#1D5C3B]">
                            发票号码：{data.invoice.invoice_code ? `${data.invoice.invoice_code} / ` : ''}
                            {data.invoice.invoice_no}
                          </div>
                        )}
                      </div>
                      {data.invoice.pdf_url && (
                        <a
                          href={data.invoice.pdf_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-4 py-2 font-bold text-white hover:bg-[#0a2666]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          下载电子发票 PDF
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleSubmitInvoice(e)} className="mt-4 space-y-4">
                    <fieldset className="space-y-2">
                      <legend className="text-xs font-bold text-[#334155]">发票类型</legend>
                      <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="invoice_type"
                            value="vat_normal"
                            checked={invType === 'vat_normal'}
                            onChange={() => setInvType('vat_normal')}
                            className="accent-[#0E3386]"
                          />
                          数电增值税普通发票（学校/事业单位推荐）
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="invoice_type"
                            value="vat_special"
                            checked={invType === 'vat_special'}
                            onChange={() => setInvType('vat_special')}
                            className="accent-[#0E3386]"
                          />
                          增值税专用发票（企业一般纳税人）
                        </label>
                      </div>
                    </fieldset>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor={`${uid}-title`} className="mb-1 block text-xs font-bold text-[#334155]">
                          购买方发票抬头 <span aria-hidden="true">*</span>
                        </label>
                        <input
                          id={`${uid}-title`}
                          name="buyer_title"
                          type="text"
                          required
                          value={buyerTitle}
                          onChange={(e) => setBuyerTitle(e.target.value)}
                          placeholder="例如：珠海市香洲区实验小学"
                          className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm outline-none focus:border-[#0E3386] focus:ring-2 focus:ring-[#0E3386]/15"
                        />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-tax`} className="mb-1 block text-xs font-bold text-[#334155]">
                          纳税人识别号 / 统一社会信用代码
                        </label>
                        <input
                          id={`${uid}-tax`}
                          name="buyer_tax_no"
                          type="text"
                          autoCapitalize="characters"
                          spellCheck={false}
                          value={buyerTaxNo}
                          onChange={(e) => setBuyerTaxNo(e.target.value)}
                          placeholder="18 位统一社会信用代码"
                          className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm outline-none focus:border-[#0E3386] focus:ring-2 focus:ring-[#0E3386]/15"
                        />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-email`} className="mb-1 block text-xs font-bold text-[#334155]">
                          电子发票接收邮箱
                        </label>
                        <input
                          id={`${uid}-email`}
                          name="buyer_email"
                          type="email"
                          autoComplete="email"
                          value={buyerEmail}
                          onChange={(e) => setBuyerEmail(e.target.value)}
                          placeholder="finance@school.edu.cn"
                          className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm outline-none focus:border-[#0E3386] focus:ring-2 focus:ring-[#0E3386]/15"
                        />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-bank`} className="mb-1 block text-xs font-bold text-[#334155]">
                          开户行及账号（专票必填）
                        </label>
                        <input
                          id={`${uid}-bank`}
                          name="buyer_bank_info"
                          type="text"
                          required={invType === 'vat_special'}
                          value={buyerBankInfo}
                          onChange={(e) => setBuyerBankInfo(e.target.value)}
                          placeholder="银行名称 + 对公账号"
                          className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm outline-none focus:border-[#0E3386] focus:ring-2 focus:ring-[#0E3386]/15"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor={`${uid}-addr`} className="mb-1 block text-xs font-bold text-[#334155]">
                          单位地址及电话（选填）
                        </label>
                        <input
                          id={`${uid}-addr`}
                          name="buyer_address_phone"
                          type="text"
                          value={buyerAddressPhone}
                          onChange={(e) => setBuyerAddressPhone(e.target.value)}
                          placeholder="地址与联系电话"
                          className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm outline-none focus:border-[#0E3386] focus:ring-2 focus:ring-[#0E3386]/15"
                        />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-note`} className="mb-1 block text-xs font-bold text-[#334155]">
                          开票备注（选填）
                        </label>
                        <input
                          id={`${uid}-note`}
                          name="notes"
                          type="text"
                          value={invNotes}
                          onChange={(e) => setInvNotes(e.target.value)}
                          placeholder="例如：需体现项目合同号"
                          className="h-10 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm outline-none focus:border-[#0E3386] focus:ring-2 focus:ring-[#0E3386]/15"
                        />
                      </div>
                    </div>

                    {invFeedback && (
                      <div
                        role={invFeedback.tone === 'err' ? 'alert' : 'status'}
                        aria-live="polite"
                        className={`rounded-xl px-3.5 py-2.5 text-xs font-bold ${
                          invFeedback.tone === 'ok'
                            ? 'bg-[#E9F5EE] text-[#1D5C3B]'
                            : 'bg-[#FEECEB] text-[#B91C1C]'
                        }`}
                      >
                        {invFeedback.text}
                      </div>
                    )}

                    <div className="flex items-center justify-end">
                      <button
                        type="submit"
                        disabled={invBusy}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E3386] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#0a2666] disabled:opacity-50 cursor-pointer"
                      >
                        <Building2 className="h-4 w-4" aria-hidden="true" />
                        {invBusy ? '正在提交开票申请…' : `提交开票申请（¥${fmtYuan(data.payment.amount_yuan)}）`}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            )}

            <footer className="pb-4 text-center text-[11px] text-[#94A3B8]">
              本页面受 HMAC-SHA256 防篡改签名保护 · 如需协助请联系
              {data.brand.contact_name ? ` ${data.brand.contact_name}` : ' 商务顾问'}
              {data.brand.contact_phone ? `（${data.brand.contact_phone}）` : ''}
            </footer>
          </>
        )}
      </div>

      {copyToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-[#0F172A] px-4 py-2 text-xs font-bold text-white shadow-lg"
        >
          {copyToast}
        </div>
      )}
    </div>
  );
};
