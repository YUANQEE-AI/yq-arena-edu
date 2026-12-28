package cn.yuanqee.arena.hq.billing.finance.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.finance.dto.FinanceDtos.*;
import cn.yuanqee.arena.hq.billing.finance.entity.FinanceInvoice;
import cn.yuanqee.arena.hq.billing.finance.repository.FinanceInvoiceRepository;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentRefund;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentTransaction;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentRefundRepository;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentTransactionRepository;
import cn.yuanqee.arena.hq.billing.repository.BillingOrderRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * Enterprise Finance Management Service:
 *  - Executive Finance Overview (cash collected by channel, monthly P&L trend, AR aging, tax/invoicing KPIs)
 *  - B2B VAT Invoice full lifecycle (request -> issue + sync back to BillingOrder -> red-ink reversal -> CSV export)
 *  - Unified Accountant Finance Journal CSV export
 */
@Service
public class FinanceManagementService {

    private final FinanceInvoiceRepository invoiceRepo;
    private final BillingOrderRepository orderRepo;
    private final PaymentTransactionRepository txRepo;
    private final PaymentRefundRepository refundRepo;
    private final ChannelPartnerRepository partnerRepo;
    private final FinanceChannelConfigService configService;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;

    public FinanceManagementService(
            FinanceInvoiceRepository invoiceRepo,
            BillingOrderRepository orderRepo,
            PaymentTransactionRepository txRepo,
            PaymentRefundRepository refundRepo,
            ChannelPartnerRepository partnerRepo,
            FinanceChannelConfigService configService,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware
    ) {
        this.invoiceRepo = invoiceRepo;
        this.orderRepo = orderRepo;
        this.txRepo = txRepo;
        this.refundRepo = refundRepo;
        this.partnerRepo = partnerRepo;
        this.configService = configService;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
    }

    public record VatBreakdown(long amountFen, int taxRateBps, long netAmountFen, long taxAmountFen) {}

    /**
     * Standard Chinese tax-inclusive VAT breakdown:
     * net = round(amount / (1 + taxRate)), tax = amount - net.
     */
    public static VatBreakdown calculateVat(long amountFen, int taxRateBps) {
        if (amountFen <= 0) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "开票金额必须大于 0");
        }
        int safeRate = Math.max(0, Math.min(5000, taxRateBps));
        long netFen = Math.round(amountFen * 10_000.0 / (10_000.0 + safeRate));
        long taxFen = amountFen - netFen;
        return new VatBreakdown(amountFen, safeRate, netFen, taxFen);
    }

    // ===== 1. Executive Finance Overview, AR Aging & Monthly Trend =====

    @Transactional(readOnly = true)
    public Map<String, Object> getFinanceOverview() {
        List<BillingOrder> orders = orderRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId())).toList();
        List<PaymentTransaction> txs = txRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(t -> TenantContext.matchesCurrentTenant(t.getTenantId())).toList();
        List<PaymentRefund> refunds = refundRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(r -> TenantContext.matchesCurrentTenant(r.getTenantId())).toList();
        List<ChannelPartner> partners = partnerRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(p -> TenantContext.matchesCurrentTenant(p.getTenantId())).toList();
        List<FinanceInvoice> invoices = invoiceRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(i -> TenantContext.matchesCurrentTenant(i.getTenantId())).toList();

        Map<String, ChannelPartner> partnerMap = new HashMap<>();
        long prepaymentPoolFen = 0L;
        long prepaymentDeductedFen = 0L;
        for (ChannelPartner p : partners) {
            partnerMap.put(p.getPartnerId(), p);
            prepaymentPoolFen += p.getPrepaymentBalanceFen();
            prepaymentDeductedFen += p.getPrepaymentDeductedTotalFen();
        }

        LocalDate today = LocalDate.now();
        long totalContractFen = 0L;
        long totalYuanqeeSettledFen = 0L;
        long arUnpaidFen = 0L;
        long ar0to7Fen = 0L;
        long ar8to30Fen = 0L;
        long arOver30Fen = 0L;
        List<Map<String, Object>> arRows = new ArrayList<>();

        // Monthly buckets for the last 6 months (oldest -> newest)
        Map<String, long[]> monthlyStats = new LinkedHashMap<>();
        // index: 0=orderCount, 1=contractFen, 2=yuanqeeSettledFen, 3=cashInFen, 4=refundFen, 5=invoicedFen
        for (int i = 5; i >= 0; i--) {
            monthlyStats.put(YearMonth.now().minusMonths(i).toString(), new long[6]);
        }

        for (BillingOrder o : orders) {
            if (V21PricingCalculator.ORDER_VOIDED.equals(o.getStatus())
                    || V21PricingCalculator.ORDER_REFUNDED.equals(o.getStatus())) {
                continue;
            }
            totalContractFen += o.getSchoolPaymentFen();
            String monthKey = extractMonth(o.getCreatedAt());
            long[] bucket = monthlyStats.get(monthKey);
            if (bucket != null) {
                bucket[0] += 1;
                bucket[1] += o.getSchoolPaymentFen();
            }

            if ("paid".equalsIgnoreCase(o.getPaymentStatus())) {
                totalYuanqeeSettledFen += o.getYuanqeeSettlementFen();
                String paidMonth = extractMonth(o.getPaidAt() != null ? o.getPaidAt() : o.getUpdatedAt());
                long[] paidBucket = monthlyStats.get(paidMonth);
                if (paidBucket != null) {
                    paidBucket[2] += o.getYuanqeeSettlementFen();
                }
            } else {
                long unpaidAmount = o.getYuanqeeSettlementFen();
                arUnpaidFen += unpaidAmount;
                long daysOutstanding = 0L;
                if (o.getCreatedAt() != null && o.getCreatedAt().length() >= 10) {
                    try {
                        daysOutstanding = Math.max(0L, ChronoUnit.DAYS.between(
                                LocalDate.parse(o.getCreatedAt().substring(0, 10)), today
                        ));
                    } catch (Exception ignored) {}
                }
                String agingBucket;
                if (daysOutstanding <= 7L) {
                    ar0to7Fen += unpaidAmount;
                    agingBucket = "0_7d";
                } else if (daysOutstanding <= 30L) {
                    ar8to30Fen += unpaidAmount;
                    agingBucket = "8_30d";
                } else {
                    arOver30Fen += unpaidAmount;
                    agingBucket = "over_30d";
                }
                Map<String, Object> ar = new LinkedHashMap<>();
                ar.put("order_id", o.getOrderId());
                ar.put("contract_no", o.getContractNo());
                ar.put("school_code", o.getSchoolCode());
                ar.put("school_name", o.getSchoolName());
                ar.put("city", o.getCity());
                ar.put("deal_mode", o.getDealMode());
                ar.put("signing_partner_name", o.getSigningPartnerId() != null && partnerMap.containsKey(o.getSigningPartnerId())
                        ? partnerMap.get(o.getSigningPartnerId()).getPartnerName() : "元企直签");
                ar.put("yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(o.getYuanqeeSettlementFen()));
                ar.put("additional_payable_yuan", V21PricingCalculator.fenToYuan(o.getAdditionalPayableFen()));
                ar.put("days_outstanding", daysOutstanding);
                ar.put("aging_bucket", agingBucket);
                ar.put("created_at", o.getCreatedAt());
                arRows.add(ar);
            }
        }
        arRows.sort((a, b) -> Long.compare(((Number) b.get("days_outstanding")).longValue(), ((Number) a.get("days_outstanding")).longValue()));

        Map<String, long[]> channelCash = new LinkedHashMap<>();
        channelCash.put("wechat_native", new long[2]);
        channelCash.put("alipay_page", new long[2]);
        channelCash.put("alipay_precreate", new long[2]);
        channelCash.put("bank_transfer", new long[2]);

        long totalCashInFen = 0L;
        for (PaymentTransaction tx : txs) {
            if (!"succeeded".equals(tx.getStatus()) && !"refunded".equals(tx.getStatus())) continue;
            totalCashInFen += tx.getAmountFen();
            long[] chStats = channelCash.computeIfAbsent(tx.getChannel(), k -> new long[2]);
            chStats[0] += 1;
            chStats[1] += tx.getAmountFen();
            long[] mBucket = monthlyStats.get(extractMonth(tx.getPaidAt()));
            if (mBucket != null) {
                mBucket[3] += tx.getAmountFen();
            }
        }

        long totalRefundedFen = 0L;
        for (PaymentRefund r : refunds) {
            if (!"succeeded".equals(r.getStatus())) continue;
            totalRefundedFen += r.getAmountFen();
            long[] mBucket = monthlyStats.get(extractMonth(r.getRefundedAt()));
            if (mBucket != null) {
                mBucket[4] += r.getAmountFen();
            }
        }

        int issuedInvoiceCount = 0;
        long issuedInvoiceFen = 0L;
        long issuedNetFen = 0L;
        long issuedTaxFen = 0L;
        int pendingInvoiceCount = 0;
        long pendingInvoiceFen = 0L;
        for (FinanceInvoice inv : invoices) {
            if ("issued".equals(inv.getStatus())) {
                issuedInvoiceCount++;
                issuedInvoiceFen += inv.getAmountFen();
                issuedNetFen += inv.getNetAmountFen();
                issuedTaxFen += inv.getTaxAmountFen();
                long[] mBucket = monthlyStats.get(extractMonth(inv.getIssuedAt()));
                if (mBucket != null) {
                    mBucket[5] += inv.getAmountFen();
                }
            } else if ("requested".equals(inv.getStatus())) {
                pendingInvoiceCount++;
                pendingInvoiceFen += inv.getAmountFen();
            }
        }

        List<Map<String, Object>> channelBreakdown = new ArrayList<>();
        for (Map.Entry<String, long[]> e : channelCash.entrySet()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("channel", e.getKey());
            item.put("count", e.getValue()[0]);
            item.put("amount_yuan", V21PricingCalculator.fenToYuan(e.getValue()[1]));
            item.put("share_pct", totalCashInFen > 0 ? Math.round(e.getValue()[1] * 1000.0 / totalCashInFen) / 10.0 : 0.0);
            channelBreakdown.add(item);
        }

        List<Map<String, Object>> monthlyTrend = new ArrayList<>();
        for (Map.Entry<String, long[]> e : monthlyStats.entrySet()) {
            long[] v = e.getValue();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("month", e.getKey());
            row.put("order_count", v[0]);
            row.put("contract_yuan", V21PricingCalculator.fenToYuan(v[1]));
            row.put("yuanqee_settled_yuan", V21PricingCalculator.fenToYuan(v[2]));
            row.put("cash_in_yuan", V21PricingCalculator.fenToYuan(v[3]));
            row.put("refund_yuan", V21PricingCalculator.fenToYuan(v[4]));
            row.put("invoiced_yuan", V21PricingCalculator.fenToYuan(v[5]));
            monthlyTrend.add(row);
        }

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("total_contract_yuan", V21PricingCalculator.fenToYuan(totalContractFen));
        kpis.put("total_yuanqee_settled_yuan", V21PricingCalculator.fenToYuan(totalYuanqeeSettledFen));
        kpis.put("total_cash_in_yuan", V21PricingCalculator.fenToYuan(totalCashInFen));
        kpis.put("total_refunded_yuan", V21PricingCalculator.fenToYuan(totalRefundedFen));
        kpis.put("net_cash_flow_yuan", V21PricingCalculator.fenToYuan(totalCashInFen - totalRefundedFen));
        kpis.put("prepayment_pool_yuan", V21PricingCalculator.fenToYuan(prepaymentPoolFen));
        kpis.put("prepayment_deducted_yuan", V21PricingCalculator.fenToYuan(prepaymentDeductedFen));
        kpis.put("ar_unpaid_count", arRows.size());
        kpis.put("ar_unpaid_yuan", V21PricingCalculator.fenToYuan(arUnpaidFen));
        kpis.put("ar_0_7d_yuan", V21PricingCalculator.fenToYuan(ar0to7Fen));
        kpis.put("ar_8_30d_yuan", V21PricingCalculator.fenToYuan(ar8to30Fen));
        kpis.put("ar_over_30d_yuan", V21PricingCalculator.fenToYuan(arOver30Fen));
        kpis.put("issued_invoice_count", issuedInvoiceCount);
        kpis.put("issued_invoice_yuan", V21PricingCalculator.fenToYuan(issuedInvoiceFen));
        kpis.put("issued_net_revenue_yuan", V21PricingCalculator.fenToYuan(issuedNetFen));
        kpis.put("issued_output_tax_yuan", V21PricingCalculator.fenToYuan(issuedTaxFen));
        kpis.put("pending_invoice_count", pendingInvoiceCount);
        kpis.put("pending_invoice_yuan", V21PricingCalculator.fenToYuan(pendingInvoiceFen));

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("kpis", kpis);
        resp.put("channel_breakdown", channelBreakdown);
        resp.put("monthly_trend", monthlyTrend);
        resp.put("accounts_receivable", arRows);
        return resp;
    }

    // ===== 2. B2B VAT Invoice Management =====

    @Transactional(readOnly = true)
    public Map<String, Object> listInvoices(String status, String orderId, String q) {
        String kw = StringSupport.trimToEmpty(q).toLowerCase(Locale.ROOT);
        List<Map<String, Object>> items = invoiceRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(i -> TenantContext.matchesCurrentTenant(i.getTenantId()))
                .filter(i -> status == null || status.isBlank() || "all".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(i.getStatus()))
                .filter(i -> orderId == null || orderId.isBlank() || orderId.trim().equals(i.getOrderId()))
                .filter(i -> kw.isEmpty()
                        || i.getInvoiceId().toLowerCase(Locale.ROOT).contains(kw)
                        || i.getBuyerTitle().toLowerCase(Locale.ROOT).contains(kw)
                        || (i.getInvoiceNo() != null && i.getInvoiceNo().toLowerCase(Locale.ROOT).contains(kw))
                        || (i.getOrderId() != null && i.getOrderId().toLowerCase(Locale.ROOT).contains(kw))
                        || (i.getSchoolCode() != null && i.getSchoolCode().toLowerCase(Locale.ROOT).contains(kw)))
                .map(this::serializeInvoice)
                .toList();
        return Map.of("ok", true, "invoices", items, "total", items.size());
    }

    @Transactional
    public Map<String, Object> createInvoice(CreateInvoiceRequest req, CryptoService.TokenClaims actor) {
        FinanceChannelConfigService.FinancePolicySnapshot policy = configService.getFinancePolicy();
        String invoiceType = (req.invoiceType() != null && !req.invoiceType().isBlank())
                ? req.invoiceType().trim().toLowerCase(Locale.ROOT)
                : policy.defaultInvoiceType();
        if ("vat_special".equals(invoiceType) && StringSupport.trimToEmpty(req.buyerTaxNo()).isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "申请增值税专用发票（vat_special）必须填写购方纳税人识别号");
        }

        BillingOrder linkedOrder = null;
        if (req.orderId() != null && !req.orderId().isBlank()) {
            linkedOrder = orderRepo.findById(req.orderId().trim())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "关联结算订单不存在：" + req.orderId()));
            if (!TenantContext.matchesCurrentTenant(linkedOrder.getTenantId())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权为其他租户订单申请开票");
            }
        }

        long amountFen;
        if (req.amountYuan() != null) {
            amountFen = V21PricingCalculator.yuanToFen(req.amountYuan());
        } else if (linkedOrder != null) {
            amountFen = linkedOrder.getYuanqeeSettlementFen();
        } else {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "请填写开票金额（元）或关联已有订单");
        }

        int taxRateBps = req.taxRateBps() != null ? req.taxRateBps() : policy.defaultTaxRateBps();
        VatBreakdown vat = calculateVat(amountFen, taxRateBps);
        String now = auditChainService.nowIso();

        FinanceInvoice inv = new FinanceInvoice();
        inv.setInvoiceId("INV-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT));
        inv.setOrderId(linkedOrder != null ? linkedOrder.getOrderId() : null);
        inv.setPaymentId(blankToNull(req.paymentId()));
        inv.setPartnerId(
                !StringSupport.trimToEmpty(req.partnerId()).isEmpty()
                        ? req.partnerId().trim()
                        : (linkedOrder != null ? linkedOrder.getSigningPartnerId() : null)
        );
        inv.setSchoolCode(
                !StringSupport.trimToEmpty(req.schoolCode()).isEmpty()
                        ? req.schoolCode().trim().toUpperCase(Locale.ROOT)
                        : (linkedOrder != null ? linkedOrder.getSchoolCode() : null)
        );
        inv.setInvoiceType(invoiceType);
        inv.setBuyerTitle(req.buyerTitle().trim());
        inv.setBuyerTaxNo(blankToNull(req.buyerTaxNo()));
        inv.setBuyerBankInfo(blankToNull(req.buyerBankInfo()));
        inv.setBuyerAddressPhone(blankToNull(req.buyerAddressPhone()));
        inv.setBuyerEmail(blankToNull(req.buyerEmail()));
        inv.setAmountFen(vat.amountFen());
        inv.setTaxRateBps(vat.taxRateBps());
        inv.setNetAmountFen(vat.netAmountFen());
        inv.setTaxAmountFen(vat.taxAmountFen());
        inv.setStatus("requested");
        inv.setNotes(blankToNull(req.notes()));
        inv.setCreatedBy(actor.username());
        inv.setCreatedAt(now);
        inv.setUpdatedAt(now);
        invoiceRepo.saveAndFlush(inv);

        auditChainService.logAudit(null, inv.getBuyerTitle(), actor.username(), actor.role(),
                "create_finance_invoice",
                "提交开票申请 " + inv.getInvoiceId() + "（类型=" + invoiceType
                        + "，含税金额=" + V21PricingCalculator.fenToYuan(amountFen)
                        + "元，税率=" + (taxRateBps / 100.0) + "%）");
        redisMiddleware.evictBusinessCaches();
        return Map.of("ok", true, "invoice", serializeInvoice(inv));
    }

    @Transactional
    public Map<String, Object> issueInvoice(String invoiceId, IssueInvoiceRequest req, CryptoService.TokenClaims actor) {
        FinanceInvoice inv = invoiceRepo.findByIdForUpdate(invoiceId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "发票记录不存在"));
        if (!TenantContext.matchesCurrentTenant(inv.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的发票记录");
        }
        if (!"requested".equals(inv.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "仅待开票状态的申请可执行开票登记，当前状态：" + inv.getStatus());
        }
        String now = auditChainService.nowIso();
        inv.setInvoiceCode(blankToNull(req.invoiceCode()));
        inv.setInvoiceNo(req.invoiceNo().trim());
        inv.setPdfUrl(blankToNull(req.pdfUrl()));
        inv.setStatus("issued");
        inv.setIssuedBy(actor.username());
        inv.setIssuedAt(now);
        if (req.notes() != null && !req.notes().isBlank()) {
            String note = "[开票登记] " + req.notes().trim();
            inv.setNotes(inv.getNotes() == null ? note : (inv.getNotes() + "\n" + note));
        }
        inv.setUpdatedAt(now);
        invoiceRepo.saveAndFlush(inv);

        // Sync issued invoice details back onto linked BillingOrder
        if (inv.getOrderId() != null && !inv.getOrderId().isBlank()) {
            orderRepo.findByIdForUpdate(inv.getOrderId()).ifPresent(order -> {
                order.setInvoiceTitle(inv.getBuyerTitle());
                order.setInvoiceNo(inv.getInvoiceNo());
                order.setUpdatedAt(now);
                orderRepo.save(order);
            });
        }

        auditChainService.logAudit(null, inv.getBuyerTitle(), actor.username(), actor.role(),
                "issue_finance_invoice",
                "完成开票登记 " + invoiceId + "（发票号码=" + inv.getInvoiceNo()
                        + "，含税=" + V21PricingCalculator.fenToYuan(inv.getAmountFen()) + "元）");
        redisMiddleware.evictBusinessCaches();
        return Map.of("ok", true, "invoice", serializeInvoice(inv));
    }

    @Transactional
    public Map<String, Object> redReverseOrRejectInvoice(String invoiceId, RedReverseInvoiceRequest req, CryptoService.TokenClaims actor) {
        FinanceInvoice inv = invoiceRepo.findByIdForUpdate(invoiceId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "发票记录不存在"));
        if (!TenantContext.matchesCurrentTenant(inv.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的发票记录");
        }
        if ("red_reversed".equals(inv.getStatus()) || "rejected".equals(inv.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "该发票已处于终态（" + inv.getStatus() + "）");
        }
        String now = auditChainService.nowIso();
        String nextStatus = "issued".equals(inv.getStatus()) ? "red_reversed" : "rejected";
        inv.setStatus(nextStatus);
        inv.setRedReason(req.reason().trim());
        inv.setRedAt(now);
        inv.setUpdatedAt(now);
        invoiceRepo.saveAndFlush(inv);

        auditChainService.logAudit(null, inv.getBuyerTitle(), actor.username(), actor.role(),
                "reverse_finance_invoice",
                ("red_reversed".equals(nextStatus) ? "红冲发票 " : "驳回开票申请 ") + invoiceId + "（原因：" + req.reason().trim() + "）");
        redisMiddleware.evictBusinessCaches();
        return Map.of("ok", true, "invoice", serializeInvoice(inv));
    }

    @Transactional(readOnly = true)
    public byte[] exportInvoicesCsv() {
        List<FinanceInvoice> rows = invoiceRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(i -> TenantContext.matchesCurrentTenant(i.getTenantId())).toList();
        StringBuilder sb = new StringBuilder("\uFEFF");
        sb.append("发票单号,关联订单,学校编码,发票类型,购方抬头,纳税人识别号,含税金额(元),税率(%),不含税金额(元),销项税额(元),状态,发票代码,发票号码,开票人,开票时间,红冲原因\n");
        for (FinanceInvoice i : rows) {
            sb.append(StringSupport.csvCell(i.getInvoiceId())).append(',')
                    .append(StringSupport.csvCell(i.getOrderId())).append(',')
                    .append(StringSupport.csvCell(i.getSchoolCode())).append(',')
                    .append(StringSupport.csvCell("vat_special".equals(i.getInvoiceType()) ? "增值税专用发票" : "增值税普通发票")).append(',')
                    .append(StringSupport.csvCell(i.getBuyerTitle())).append(',')
                    .append(StringSupport.csvCell(i.getBuyerTaxNo())).append(',')
                    .append(V21PricingCalculator.fenToYuan(i.getAmountFen())).append(',')
                    .append(String.format(Locale.ROOT, "%.2f", i.getTaxRateBps() / 100.0)).append(',')
                    .append(V21PricingCalculator.fenToYuan(i.getNetAmountFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(i.getTaxAmountFen())).append(',')
                    .append(StringSupport.csvCell(i.getStatus())).append(',')
                    .append(StringSupport.csvCell(i.getInvoiceCode())).append(',')
                    .append(StringSupport.csvCell(i.getInvoiceNo())).append(',')
                    .append(StringSupport.csvCell(i.getIssuedBy())).append(',')
                    .append(StringSupport.csvCell(i.getIssuedAt())).append(',')
                    .append(StringSupport.csvCell(i.getRedReason())).append('\n');
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    @Transactional(readOnly = true)
    public byte[] exportFinanceJournalCsv() {
        List<Map<String, Object>> entries = new ArrayList<>();
        for (PaymentTransaction tx : txRepo.findAllByOrderByCreatedAtDesc()) {
            if (!TenantContext.matchesCurrentTenant(tx.getTenantId())) continue;
            if (!"succeeded".equals(tx.getStatus()) && !"refunded".equals(tx.getStatus())) continue;
            entries.add(Map.of(
                    "ts", tx.getPaidAt() != null ? tx.getPaidAt() : tx.getCreatedAt(),
                    "category", "收款入账",
                    "ref", tx.getPaymentId(),
                    "channel", tx.getChannel(),
                    "order_id", tx.getOrderId() != null ? tx.getOrderId() : "",
                    "direction", "IN",
                    "amount_yuan", V21PricingCalculator.fenToYuan(tx.getAmountFen()).toPlainString(),
                    "detail", tx.getSubject()
            ));
        }
        for (PaymentRefund r : refundRepo.findAllByOrderByCreatedAtDesc()) {
            if (!TenantContext.matchesCurrentTenant(r.getTenantId())) continue;
            if (!"succeeded".equals(r.getStatus())) continue;
            entries.add(Map.of(
                    "ts", r.getRefundedAt() != null ? r.getRefundedAt() : r.getCreatedAt(),
                    "category", "原路退款",
                    "ref", r.getRefundId(),
                    "channel", r.getChannel(),
                    "order_id", r.getOrderId() != null ? r.getOrderId() : "",
                    "direction", "OUT",
                    "amount_yuan", "-" + V21PricingCalculator.fenToYuan(r.getAmountFen()).toPlainString(),
                    "detail", r.getReason()
            ));
        }
        for (FinanceInvoice inv : invoiceRepo.findAllByOrderByCreatedAtDesc()) {
            if (!TenantContext.matchesCurrentTenant(inv.getTenantId())) continue;
            if (!"issued".equals(inv.getStatus()) && !"red_reversed".equals(inv.getStatus())) continue;
            entries.add(Map.of(
                    "ts", inv.getIssuedAt() != null ? inv.getIssuedAt() : inv.getCreatedAt(),
                    "category", "issued".equals(inv.getStatus()) ? "开具发票" : "红冲发票",
                    "ref", inv.getInvoiceId() + (inv.getInvoiceNo() != null ? (" / " + inv.getInvoiceNo()) : ""),
                    "channel", inv.getInvoiceType(),
                    "order_id", inv.getOrderId() != null ? inv.getOrderId() : "",
                    "direction", "TAX",
                    "amount_yuan", V21PricingCalculator.fenToYuan(inv.getAmountFen()).toPlainString(),
                    "detail", inv.getBuyerTitle() + " (税额 " + V21PricingCalculator.fenToYuan(inv.getTaxAmountFen()) + ")"
            ));
        }
        entries.sort((a, b) -> String.valueOf(b.get("ts")).compareTo(String.valueOf(a.get("ts"))));

        StringBuilder sb = new StringBuilder("\uFEFF");
        sb.append("记账时间,财务类型,单据编号,通道/票种,关联订单,收支方向,金额(元),摘要说明\n");
        for (Map<String, Object> e : entries) {
            sb.append(StringSupport.csvCell(e.get("ts"))).append(',')
                    .append(StringSupport.csvCell(e.get("category"))).append(',')
                    .append(StringSupport.csvCell(e.get("ref"))).append(',')
                    .append(StringSupport.csvCell(e.get("channel"))).append(',')
                    .append(StringSupport.csvCell(e.get("order_id"))).append(',')
                    .append(StringSupport.csvCell(e.get("direction"))).append(',')
                    .append(e.get("amount_yuan")).append(',')
                    .append(StringSupport.csvCell(e.get("detail"))).append('\n');
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    public Map<String, Object> serializeInvoice(FinanceInvoice i) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("invoice_id", i.getInvoiceId());
        m.put("tenant_id", TenantScopeGuard.normalizeTenantId(i.getTenantId()));
        m.put("order_id", i.getOrderId());
        m.put("payment_id", i.getPaymentId());
        m.put("partner_id", i.getPartnerId());
        m.put("school_code", i.getSchoolCode());
        m.put("invoice_type", i.getInvoiceType());
        m.put("buyer_title", i.getBuyerTitle());
        m.put("buyer_tax_no", i.getBuyerTaxNo());
        m.put("buyer_bank_info", i.getBuyerBankInfo());
        m.put("buyer_address_phone", i.getBuyerAddressPhone());
        m.put("buyer_email", i.getBuyerEmail());
        m.put("amount_fen", i.getAmountFen());
        m.put("amount_yuan", V21PricingCalculator.fenToYuan(i.getAmountFen()));
        m.put("tax_rate_bps", i.getTaxRateBps());
        m.put("tax_rate_pct", i.getTaxRateBps() / 100.0);
        m.put("net_amount_yuan", V21PricingCalculator.fenToYuan(i.getNetAmountFen()));
        m.put("tax_amount_yuan", V21PricingCalculator.fenToYuan(i.getTaxAmountFen()));
        m.put("status", i.getStatus());
        m.put("invoice_code", i.getInvoiceCode());
        m.put("invoice_no", i.getInvoiceNo());
        m.put("pdf_url", i.getPdfUrl());
        m.put("issued_by", i.getIssuedBy());
        m.put("issued_at", i.getIssuedAt());
        m.put("red_reason", i.getRedReason());
        m.put("red_at", i.getRedAt());
        m.put("notes", i.getNotes());
        m.put("created_by", i.getCreatedBy());
        m.put("created_at", i.getCreatedAt());
        m.put("updated_at", i.getUpdatedAt());
        return m;
    }

    private static String extractMonth(String iso) {
        if (iso == null || iso.length() < 7) return "";
        return iso.substring(0, 7);
    }

    private static String blankToNull(String raw) {
        if (raw == null || raw.isBlank()) return null;
        return raw.trim();
    }
}
