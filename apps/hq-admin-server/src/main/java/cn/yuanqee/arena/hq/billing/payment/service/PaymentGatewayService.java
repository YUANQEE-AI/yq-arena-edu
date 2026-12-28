package cn.yuanqee.arena.hq.billing.payment.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.ConfirmOrderPaymentRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.TopUpPrepaymentRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.VoidRefundOrderRequest;
import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService;
import cn.yuanqee.arena.hq.billing.payment.dto.PaymentDtos.*;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentReconciliation;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentRefund;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentTransaction;
import cn.yuanqee.arena.hq.billing.payment.gateway.AlipayGatewayAdapter;
import cn.yuanqee.arena.hq.billing.payment.gateway.BankTransferGatewayAdapter;
import cn.yuanqee.arena.hq.billing.payment.gateway.PaymentChannelGateway;
import cn.yuanqee.arena.hq.billing.payment.gateway.PaymentChannelGateway.*;
import cn.yuanqee.arena.hq.billing.payment.gateway.WechatPayV3GatewayAdapter;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentReconciliationRepository;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentRefundRepository;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentTransactionRepository;
import cn.yuanqee.arena.hq.billing.repository.BillingOrderRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.billing.service.BillingOrderService;
import cn.yuanqee.arena.hq.billing.service.ChannelPartnerService;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * Mature Payment Orchestration Service unifying official direct payment gateways
 * (WeChat Pay V3, Alipay Open Platform, Corporate Bank Transfer) with the V2.1 billing core:
 * - Payment creation for single-school orders and city agent prepayment top-ups
 * - Cryptographically verified webhook processing with amount-tampering protection & idempotency
 * - Active query compensation & expired order closure
 * - Original-route refunds coupled to V2.1 order & prepayment ledger reversal
 * - Daily reconciliation reports & CSV export
 */
@Service
public class PaymentGatewayService {

    private static final Logger log = LoggerFactory.getLogger(PaymentGatewayService.class);
    private static final DateTimeFormatter OUT_NO_TIME =
            DateTimeFormatter.ofPattern("yyyyMMddHHmmss").withZone(ZoneId.of("Asia/Shanghai"));
    private static final CryptoService.TokenClaims GATEWAY_SYSTEM_ACTOR = new CryptoService.TokenClaims(
            "system_payment_gateway", "payment_gateway", "官方支付中台", HqRole.SUPER_ADMIN.code()
    );

    public static final String PURPOSE_ORDER_SETTLEMENT = "order_settlement";
    public static final String PURPOSE_PARTNER_PREPAYMENT_TOPUP = "partner_prepayment_topup";

    private final PaymentTransactionRepository txRepo;
    private final PaymentRefundRepository refundRepo;
    private final PaymentReconciliationRepository reconcileRepo;
    private final BillingOrderRepository orderRepo;
    private final ChannelPartnerRepository partnerRepo;
    private final BillingOrderService billingOrderService;
    private final ChannelPartnerService channelPartnerService;
    private final WechatPayV3GatewayAdapter wechatGateway;
    private final AlipayGatewayAdapter alipayGateway;
    private final BankTransferGatewayAdapter bankTransferGateway;
    private final FinanceChannelConfigService financeConfigService;
    private final Map<String, PaymentChannelGateway> gatewayByChannel;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;

    public PaymentGatewayService(
            PaymentTransactionRepository txRepo,
            PaymentRefundRepository refundRepo,
            PaymentReconciliationRepository reconcileRepo,
            BillingOrderRepository orderRepo,
            ChannelPartnerRepository partnerRepo,
            BillingOrderService billingOrderService,
            ChannelPartnerService channelPartnerService,
            WechatPayV3GatewayAdapter wechatGateway,
            AlipayGatewayAdapter alipayGateway,
            BankTransferGatewayAdapter bankTransferGateway,
            FinanceChannelConfigService financeConfigService,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this.txRepo = txRepo;
        this.refundRepo = refundRepo;
        this.reconcileRepo = reconcileRepo;
        this.orderRepo = orderRepo;
        this.partnerRepo = partnerRepo;
        this.billingOrderService = billingOrderService;
        this.channelPartnerService = channelPartnerService;
        this.wechatGateway = wechatGateway;
        this.alipayGateway = alipayGateway;
        this.bankTransferGateway = bankTransferGateway;
        this.financeConfigService = financeConfigService;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;

        Map<String, PaymentChannelGateway> map = new LinkedHashMap<>();
        registerGateway(map, wechatGateway);
        registerGateway(map, alipayGateway);
        registerGateway(map, bankTransferGateway);
        this.gatewayByChannel = Collections.unmodifiableMap(map);
    }

    private static void registerGateway(Map<String, PaymentChannelGateway> map, PaymentChannelGateway gw) {
        for (String ch : gw.supportedChannels()) {
            map.put(ch, gw);
        }
    }

    private PaymentChannelGateway resolveGateway(String channel) {
        PaymentChannelGateway gw = gatewayByChannel.get(channel);
        if (gw == null) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不支持的支付通道：" + channel);
        }
        return gw;
    }

    public Map<String, Object> getChannelStatuses() {
        List<Map<String, Object>> channels = List.of(
                wechatGateway.describeStatus(),
                alipayGateway.describeStatus(),
                bankTransferGateway.describeStatus()
        );
        return Map.of(
                "ok", true,
                "architecture", "official_direct_sdk_no_sub_clearing",
                "default_expire_minutes", financeConfigService.getFinancePolicy().defaultPaymentExpireMinutes(),
                "channels", channels
        );
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listTransactions(String status, String channel, String orderId, String partnerId) {
        List<Map<String, Object>> items = txRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(t -> TenantContext.matchesCurrentTenant(t.getTenantId()))
                .filter(t -> status == null || status.isBlank() || "all".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(t.getStatus()))
                .filter(t -> channel == null || channel.isBlank() || "all".equalsIgnoreCase(channel)
                        || channel.equalsIgnoreCase(t.getChannel()))
                .filter(t -> orderId == null || orderId.isBlank() || orderId.trim().equals(t.getOrderId()))
                .filter(t -> partnerId == null || partnerId.isBlank() || partnerId.trim().equals(t.getPartnerId()))
                .map(this::serializeTransaction)
                .toList();
        return Map.of("ok", true, "transactions", items, "total", items.size());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getTransactionDetail(String paymentId) {
        PaymentTransaction tx = txRepo.findById(paymentId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "支付交易单不存在"));
        if (!TenantContext.matchesCurrentTenant(tx.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权查看其他租户的支付流水");
        }
        List<Map<String, Object>> refunds = refundRepo.findByPaymentIdOrderByCreatedAtDesc(paymentId).stream()
                .map(this::serializeRefund)
                .toList();
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("transaction", serializeTransaction(tx));
        resp.put("refunds", refunds);
        return resp;
    }

    /**
     * Initiates a payment transaction for a V2.1 single-school order's cash payable portion
     * (after accounting for any available channel prepayment deduction).
     */
    @Transactional
    public Map<String, Object> createOrderPayment(
            String orderId,
            CreateOrderPaymentRequest req,
            CryptoService.TokenClaims actor
    ) {
        BillingOrder order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权为其他租户订单发起收款");
        }
        if ("paid".equalsIgnoreCase(order.getPaymentStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "该订单已完成结算支付，无需重复发起支付");
        }
        if (V21PricingCalculator.ORDER_REFUNDED.equals(order.getStatus())
                || V21PricingCalculator.ORDER_VOIDED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "已作废或已退款订单不可发起支付");
        }

        boolean usePrepay = req.usePrepayment() == null || req.usePrepayment();
        long expectedPrepayDeductFen = 0L;
        if (usePrepay && order.getPrepaymentPartnerId() != null) {
            Optional<ChannelPartner> prepayPartnerOpt = partnerRepo.findById(order.getPrepaymentPartnerId());
            if (prepayPartnerOpt.isPresent()) {
                expectedPrepayDeductFen = Math.min(
                        prepayPartnerOpt.get().getPrepaymentBalanceFen(),
                        order.getYuanqeeSettlementFen()
                );
            }
        }
        long cashPayableFen = order.getYuanqeeSettlementFen() - expectedPrepayDeductFen;
        if (cashPayableFen <= 0L) {
            Map<String, Object> zeroResp = new LinkedHashMap<>();
            zeroResp.put("ok", true);
            zeroResp.put("zero_cash_required", true);
            zeroResp.put("order_id", order.getOrderId());
            zeroResp.put("yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(order.getYuanqeeSettlementFen()));
            zeroResp.put("expected_prepayment_deduction_yuan", V21PricingCalculator.fenToYuan(expectedPrepayDeductFen));
            zeroResp.put("cash_payable_yuan", V21PricingCalculator.fenToYuan(0L));
            zeroResp.put("message", "当前渠道预付款余额已足额覆盖本单元企结算款，无需发起在线支付，请直接确认预付款核销");
            return zeroResp;
        }

        String channel = req.channel().trim().toLowerCase(Locale.ROOT);
        String nowIso = auditChainService.nowIso();

        // Reuse live pending transaction for the same order + channel + amount, or close stale ones
        for (PaymentTransaction existing : txRepo.findByOrderIdOrderByCreatedAtDesc(orderId)) {
            if (!"pending".equals(existing.getStatus())) continue;
            boolean notExpired = existing.getExpireAt() == null || existing.getExpireAt().compareTo(nowIso) > 0;
            if (notExpired && channel.equals(existing.getChannel()) && existing.getAmountFen() == cashPayableFen) {
                return Map.of("ok", true, "reused", true, "transaction", serializeTransaction(existing));
            }
            closePendingTransactionInternal(existing, nowIso, "切换支付通道或重新发起支付单");
        }

        PaymentChannelGateway gw = resolveGateway(channel);
        Instant expireInstant = computeExpireInstant(channel, req.expireMinutes());
        String outTradeNo = generateOutTradeNo("YQO");
        String subject = "YQ Arena 小学版年度服务结算 - " + order.getSchoolName() + " (" + order.getSchoolCode() + ")";

        CreatePaymentResult created = gw.createPayment(new CreatePaymentCmd(
                outTradeNo, channel, cashPayableFen, subject,
                "订单 " + order.getOrderId() + " 元企结算另付金额",
                order.getOrderId(),
                expireInstant,
                req.returnUrl()
        ));

        PaymentTransaction tx = new PaymentTransaction();
        tx.setPaymentId("PAY-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase(Locale.ROOT));
        tx.setOutTradeNo(outTradeNo);
        tx.setBusinessPurpose(PURPOSE_ORDER_SETTLEMENT);
        tx.setOrderId(order.getOrderId());
        tx.setPartnerId(order.getPrepaymentPartnerId() != null ? order.getPrepaymentPartnerId() : order.getSigningPartnerId());
        tx.setSchoolCode(order.getSchoolCode());
        tx.setChannel(channel);
        tx.setProviderTradeNo(created.providerTradeNo());
        tx.setAmountFen(cashPayableFen);
        tx.setCurrency("CNY");
        tx.setSubject(subject);
        tx.setStatus("pending");
        tx.setPayUrl(created.payUrl());
        tx.setCodeUrl(created.codeUrl());
        tx.setFormHtml(created.formHtml());
        tx.setBankMemoCode(created.bankMemoCode());
        tx.setExpireAt(expireInstant.toString());
        tx.setCreatedBy(actor.username());
        tx.setCreatedAt(nowIso);
        tx.setUpdatedAt(nowIso);
        txRepo.saveAndFlush(tx);

        auditChainService.logAudit(order.getOrgId(), order.getSchoolName(), actor.username(), actor.role(),
                "create_order_payment",
                "为订单 " + orderId + " 创建支付单 " + tx.getPaymentId()
                        + "（通道=" + channel + "，商户单号=" + outTradeNo
                        + "，应付现金=" + V21PricingCalculator.fenToYuan(cashPayableFen) + "元）");

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("reused", false);
        resp.put("transaction", serializeTransaction(tx));
        if (created.bankInstructions() != null) {
            resp.put("bank_instructions", created.bankInstructions());
        }
        return resp;
    }

    /**
     * Initiates a payment transaction for a channel partner's prepayment top-up
     * (e.g., 35,760.00 RMB city exclusive agent initial/replenishment prepayment).
     */
    @Transactional
    public Map<String, Object> createPrepaymentTopUpPayment(
            String partnerId,
            CreatePrepaymentTopUpPaymentRequest req,
            CryptoService.TokenClaims actor
    ) {
        ChannelPartner partner = partnerRepo.findById(partnerId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作伙伴不存在"));
        if (!TenantContext.matchesCurrentTenant(partner.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：上游渠道预付款充值单须由总部平台发起并核销");
        }
        if (!channelPartnerService.isTransactable(partner)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "该伙伴当前状态不可发起预付款充值");
        }
        long amountFen = V21PricingCalculator.yuanToFen(req.amountYuan());
        String channel = req.channel().trim().toLowerCase(Locale.ROOT);
        PaymentChannelGateway gw = resolveGateway(channel);
        Instant expireInstant = computeExpireInstant(channel, req.expireMinutes());
        String nowIso = auditChainService.nowIso();
        String outTradeNo = generateOutTradeNo("YQP");
        String subject = "YQ Arena 渠道预付款充值 - " + partner.getPartnerName() + " (" + partner.getPartnerCode() + ")";

        CreatePaymentResult created = gw.createPayment(new CreatePaymentCmd(
                outTradeNo, channel, amountFen, subject,
                req.detail() != null && !req.detail().isBlank() ? req.detail().trim() : subject,
                partner.getPartnerId(),
                expireInstant,
                req.returnUrl()
        ));

        PaymentTransaction tx = new PaymentTransaction();
        tx.setPaymentId("PAY-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase(Locale.ROOT));
        tx.setOutTradeNo(outTradeNo);
        tx.setBusinessPurpose(PURPOSE_PARTNER_PREPAYMENT_TOPUP);
        tx.setPartnerId(partner.getPartnerId());
        tx.setChannel(channel);
        tx.setProviderTradeNo(created.providerTradeNo());
        tx.setAmountFen(amountFen);
        tx.setCurrency("CNY");
        tx.setSubject(subject);
        tx.setStatus("pending");
        tx.setPayUrl(created.payUrl());
        tx.setCodeUrl(created.codeUrl());
        tx.setFormHtml(created.formHtml());
        tx.setBankMemoCode(created.bankMemoCode());
        tx.setExpireAt(expireInstant.toString());
        tx.setCreatedBy(actor.username());
        tx.setCreatedAt(nowIso);
        tx.setUpdatedAt(nowIso);
        txRepo.saveAndFlush(tx);

        auditChainService.logAudit(null, partner.getPartnerName(), actor.username(), actor.role(),
                "create_prepayment_payment",
                "为渠道伙伴「" + partner.getPartnerName() + "」创建预付款充值单 " + tx.getPaymentId()
                        + "（通道=" + channel + "，金额=" + V21PricingCalculator.fenToYuan(amountFen) + "元）");

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("transaction", serializeTransaction(tx));
        if (created.bankInstructions() != null) {
            resp.put("bank_instructions", created.bankInstructions());
        }
        return resp;
    }

    /**
     * Finance confirmation of a corporate bank transfer receipt (对公银行转账电子回单核销).
     * Atomically marks the payment succeeded and triggers downstream order settlement or prepayment credit.
     */
    @Transactional
    public Map<String, Object> confirmBankTransfer(
            String paymentId,
            ConfirmBankTransferRequest req,
            CryptoService.TokenClaims actor
    ) {
        PaymentTransaction tx = txRepo.findByIdForUpdate(paymentId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "支付交易单不存在"));
        if (!TenantContext.matchesCurrentTenant(tx.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的支付单");
        }
        if (!PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(tx.getChannel())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅对公银行转账支付单支持人工银行回单核销；在线通道请通过官方回调或主动查单完成");
        }
        if ("succeeded".equals(tx.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "该对公支付单已完成核销入账，请勿重复操作");
        }
        if (!"pending".equals(tx.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "当前支付单状态（" + tx.getStatus() + "）不可执行核销");
        }

        String nowIso = auditChainService.nowIso();
        tx.setProviderTradeNo(req.bankVoucherRef().trim());
        tx.setBankVoucherRef(req.bankVoucherRef().trim());
        if (req.payerAccount() != null && !req.payerAccount().isBlank()) {
            tx.setPayerAccount(req.payerAccount().trim());
        }
        tx.setStatus("succeeded");
        tx.setNotifyVerified(true);
        tx.setPaidAt(nowIso);
        tx.setUpdatedAt(nowIso);
        txRepo.saveAndFlush(tx);

        Map<String, Object> downstream = settleDownstreamBusiness(
                tx, actor, req.invoiceTitle(), req.invoiceNo(),
                req.note() != null && !req.note().isBlank() ? req.note().trim() : "对公银行转账电子回单财务核销入账"
        );

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("transaction", serializeTransaction(tx));
        resp.put("settlement_result", downstream);
        return resp;
    }

    /**
     * Handles an officially verified WeChat Pay V3 payment webhook callback.
     */
    @Transactional
    public Map<String, Object> handleWechatPaymentWebhook(
            String serialNumber, String nonce, String timestamp, String signature, String signType, String rawBody
    ) {
        VerifiedWebhookEvent event = wechatGateway.verifyAndParsePaymentNotify(
                serialNumber, nonce, timestamp, signature, signType, rawBody
        );
        return processVerifiedWebhookEvent(PaymentChannelGateway.CHANNEL_WECHAT_NATIVE, event);
    }

    /**
     * Handles an officially verified WeChat Pay V3 refund webhook callback.
     */
    @Transactional
    public Map<String, Object> handleWechatRefundWebhook(
            String serialNumber, String nonce, String timestamp, String signature, String signType, String rawBody
    ) {
        VerifiedWebhookEvent event = wechatGateway.verifyAndParseRefundNotify(
                serialNumber, nonce, timestamp, signature, signType, rawBody
        );
        return processVerifiedWebhookEvent(PaymentChannelGateway.CHANNEL_WECHAT_NATIVE, event);
    }

    /**
     * Handles an officially verified Alipay RSA2 asynchronous webhook callback.
     */
    @Transactional
    public Map<String, Object> handleAlipayWebhook(Map<String, String> params) {
        VerifiedWebhookEvent event = alipayGateway.verifyAndParseNotify(params);
        return processVerifiedWebhookEvent("alipay", event);
    }

    /**
     * Core idempotent, amount-verified webhook state machine shared across all official payment gateways.
     */
    @Transactional
    public Map<String, Object> processVerifiedWebhookEvent(String expectedChannelPrefix, VerifiedWebhookEvent event) {
        String nowIso = auditChainService.nowIso();

        if ("REFUND".equalsIgnoreCase(event.eventType())) {
            PaymentRefund refund = refundRepo.findByOutRefundNoForUpdate(event.outRefundNo())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "未找到对应退款单：" + event.outRefundNo()));
            if ("succeeded".equals(refund.getStatus())) {
                return Map.of("ok", true, "idempotent_replay", true, "refund_id", refund.getRefundId());
            }
            if (event.amountFen() > 0 && event.amountFen() != refund.getAmountFen()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "退款回调金额与本地退款单金额不一致");
            }
            refund.setStatus("SUCCEEDED".equalsIgnoreCase(event.status()) ? "succeeded" : "failed");
            if (event.providerRefundNo() != null && !event.providerRefundNo().isBlank()) {
                refund.setProviderRefundNo(event.providerRefundNo());
            }
            refund.setRefundedAt(event.paidAtIso() != null ? event.paidAtIso() : nowIso);
            refund.setNotifyRawJson(event.rawJson());
            refund.setUpdatedAt(nowIso);
            refundRepo.saveAndFlush(refund);

            if ("succeeded".equals(refund.getStatus())) {
                txRepo.findByIdForUpdate(refund.getPaymentId()).ifPresent(tx -> {
                    tx.setStatus("refunded");
                    tx.setUpdatedAt(nowIso);
                    txRepo.save(tx);
                });
            }
            return Map.of("ok", true, "idempotent_replay", false, "refund_id", refund.getRefundId(), "status", refund.getStatus());
        }

        PaymentTransaction tx = txRepo.findByOutTradeNoForUpdate(event.outTradeNo())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "未找到对应商户支付单：" + event.outTradeNo()));

        if (!tx.getChannel().startsWith(expectedChannelPrefix)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "回调通道与支付单绑定通道不一致");
        }

        if ("succeeded".equals(tx.getStatus()) || "refunded".equals(tx.getStatus())) {
            return Map.of("ok", true, "idempotent_replay", true, "payment_id", tx.getPaymentId());
        }

        // Strict anti-tampering amount validation
        if (event.amountFen() != tx.getAmountFen()) {
            String msg = "回调实付金额（" + event.amountFen() + " 分）与本地应付金额（" + tx.getAmountFen() + " 分）不匹配，已拦截入账";
            tx.setFailureReason(msg);
            tx.setNotifyRawJson(event.rawJson());
            tx.setUpdatedAt(nowIso);
            txRepo.saveAndFlush(tx);
            auditChainService.logAudit(null, tx.getOutTradeNo(), "payment_webhook", "system",
                    "payment_amount_mismatch_blocked", msg + "（支付单 " + tx.getPaymentId() + "）");
            throw new BusinessException(ErrorCode.BAD_REQUEST, msg);
        }

        if ("SUCCEEDED".equalsIgnoreCase(event.status())) {
            tx.setStatus("succeeded");
            tx.setProviderTradeNo(event.providerTradeNo());
            tx.setPayerAccount(event.payerAccount());
            tx.setPaidAt(event.paidAtIso() != null ? event.paidAtIso() : nowIso);
            tx.setNotifyVerified(true);
            tx.setNotifyRawJson(event.rawJson());
            tx.setUpdatedAt(nowIso);
            txRepo.saveAndFlush(tx);

            Map<String, Object> downstream = settleDownstreamBusiness(
                    tx, GATEWAY_SYSTEM_ACTOR, null, null,
                    "官方支付通道（" + tx.getChannel() + "）验签回调自动入账"
            );
            return Map.of(
                    "ok", true,
                    "idempotent_replay", false,
                    "payment_id", tx.getPaymentId(),
                    "status", tx.getStatus(),
                    "settlement_result", downstream
            );
        }

        if ("CLOSED".equalsIgnoreCase(event.status())) {
            tx.setStatus("closed");
            tx.setClosedAt(nowIso);
            tx.setNotifyRawJson(event.rawJson());
            tx.setUpdatedAt(nowIso);
            txRepo.saveAndFlush(tx);
        } else {
            tx.setFailureReason("通道回调状态：" + event.status());
            tx.setNotifyRawJson(event.rawJson());
            tx.setUpdatedAt(nowIso);
            txRepo.saveAndFlush(tx);
        }
        return Map.of("ok", true, "idempotent_replay", false, "payment_id", tx.getPaymentId(), "status", tx.getStatus());
    }

    /**
     * Actively queries the official WeChat Pay V3 / Alipay API to reconcile missed webhooks
     * or auto-close expired unpaid transactions.
     */
    @Transactional
    public Map<String, Object> syncPaymentStatus(String paymentId, CryptoService.TokenClaims actor) {
        PaymentTransaction tx = txRepo.findByIdForUpdate(paymentId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "支付交易单不存在"));
        if (!TenantContext.matchesCurrentTenant(tx.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的支付单");
        }
        String nowIso = auditChainService.nowIso();

        if (!"pending".equals(tx.getStatus())) {
            return Map.of("ok", true, "changed", false, "transaction", serializeTransaction(tx));
        }

        tx.setLastQueryAt(nowIso);
        if (PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(tx.getChannel())) {
            if (tx.getExpireAt() != null && tx.getExpireAt().compareTo(nowIso) < 0) {
                tx.setStatus("closed");
                tx.setClosedAt(nowIso);
                tx.setFailureReason("对公汇款支付单超期未核销自动关闭");
                tx.setUpdatedAt(nowIso);
                txRepo.saveAndFlush(tx);
                return Map.of("ok", true, "changed", true, "transaction", serializeTransaction(tx));
            }
            tx.setUpdatedAt(nowIso);
            txRepo.save(tx);
            return Map.of("ok", true, "changed", false, "transaction", serializeTransaction(tx));
        }

        PaymentChannelGateway gw = resolveGateway(tx.getChannel());
        QueryPaymentResult queried = gw.queryPayment(tx.getOutTradeNo(), tx.getChannel());

        if ("PAID".equalsIgnoreCase(queried.tradeState())) {
            if (queried.paidAmountFen() != null && queried.paidAmountFen() != tx.getAmountFen()) {
                String msg = "主动查单金额（" + queried.paidAmountFen() + " 分）与本地应付金额（" + tx.getAmountFen() + " 分）不一致";
                tx.setFailureReason(msg);
                tx.setUpdatedAt(nowIso);
                txRepo.saveAndFlush(tx);
                throw new BusinessException(ErrorCode.BAD_REQUEST, msg);
            }
            tx.setStatus("succeeded");
            tx.setProviderTradeNo(queried.providerTradeNo());
            tx.setPayerAccount(queried.payerAccount());
            tx.setPaidAt(queried.paidAtIso() != null ? queried.paidAtIso() : nowIso);
            tx.setNotifyVerified(true);
            tx.setNotifyRawJson(queried.rawJson());
            tx.setUpdatedAt(nowIso);
            txRepo.saveAndFlush(tx);

            Map<String, Object> downstream = settleDownstreamBusiness(
                    tx, actor != null ? actor : GATEWAY_SYSTEM_ACTOR, null, null,
                    "主动查单补偿确认到账（" + tx.getChannel() + "）"
            );
            return Map.of("ok", true, "changed", true, "transaction", serializeTransaction(tx), "settlement_result", downstream);
        }

        if ("CLOSED".equalsIgnoreCase(queried.tradeState()) || "FAILED".equalsIgnoreCase(queried.tradeState())) {
            tx.setStatus("CLOSED".equalsIgnoreCase(queried.tradeState()) ? "closed" : "failed");
            tx.setClosedAt(nowIso);
            tx.setUpdatedAt(nowIso);
            txRepo.saveAndFlush(tx);
            return Map.of("ok", true, "changed", true, "transaction", serializeTransaction(tx));
        }

        // Still pending: close if expired
        if (tx.getExpireAt() != null && tx.getExpireAt().compareTo(nowIso) < 0) {
            closePendingTransactionInternal(tx, nowIso, "超时未支付，系统主动关单");
            return Map.of("ok", true, "changed", true, "transaction", serializeTransaction(tx));
        }

        tx.setUpdatedAt(nowIso);
        txRepo.save(tx);
        return Map.of("ok", true, "changed", false, "transaction", serializeTransaction(tx));
    }

    /**
     * Background compensation loop invoked under ShedLock to catch missed callbacks and close expired trades.
     */
    @Transactional
    public int pollPendingPaymentsForCompensation() {
        return TenantContext.runAsSystem(() -> {
            String nowIso = auditChainService.nowIso();
            int changedCount = 0;

            // 1. Online channels active query compensation (executed inside each transaction's owning tenant context)
            List<PaymentTransaction> onlinePending = txRepo.findByStatusAndChannelInOrderByCreatedAtAsc(
                    "pending",
                    List.of(PaymentChannelGateway.CHANNEL_WECHAT_NATIVE,
                            PaymentChannelGateway.CHANNEL_ALIPAY_PAGE,
                            PaymentChannelGateway.CHANNEL_ALIPAY_PRECREATE)
            );
            Instant minAgeCutoff = Instant.now().minus(Duration.ofSeconds(30));
            for (PaymentTransaction tx : onlinePending) {
                try {
                    if (Instant.parse(tx.getCreatedAt()).isAfter(minAgeCutoff)) continue;
                    boolean changed = TenantContext.runInTenant(tx.getTenantId(), () -> {
                        PaymentChannelGateway gw = gatewayByChannel.get(tx.getChannel());
                        if (gw == null || !gw.isConfigured()) return false;
                        Map<String, Object> res = syncPaymentStatus(tx.getPaymentId(), GATEWAY_SYSTEM_ACTOR);
                        return Boolean.TRUE.equals(res.get("changed"));
                    });
                    if (changed) {
                        changedCount++;
                    }
                } catch (Exception e) {
                    log.warn("Payment sync compensation failed for {}: {}", tx.getPaymentId(), e.getMessage());
                }
            }

            // 2. Close expired bank transfer transactions
            List<PaymentTransaction> expired = txRepo.findByStatusAndExpireAtBefore("pending", nowIso);
            for (PaymentTransaction tx : expired) {
                if (!PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(tx.getChannel())) continue;
                PaymentTransaction locked = txRepo.findByIdForUpdate(tx.getPaymentId()).orElse(null);
                if (locked != null && "pending".equals(locked.getStatus())) {
                    locked.setStatus("closed");
                    locked.setClosedAt(nowIso);
                    locked.setFailureReason("对公转账支付单超时未核销自动关闭");
                    locked.setUpdatedAt(nowIso);
                    txRepo.save(locked);
                    changedCount++;
                }
            }
            return changedCount;
        });
    }

    /**
     * Executes an original-route refund via the official payment channel SDK (or corporate bank refund record)
     * and atomically reverses the linked V2.1 order (prepayment ledger, quota slot, optional license revocation).
     */
    @Transactional
    public Map<String, Object> refundPayment(
            String paymentId,
            RefundPaymentRequest req,
            CryptoService.TokenClaims actor
    ) {
        PaymentTransaction tx = txRepo.findByIdForUpdate(paymentId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "支付交易单不存在"));
        if (!TenantContext.matchesCurrentTenant(tx.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的支付单");
        }
        if (!"succeeded".equals(tx.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅支付成功的交易单支持原路退款，当前状态：" + tx.getStatus());
        }
        long refundFen = req.amountYuan() != null
                ? V21PricingCalculator.yuanToFen(req.amountYuan())
                : tx.getAmountFen();
        if (refundFen <= 0 || refundFen > tx.getAmountFen()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "退款金额须大于 0 且不超过原支付金额");
        }

        String nowIso = auditChainService.nowIso();
        String outRefundNo = generateOutTradeNo("YQR");
        PaymentChannelGateway gw = resolveGateway(tx.getChannel());

        RefundPaymentResult gwRes;
        if (PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(tx.getChannel())
                && req.providerRefundNo() != null && !req.providerRefundNo().isBlank()) {
            gwRes = new RefundPaymentResult("SUCCEEDED", req.providerRefundNo().trim(), nowIso,
                    "{\"channel\":\"bank_transfer\",\"manual_ref\":\"" + req.providerRefundNo().trim() + "\"}");
        } else {
            gwRes = gw.refundPayment(new RefundPaymentCmd(
                    tx.getOutTradeNo(), tx.getProviderTradeNo(), outRefundNo,
                    tx.getAmountFen(), refundFen, req.reason().trim()
            ), tx.getChannel());
        }

        PaymentRefund refund = new PaymentRefund();
        refund.setRefundId("RFD-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase(Locale.ROOT));
        refund.setOutRefundNo(outRefundNo);
        refund.setPaymentId(tx.getPaymentId());
        refund.setOutTradeNo(tx.getOutTradeNo());
        refund.setOrderId(tx.getOrderId());
        refund.setPartnerId(tx.getPartnerId());
        refund.setChannel(tx.getChannel());
        refund.setProviderRefundNo(gwRes.providerRefundNo());
        refund.setAmountFen(refundFen);
        refund.setStatus("SUCCEEDED".equalsIgnoreCase(gwRes.status()) ? "succeeded"
                : "PROCESSING".equalsIgnoreCase(gwRes.status()) ? "processing" : "failed");
        refund.setReason(req.reason().trim());
        refund.setNotifyRawJson(gwRes.rawJson());
        refund.setRefundedAt("succeeded".equals(refund.getStatus())
                ? (gwRes.refundedAtIso() != null ? gwRes.refundedAtIso() : nowIso) : null);
        refund.setCreatedBy(actor.username());
        refund.setCreatedAt(nowIso);
        refund.setUpdatedAt(nowIso);
        refundRepo.saveAndFlush(refund);

        if ("failed".equals(refund.getStatus())) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "通道原路退款失败，请稍后重试");
        }

        tx.setStatus("refunded");
        tx.setUpdatedAt(nowIso);
        txRepo.saveAndFlush(tx);

        // Reverse linked V2.1 order if applicable and not already refunded
        Map<String, Object> orderReversal = null;
        if (PURPOSE_ORDER_SETTLEMENT.equals(tx.getBusinessPurpose()) && tx.getOrderId() != null) {
            Optional<BillingOrder> orderOpt = orderRepo.findById(tx.getOrderId());
            if (orderOpt.isPresent()
                    && !V21PricingCalculator.ORDER_REFUNDED.equals(orderOpt.get().getStatus())
                    && !V21PricingCalculator.ORDER_VOIDED.equals(orderOpt.get().getStatus())) {
                orderReversal = billingOrderService.voidOrRefundOrder(
                        tx.getOrderId(),
                        new VoidRefundOrderRequest(
                                "支付单 " + paymentId + " 原路退款（" + outRefundNo + "）：" + req.reason().trim(),
                                req.revokeLicense() == null || req.revokeLicense()
                        ),
                        actor
                );
            }
        }

        auditChainService.logAudit(null, tx.getOutTradeNo(), actor.username(), actor.role(),
                "refund_payment",
                "原路退款支付单 " + paymentId + "（退款单 " + refund.getRefundId()
                        + "，金额 " + V21PricingCalculator.fenToYuan(refundFen) + "元，通道状态=" + refund.getStatus() + "）");
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("transaction", serializeTransaction(tx));
        resp.put("refund", serializeRefund(refund));
        if (orderReversal != null) {
            resp.put("order_reversal", orderReversal);
        }
        return resp;
    }

    /**
     * Generates or updates daily payment channel reconciliation records for the target billDate.
     */
    @Transactional
    public Map<String, Object> runDailyReconciliation(RunReconciliationRequest req, CryptoService.TokenClaims actor) {
        LocalDate billDate = (req != null && req.billDate() != null && !req.billDate().isBlank())
                ? LocalDate.parse(req.billDate().trim())
                : LocalDate.now().minusDays(1);
        String billDateStr = billDate.toString();
        String requestedChannel = (req != null && req.channel() != null && !req.channel().isBlank())
                ? req.channel().trim().toLowerCase(Locale.ROOT)
                : "all";

        List<String> targetChannels = "all".equals(requestedChannel)
                ? List.of(PaymentChannelGateway.CHANNEL_WECHAT_NATIVE,
                PaymentChannelGateway.CHANNEL_ALIPAY_PAGE,
                PaymentChannelGateway.CHANNEL_ALIPAY_PRECREATE,
                PaymentChannelGateway.CHANNEL_BANK_TRANSFER)
                : List.of(requestedChannel);

        String targetTenantId = TenantContext.currentWriteTenantId();
        List<PaymentTransaction> allTx = txRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(t -> TenantScopeGuard.sameTenant(t.getTenantId(), targetTenantId)).toList();
        List<PaymentRefund> allRefunds = refundRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(r -> TenantScopeGuard.sameTenant(r.getTenantId(), targetTenantId)).toList();
        String nowIso = auditChainService.nowIso();
        String actorName = actor != null ? actor.username() : "system_reconciler";

        List<Map<String, Object>> reports = new ArrayList<>();
        for (String ch : targetChannels) {
            int localPaidCount = 0;
            long localPaidFen = 0L;
            Map<String, Long> localPaidMap = new LinkedHashMap<>();
            for (PaymentTransaction t : allTx) {
                if (!ch.equals(t.getChannel())) continue;
                if (("succeeded".equals(t.getStatus()) || "refunded".equals(t.getStatus()))
                        && t.getPaidAt() != null && t.getPaidAt().startsWith(billDateStr)) {
                    localPaidCount++;
                    localPaidFen += t.getAmountFen();
                    localPaidMap.put(t.getOutTradeNo(), t.getAmountFen());
                }
            }
            int localRefundCount = 0;
            long localRefundFen = 0L;
            for (PaymentRefund r : allRefunds) {
                if (!ch.equals(r.getChannel())) continue;
                if ("succeeded".equals(r.getStatus())
                        && r.getRefundedAt() != null && r.getRefundedAt().startsWith(billDateStr)) {
                    localRefundCount++;
                    localRefundFen += r.getAmountFen();
                }
            }

            PaymentChannelGateway gw = gatewayByChannel.get(ch);
            Optional<ChannelBillSummary> billOpt = (gw != null && gw.isConfigured())
                    ? gw.fetchDailyBill(billDate, ch)
                    : Optional.empty();

            int channelPaidCount = localPaidCount;
            long channelPaidFen = localPaidFen;
            int channelRefundCount = localRefundCount;
            long channelRefundFen = localRefundFen;
            List<Map<String, Object>> discrepancies = new ArrayList<>();
            String status = "matched";

            if (billOpt.isPresent() && billOpt.get().available()) {
                ChannelBillSummary cb = billOpt.get();
                channelPaidCount = cb.paidCount();
                channelPaidFen = cb.paidFen();
                channelRefundCount = cb.refundCount();
                channelRefundFen = cb.refundFen();
                if (channelPaidFen != localPaidFen || channelPaidCount != localPaidCount
                        || channelRefundFen != localRefundFen) {
                    status = "mismatch";
                    discrepancies.add(Map.of(
                            "type", "summary_mismatch",
                            "local_paid_fen", localPaidFen,
                            "channel_paid_fen", channelPaidFen,
                            "local_refund_fen", localRefundFen,
                            "channel_refund_fen", channelRefundFen
                    ));
                }
            } else if (!PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(ch) && localPaidCount > 0) {
                status = "pending_channel_bill";
                discrepancies.add(Map.of(
                        "type", "channel_bill_not_fetched",
                        "note", billOpt.map(ChannelBillSummary::note).orElse("通道未配置或官方 T+1 对账单尚未下载，当前按本地已验签入账流水汇总")
                ));
            }

            PaymentReconciliation rec = reconcileRepo.findByTenantIdAndBillDateAndChannel(targetTenantId, billDateStr, ch)
                    .orElseGet(() -> {
                        PaymentReconciliation created = new PaymentReconciliation();
                        String prefix = TenantContext.DEFAULT_TENANT_ID.equals(targetTenantId) ? "" : (targetTenantId + "-");
                        created.setReconcileId("REC-" + prefix + billDateStr.replace("-", "") + "-"
                                + ch.toUpperCase(Locale.ROOT).replace("_", ""));
                        created.setTenantId(targetTenantId);
                        created.setBillDate(billDateStr);
                        created.setChannel(ch);
                        created.setCreatedAt(nowIso);
                        return created;
                    });

            rec.setLocalPaidCount(localPaidCount);
            rec.setLocalPaidFen(localPaidFen);
            rec.setLocalRefundCount(localRefundCount);
            rec.setLocalRefundFen(localRefundFen);
            rec.setChannelPaidCount(channelPaidCount);
            rec.setChannelPaidFen(channelPaidFen);
            rec.setChannelRefundCount(channelRefundCount);
            rec.setChannelRefundFen(channelRefundFen);
            rec.setDiscrepancyCount(discrepancies.size());
            rec.setStatus(status);
            try {
                rec.setDiscrepanciesJson(objectMapper.writeValueAsString(discrepancies));
            } catch (Exception e) {
                rec.setDiscrepanciesJson("[]");
            }
            rec.setGeneratedBy(actorName);
            rec.setUpdatedAt(nowIso);
            reconcileRepo.save(rec);
            reports.add(serializeReconciliation(rec));
        }

        return Map.of("ok", true, "bill_date", billDateStr, "reconciliations", reports);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listReconciliations() {
        List<Map<String, Object>> items = reconcileRepo.findAllByOrderByBillDateDescChannelAsc().stream()
                .filter(r -> TenantContext.matchesCurrentTenant(r.getTenantId()))
                .map(this::serializeReconciliation)
                .toList();
        return Map.of("ok", true, "reconciliations", items, "total", items.size());
    }

    @Transactional(readOnly = true)
    public byte[] exportReconciliationsCsv() {
        List<PaymentReconciliation> rows = reconcileRepo.findAllByOrderByBillDateDescChannelAsc().stream()
                .filter(r -> TenantContext.matchesCurrentTenant(r.getTenantId()))
                .toList();
        StringBuilder sb = new StringBuilder("\uFEFF");
        sb.append("对账编号,账单日期,支付通道,本地实收笔数,本地实收金额(元),本地退款笔数,本地退款金额(元),")
                .append("通道实收笔数,通道实收金额(元),通道退款笔数,通道退款金额(元),差异项数,对账状态,生成人,更新时间\n");
        for (PaymentReconciliation r : rows) {
            sb.append(StringSupport.csvCell(r.getReconcileId())).append(',')
                    .append(StringSupport.csvCell(r.getBillDate())).append(',')
                    .append(StringSupport.csvCell(r.getChannel())).append(',')
                    .append(r.getLocalPaidCount()).append(',')
                    .append(V21PricingCalculator.fenToYuan(r.getLocalPaidFen())).append(',')
                    .append(r.getLocalRefundCount()).append(',')
                    .append(V21PricingCalculator.fenToYuan(r.getLocalRefundFen())).append(',')
                    .append(r.getChannelPaidCount()).append(',')
                    .append(V21PricingCalculator.fenToYuan(r.getChannelPaidFen())).append(',')
                    .append(r.getChannelRefundCount()).append(',')
                    .append(V21PricingCalculator.fenToYuan(r.getChannelRefundFen())).append(',')
                    .append(r.getDiscrepancyCount()).append(',')
                    .append(StringSupport.csvCell(r.getStatus())).append(',')
                    .append(StringSupport.csvCell(r.getGeneratedBy())).append(',')
                    .append(StringSupport.csvCell(r.getUpdatedAt())).append('\n');
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    private Map<String, Object> settleDownstreamBusiness(
            PaymentTransaction tx,
            CryptoService.TokenClaims actor,
            String invoiceTitle,
            String invoiceNo,
            String note
    ) {
        String providerRef = tx.getChannel().toUpperCase(Locale.ROOT) + ":"
                + (tx.getProviderTradeNo() != null ? tx.getProviderTradeNo() : tx.getOutTradeNo());

        if (PURPOSE_ORDER_SETTLEMENT.equals(tx.getBusinessPurpose()) && tx.getOrderId() != null) {
            BillingOrder order = orderRepo.findById(tx.getOrderId()).orElse(null);
            if (order != null && !"paid".equalsIgnoreCase(order.getPaymentStatus())) {
                // Only deduct prepayment when cash paid is strictly less than full Yuanqee settlement
                // (prevents double-deducting prepayment when a partner chose to pay 100% in cash).
                boolean applyPrepayment = tx.getAmountFen() < order.getYuanqeeSettlementFen();
                return billingOrderService.confirmPayment(
                        tx.getOrderId(),
                        new ConfirmOrderPaymentRequest(providerRef, invoiceTitle, invoiceNo, applyPrepayment, note),
                        actor
                );
            }
            return Map.of("ok", true, "already_settled", true, "order_id", tx.getOrderId());
        }

        if (PURPOSE_PARTNER_PREPAYMENT_TOPUP.equals(tx.getBusinessPurpose()) && tx.getPartnerId() != null) {
            return channelPartnerService.topUpPrepayment(
                    tx.getPartnerId(),
                    new TopUpPrepaymentRequest(
                            V21PricingCalculator.fenToYuan(tx.getAmountFen()),
                            providerRef,
                            note + "（商户单号 " + tx.getOutTradeNo() + "）"
                    ),
                    actor
            );
        }

        return Map.of("ok", true, "settled", false);
    }

    private void closePendingTransactionInternal(PaymentTransaction tx, String nowIso, String reason) {
        try {
            PaymentChannelGateway gw = gatewayByChannel.get(tx.getChannel());
            if (gw != null && gw.isConfigured()) {
                gw.closePayment(tx.getOutTradeNo(), tx.getChannel());
            }
        } catch (Exception e) {
            log.warn("Best-effort channel close failed for {}: {}", tx.getOutTradeNo(), e.getMessage());
        }
        tx.setStatus("closed");
        tx.setClosedAt(nowIso);
        tx.setFailureReason(reason);
        tx.setUpdatedAt(nowIso);
        txRepo.save(tx);
    }

    private Instant computeExpireInstant(String channel, Integer requestedMinutes) {
        if (requestedMinutes != null) {
            return Instant.now().plus(Duration.ofMinutes(requestedMinutes));
        }
        if (PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(channel)) {
            return Instant.now().plus(Duration.ofHours(bankTransferGateway.getExpireHours()));
        }
        return Instant.now().plus(Duration.ofMinutes(financeConfigService.getFinancePolicy().defaultPaymentExpireMinutes()));
    }

    private static String generateOutTradeNo(String prefix) {
        // Max 27 chars (<= WeChat Pay 32-char limit and Alipay 64-char limit)
        return prefix + OUT_NO_TIME.format(Instant.now())
                + UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase(Locale.ROOT);
    }

    public Map<String, Object> serializeTransaction(PaymentTransaction t) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("payment_id", t.getPaymentId());
        m.put("out_trade_no", t.getOutTradeNo());
        m.put("business_purpose", t.getBusinessPurpose());
        m.put("order_id", t.getOrderId());
        m.put("partner_id", t.getPartnerId());
        m.put("school_code", t.getSchoolCode());
        m.put("channel", t.getChannel());
        m.put("provider_trade_no", t.getProviderTradeNo());
        m.put("amount_fen", t.getAmountFen());
        m.put("amount_yuan", V21PricingCalculator.fenToYuan(t.getAmountFen()));
        m.put("currency", t.getCurrency());
        m.put("subject", t.getSubject());
        m.put("status", t.getStatus());
        m.put("pay_url", t.getPayUrl());
        m.put("code_url", t.getCodeUrl());
        m.put("form_html", t.getFormHtml());
        m.put("bank_memo_code", t.getBankMemoCode());
        if (PaymentChannelGateway.CHANNEL_BANK_TRANSFER.equals(t.getChannel()) && t.getBankMemoCode() != null) {
            m.put("bank_instructions", bankTransferGateway.buildBankInstructions(t.getBankMemoCode(), t.getAmountFen()));
        }
        m.put("bank_voucher_ref", t.getBankVoucherRef());
        m.put("payer_account", t.getPayerAccount());
        m.put("expire_at", t.getExpireAt());
        m.put("paid_at", t.getPaidAt());
        m.put("closed_at", t.getClosedAt());
        m.put("notify_verified", t.isNotifyVerified());
        m.put("last_query_at", t.getLastQueryAt());
        m.put("failure_reason", t.getFailureReason());
        m.put("created_by", t.getCreatedBy());
        m.put("created_at", t.getCreatedAt());
        m.put("updated_at", t.getUpdatedAt());
        return m;
    }

    public Map<String, Object> serializeRefund(PaymentRefund r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("refund_id", r.getRefundId());
        m.put("out_refund_no", r.getOutRefundNo());
        m.put("payment_id", r.getPaymentId());
        m.put("out_trade_no", r.getOutTradeNo());
        m.put("order_id", r.getOrderId());
        m.put("partner_id", r.getPartnerId());
        m.put("channel", r.getChannel());
        m.put("provider_refund_no", r.getProviderRefundNo());
        m.put("amount_fen", r.getAmountFen());
        m.put("amount_yuan", V21PricingCalculator.fenToYuan(r.getAmountFen()));
        m.put("status", r.getStatus());
        m.put("reason", r.getReason());
        m.put("refunded_at", r.getRefundedAt());
        m.put("created_by", r.getCreatedBy());
        m.put("created_at", r.getCreatedAt());
        m.put("updated_at", r.getUpdatedAt());
        return m;
    }

    public Map<String, Object> serializeReconciliation(PaymentReconciliation r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("reconcile_id", r.getReconcileId());
        m.put("bill_date", r.getBillDate());
        m.put("channel", r.getChannel());
        m.put("local_paid_count", r.getLocalPaidCount());
        m.put("local_paid_yuan", V21PricingCalculator.fenToYuan(r.getLocalPaidFen()));
        m.put("local_refund_count", r.getLocalRefundCount());
        m.put("local_refund_yuan", V21PricingCalculator.fenToYuan(r.getLocalRefundFen()));
        m.put("channel_paid_count", r.getChannelPaidCount());
        m.put("channel_paid_yuan", V21PricingCalculator.fenToYuan(r.getChannelPaidFen()));
        m.put("channel_refund_count", r.getChannelRefundCount());
        m.put("channel_refund_yuan", V21PricingCalculator.fenToYuan(r.getChannelRefundFen()));
        m.put("discrepancy_count", r.getDiscrepancyCount());
        m.put("status", r.getStatus());
        m.put("discrepancies_json", r.getDiscrepanciesJson());
        m.put("generated_by", r.getGeneratedBy());
        m.put("created_at", r.getCreatedAt());
        m.put("updated_at", r.getUpdatedAt());
        return m;
    }
}
