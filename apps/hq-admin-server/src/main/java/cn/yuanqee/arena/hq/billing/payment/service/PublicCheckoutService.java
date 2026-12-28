package cn.yuanqee.arena.hq.billing.payment.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.finance.dto.FinanceDtos.CreateInvoiceRequest;
import cn.yuanqee.arena.hq.billing.finance.entity.FinanceInvoice;
import cn.yuanqee.arena.hq.billing.finance.repository.FinanceInvoiceRepository;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceManagementService;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentTransaction;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentTransactionRepository;
import cn.yuanqee.arena.hq.billing.repository.BillingOrderRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Signed public customer checkout & self-service VAT invoice portal service:
 *  - Issues tamper-proof HMAC-SHA256 checkout links for any payment transaction (order settlement or prepayment top-up)
 *  - Exposes buyer-safe payment details (WeChat QR code_url, Alipay pay_url, corporate bank instructions + memo code)
 *    with tenant white-label branding and zero exposure of internal channel discounts or cross-tenant records
 *  - Supports live status polling with throttled gateway sync
 *  - Allows buyers to self-submit VAT invoice requests once paid (idempotent, tenant-isolated)
 */
@Service
public class PublicCheckoutService {

    private static final String TOKEN_DOMAIN = "public_checkout_v1";
    private static final long DEFAULT_TTL_SECONDS = 30L * 24L * 3600L; // 30 days (supports post-payment invoicing)
    private static final CryptoService.TokenClaims CUSTOMER_ACTOR = new CryptoService.TokenClaims(
            "customer_checkout", "customer_checkout", "客户自助收银台", HqRole.LICENSE_MANAGER.code()
    );

    public record PublicInvoiceRequest(
            @JsonProperty("invoice_type")
            @Pattern(regexp = "^$|vat_normal|vat_special", message = "发票类型仅支持 vat_normal / vat_special")
            String invoiceType,
            @JsonProperty("buyer_title")
            @NotBlank(message = "请填写发票抬头（单位全称）")
            @Size(max = 200)
            String buyerTitle,
            @JsonProperty("buyer_tax_no") @Size(max = 64) String buyerTaxNo,
            @JsonProperty("buyer_bank_info") @Size(max = 240) String buyerBankInfo,
            @JsonProperty("buyer_address_phone") @Size(max = 240) String buyerAddressPhone,
            @JsonProperty("buyer_email") @Size(max = 120) String buyerEmail,
            @Size(max = 500) String notes
    ) {}

    private final PaymentTransactionRepository txRepo;
    private final BillingOrderRepository orderRepo;
    private final ChannelPartnerRepository partnerRepo;
    private final FinanceInvoiceRepository invoiceRepo;
    private final TenantRepository tenantRepo;
    private final FinanceChannelConfigService configService;
    private final FinanceManagementService financeService;
    private final PaymentGatewayService paymentGatewayService;
    private final DbEncryptionEngine encryptionEngine;

    public PublicCheckoutService(
            PaymentTransactionRepository txRepo,
            BillingOrderRepository orderRepo,
            ChannelPartnerRepository partnerRepo,
            FinanceInvoiceRepository invoiceRepo,
            TenantRepository tenantRepo,
            FinanceChannelConfigService configService,
            FinanceManagementService financeService,
            PaymentGatewayService paymentGatewayService,
            DbEncryptionEngine encryptionEngine
    ) {
        this.txRepo = txRepo;
        this.orderRepo = orderRepo;
        this.partnerRepo = partnerRepo;
        this.invoiceRepo = invoiceRepo;
        this.tenantRepo = tenantRepo;
        this.configService = configService;
        this.financeService = financeService;
        this.paymentGatewayService = paymentGatewayService;
        this.encryptionEngine = encryptionEngine;
    }

    /**
     * Admin-authenticated endpoint: generates a shareable signed customer checkout URL for a payment transaction.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> generateCheckoutLink(String paymentId) {
        PaymentTransaction tx = txRepo.findById(paymentId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "支付交易单不存在：" + paymentId));
        if (!TenantContext.matchesCurrentTenant(tx.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权为其他租户支付单生成收银台链接");
        }
        String tid = TenantScopeGuard.normalizeTenantId(tx.getTenantId());
        long expEpoch = Instant.now().getEpochSecond() + DEFAULT_TTL_SECONDS;
        String token = signToken(tx.getPaymentId(), tx.getOutTradeNo(), tid, expEpoch);

        String baseUrl = configService.getFinancePolicy(tid).publicWebhookBaseUrl();
        if (baseUrl == null || baseUrl.isBlank()) {
            baseUrl = "https://edu.arena.yuanqee.cn/master";
        }
        baseUrl = baseUrl.replaceAll("/+$", "");
        String relativePath = "/master/pay/" + tx.getPaymentId() + "?t=" + token;
        String fullUrl = baseUrl + "/pay/" + tx.getPaymentId() + "?t=" + token;

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("payment_id", tx.getPaymentId());
        resp.put("out_trade_no", tx.getOutTradeNo());
        resp.put("token", token);
        resp.put("relative_path", relativePath);
        resp.put("checkout_url", fullUrl);
        resp.put("expires_at", Instant.ofEpochSecond(expEpoch).toString());
        return resp;
    }

    /**
     * Public unauthenticated checkout page loader protected by signed HMAC token.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getPublicCheckoutDetail(String paymentId, String token) {
        PaymentTransaction tx = verifyAndLoadTransaction(paymentId, token);
        String tid = TenantScopeGuard.normalizeTenantId(tx.getTenantId());
        return TenantContext.runInTenant(tid, () -> buildPublicCheckoutPayload(tx, tid));
    }

    /**
     * Lightweight public status poll; triggers throttled live gateway query when still pending.
     */
    public Map<String, Object> pollPublicCheckoutStatus(String paymentId, String token) {
        PaymentTransaction tx = verifyAndLoadTransaction(paymentId, token);
        String tid = TenantScopeGuard.normalizeTenantId(tx.getTenantId());

        if ("pending".equalsIgnoreCase(tx.getStatus())
                && !"bank_transfer".equalsIgnoreCase(tx.getChannel())
                && isDueForLivePoll(tx.getLastQueryAt())) {
            try {
                TenantContext.runInTenant(tid, () ->
                        paymentGatewayService.syncPaymentStatus(tx.getPaymentId(), CUSTOMER_ACTOR));
            } catch (Exception ignored) {
                // Non-fatal: keep returning current DB status if provider is temporarily unreachable
            }
        }

        PaymentTransaction latest = TenantContext.runAsSystem(() -> txRepo.findById(paymentId).orElse(tx));
        return TenantContext.runInTenant(tid, () -> buildPublicCheckoutPayload(latest, tid));
    }

    /**
     * Allows the buyer to self-submit a B2B VAT invoice request once payment is settled (idempotent).
     */
    @Transactional
    public Map<String, Object> submitPublicInvoiceRequest(String paymentId, String token, PublicInvoiceRequest req) {
        PaymentTransaction tx = verifyAndLoadTransaction(paymentId, token);
        boolean isPaid = "succeeded".equalsIgnoreCase(tx.getStatus()) || "paid".equalsIgnoreCase(tx.getStatus());
        if (!isPaid) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅已完成支付的订单可在线提交增值税发票申请");
        }
        String tid = TenantScopeGuard.normalizeTenantId(tx.getTenantId());
        return TenantContext.runInTenant(tid, () -> {
            FinanceInvoice existing = findActiveInvoiceForTransaction(tx);
            if (existing != null) {
                Map<String, Object> resp = new LinkedHashMap<>();
                resp.put("ok", true);
                resp.put("already_requested", true);
                resp.put("invoice", serializeBuyerInvoice(existing));
                resp.put("message", "该笔付款已提交开票申请（状态：" + existing.getStatus() + "），无需重复申请");
                return resp;
            }

            CreateInvoiceRequest createReq = new CreateInvoiceRequest(
                    tx.getOrderId(),
                    tx.getPaymentId(),
                    tx.getPartnerId(),
                    tx.getSchoolCode(),
                    (req.invoiceType() != null && !req.invoiceType().isBlank()) ? req.invoiceType().trim() : null,
                    req.buyerTitle().trim(),
                    StringSupport.trimToEmpty(req.buyerTaxNo()),
                    StringSupport.trimToEmpty(req.buyerBankInfo()),
                    StringSupport.trimToEmpty(req.buyerAddressPhone()),
                    StringSupport.trimToEmpty(req.buyerEmail()),
                    V21PricingCalculator.fenToYuan(tx.getAmountFen()),
                    null,
                    "[客户收银台自助申请] " + StringSupport.trimToEmpty(req.notes())
            );
            Map<String, Object> created = financeService.createInvoice(createReq, CUSTOMER_ACTOR);
            FinanceInvoice saved = findActiveInvoiceForTransaction(tx);
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("already_requested", false);
            resp.put("invoice", saved != null ? serializeBuyerInvoice(saved) : created.get("invoice"));
            resp.put("message", "已收到您的增值税发票申请，财务开具后将发送至您预留的邮箱并同步更新在此页面");
            return resp;
        });
    }

    private PaymentTransaction verifyAndLoadTransaction(String paymentId, String token) {
        if (paymentId == null || paymentId.isBlank() || token == null || token.isBlank()) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "收银台访问凭证无效或已缺失");
        }
        String[] parts = token.trim().split("\\.");
        if (parts.length != 2) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "收银台访问凭证格式无效");
        }
        long expEpoch;
        try {
            expEpoch = Long.parseLong(parts[0]);
        } catch (NumberFormatException e) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "收银台访问凭证无效");
        }
        if (expEpoch < Instant.now().getEpochSecond()) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "收银台链接已过期，请联系商务人员重新获取");
        }

        PaymentTransaction tx = TenantContext.runAsSystem(() -> txRepo.findById(paymentId.trim()).orElse(null));
        if (tx == null) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "收银台访问凭证无效或支付单不存在");
        }
        String tid = TenantScopeGuard.normalizeTenantId(tx.getTenantId());
        String expected = signToken(tx.getPaymentId(), tx.getOutTradeNo(), tid, expEpoch);
        boolean matched = MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                token.trim().getBytes(StandardCharsets.UTF_8)
        );
        if (!matched) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "收银台访问签名校验失败，请使用完整有效链接");
        }
        return tx;
    }

    private String signToken(String paymentId, String outTradeNo, String tenantId, long expEpoch) {
        String sig = encryptionEngine.blindIndex(
                TOKEN_DOMAIN, paymentId + "|" + outTradeNo + "|" + tenantId + "|" + expEpoch
        );
        return expEpoch + "." + sig;
    }

    private boolean isDueForLivePoll(String lastQueryAt) {
        if (lastQueryAt == null || lastQueryAt.isBlank()) return true;
        try {
            Instant prev = Instant.parse(lastQueryAt);
            return Duration.between(prev, Instant.now()).toSeconds() >= 3;
        } catch (Exception e) {
            return true;
        }
    }

    private Map<String, Object> buildPublicCheckoutPayload(PaymentTransaction tx, String tid) {
        Tenant tenant = TenantContext.runAsSystem(() -> tenantRepo.findById(tid).orElse(null));
        FinanceChannelConfigService.FinancePolicySnapshot policy = configService.getFinancePolicy(tid);

        Map<String, Object> brand = new LinkedHashMap<>();
        brand.put("brand_name", tenant != null ? tenant.getBrandName() : "YQ Arena 具身智能教育实训平台");
        brand.put("brand_subtitle", tenant != null && tenant.getBrandSubtitle() != null
                ? tenant.getBrandSubtitle() : "官方在线收款与自助开票收银台");
        brand.put("brand_primary_color", tenant != null ? tenant.getBrandPrimaryColor() : "#0E3386");
        brand.put("seller_company_name", policy.sellerCompanyName());
        brand.put("contact_name", tenant != null ? tenant.getContactName() : null);
        brand.put("contact_phone", tenant != null ? tenant.getContactPhone() : null);

        Map<String, Object> payment = new LinkedHashMap<>();
        payment.put("payment_id", tx.getPaymentId());
        payment.put("out_trade_no", tx.getOutTradeNo());
        payment.put("business_purpose", tx.getBusinessPurpose());
        payment.put("order_id", tx.getOrderId());
        payment.put("school_code", tx.getSchoolCode());
        payment.put("channel", tx.getChannel());
        payment.put("subject", tx.getSubject());
        payment.put("amount_yuan", V21PricingCalculator.fenToYuan(tx.getAmountFen()));
        payment.put("currency", tx.getCurrency());
        payment.put("status", tx.getStatus());
        payment.put("code_url", tx.getCodeUrl());
        payment.put("pay_url", tx.getPayUrl());
        payment.put("bank_memo_code", tx.getBankMemoCode());
        payment.put("expire_at", tx.getExpireAt());
        payment.put("paid_at", tx.getPaidAt());
        payment.put("closed_at", tx.getClosedAt());
        payment.put("created_at", tx.getCreatedAt());

        Map<String, Object> bankInfo = null;
        if ("bank_transfer".equalsIgnoreCase(tx.getChannel())) {
            FinanceChannelConfigService.BankTransferConfigSnapshot bank = configService.getBankTransferConfig(tid);
            bankInfo = new LinkedHashMap<>();
            bankInfo.put("account_name", bank.accountName());
            bankInfo.put("bank_name", bank.bankName());
            bankInfo.put("account_number", bank.accountNumber());
            bankInfo.put("bank_branch_code", bank.bankBranchCode());
            bankInfo.put("bank_memo_code", tx.getBankMemoCode());
        }

        Map<String, Object> orderBrief = null;
        if (tx.getOrderId() != null && !tx.getOrderId().isBlank()) {
            BillingOrder order = orderRepo.findById(tx.getOrderId()).orElse(null);
            if (order != null && TenantScopeGuard.sameTenant(order.getTenantId(), tid)) {
                orderBrief = new LinkedHashMap<>();
                orderBrief.put("order_id", order.getOrderId());
                orderBrief.put("school_code", order.getSchoolCode());
                orderBrief.put("school_name", order.getSchoolName());
                orderBrief.put("city", order.getCity());
                orderBrief.put("business_type", order.getBusinessType());
                orderBrief.put("status", order.getStatus());
                orderBrief.put("license_id", order.getLicenseId());
                orderBrief.put("service_start_date", order.getServiceStartDate());
                orderBrief.put("service_end_date", order.getServiceEndDate());
            }
        }

        Map<String, Object> partnerBrief = null;
        if (tx.getPartnerId() != null && !tx.getPartnerId().isBlank()) {
            ChannelPartner p = TenantContext.runAsSystem(() -> partnerRepo.findById(tx.getPartnerId()).orElse(null));
            if (p != null) {
                partnerBrief = new LinkedHashMap<>();
                partnerBrief.put("partner_id", p.getPartnerId());
                partnerBrief.put("partner_code", p.getPartnerCode());
                partnerBrief.put("partner_name", p.getPartnerName());
                partnerBrief.put("partner_type", p.getPartnerType());
                partnerBrief.put("city", p.getCity());
                partnerBrief.put("prepayment_balance_yuan", V21PricingCalculator.fenToYuan(p.getPrepaymentBalanceFen()));
            }
        }

        FinanceInvoice inv = findActiveInvoiceForTransaction(tx);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("brand", brand);
        resp.put("payment", payment);
        resp.put("bank_instructions", bankInfo);
        resp.put("order", orderBrief);
        resp.put("partner", partnerBrief);
        resp.put("invoice", inv != null ? serializeBuyerInvoice(inv) : null);
        resp.put("server_time", Instant.now().toString());
        return resp;
    }

    private FinanceInvoice findActiveInvoiceForTransaction(PaymentTransaction tx) {
        List<FinanceInvoice> byPay = invoiceRepo.findByPaymentIdOrderByCreatedAtDesc(tx.getPaymentId());
        for (FinanceInvoice i : byPay) {
            if (!"voided".equalsIgnoreCase(i.getStatus()) && !"red_reversed".equalsIgnoreCase(i.getStatus())) {
                return i;
            }
        }
        if (tx.getOrderId() != null && !tx.getOrderId().isBlank()) {
            for (FinanceInvoice i : invoiceRepo.findByOrderIdOrderByCreatedAtDesc(tx.getOrderId())) {
                if (!"voided".equalsIgnoreCase(i.getStatus()) && !"red_reversed".equalsIgnoreCase(i.getStatus())) {
                    return i;
                }
            }
        }
        return null;
    }

    private Map<String, Object> serializeBuyerInvoice(FinanceInvoice inv) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("invoice_id", inv.getInvoiceId());
        m.put("invoice_type", inv.getInvoiceType());
        m.put("buyer_title", inv.getBuyerTitle());
        m.put("buyer_tax_no", inv.getBuyerTaxNo());
        m.put("buyer_email", inv.getBuyerEmail());
        m.put("amount_yuan", V21PricingCalculator.fenToYuan(inv.getAmountFen()));
        m.put("tax_rate_pct", inv.getTaxRateBps() / 100.0);
        m.put("status", inv.getStatus());
        m.put("invoice_code", inv.getInvoiceCode());
        m.put("invoice_no", inv.getInvoiceNo());
        m.put("pdf_url", inv.getPdfUrl());
        m.put("issued_at", inv.getIssuedAt());
        m.put("created_at", inv.getCreatedAt());
        return m;
    }
}
