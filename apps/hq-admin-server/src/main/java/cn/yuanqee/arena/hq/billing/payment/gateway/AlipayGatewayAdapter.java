package cn.yuanqee.arena.hq.billing.payment.gateway;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import com.alipay.api.AlipayApiException;
import com.alipay.api.AlipayClient;
import com.alipay.api.DefaultAlipayClient;
import com.alipay.api.domain.AlipayDataDataserviceBillDownloadurlQueryModel;
import com.alipay.api.domain.AlipayTradeCloseModel;
import com.alipay.api.domain.AlipayTradePagePayModel;
import com.alipay.api.domain.AlipayTradePrecreateModel;
import com.alipay.api.domain.AlipayTradeQueryModel;
import com.alipay.api.domain.AlipayTradeRefundModel;
import com.alipay.api.internal.util.AlipaySignature;
import com.alipay.api.request.AlipayDataDataserviceBillDownloadurlQueryRequest;
import com.alipay.api.request.AlipayTradeCloseRequest;
import com.alipay.api.request.AlipayTradePagePayRequest;
import com.alipay.api.request.AlipayTradePrecreateRequest;
import com.alipay.api.request.AlipayTradeQueryRequest;
import com.alipay.api.request.AlipayTradeRefundRequest;
import com.alipay.api.response.AlipayDataDataserviceBillDownloadurlQueryResponse;
import com.alipay.api.response.AlipayTradeCloseResponse;
import com.alipay.api.response.AlipayTradePagePayResponse;
import com.alipay.api.response.AlipayTradePrecreateResponse;
import com.alipay.api.response.AlipayTradeQueryResponse;
import com.alipay.api.response.AlipayTradeRefundResponse;
import io.github.resilience4j.bulkhead.Bulkhead;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.function.Supplier;

/**
 * Official Alipay Open Platform SDK (com.alipay.sdk:alipay-sdk-java) direct adapter.
 * Supports PC Website Checkout (alipay_page), Face-to-Face QR Code (alipay_precreate),
 * active trade query, trade close, original-route refund, RSA2 webhook verification,
 * and daily settlement bill lookup.
 */
@Component
public class AlipayGatewayAdapter implements PaymentChannelGateway {

    private static final Logger log = LoggerFactory.getLogger(AlipayGatewayAdapter.class);
    private static final DateTimeFormatter ALIPAY_TIME_FMT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss").withZone(ZoneId.of("Asia/Shanghai"));

    private final boolean enabled;
    private final String appId;
    private final String sellerId;
    private final String gatewayUrl;
    private final String privateKey;
    private final String alipayPublicKey;
    private final String signType;
    private final String notifyUrl;
    private final String returnUrl;
    private final CircuitBreaker circuitBreaker;
    private final Bulkhead bulkhead;

    private volatile AlipayClient cachedClient;

    public AlipayGatewayAdapter(
            @Value("${yq.hq.payment.alipay.enabled:false}") boolean enabled,
            @Value("${yq.hq.payment.alipay.app-id:}") String appId,
            @Value("${yq.hq.payment.alipay.seller-id:}") String sellerId,
            @Value("${yq.hq.payment.alipay.gateway-url:https://openapi.alipay.com/gateway.do}") String gatewayUrl,
            @Value("${yq.hq.payment.alipay.private-key:}") String privateKey,
            @Value("${yq.hq.payment.alipay.alipay-public-key:}") String alipayPublicKey,
            @Value("${yq.hq.payment.alipay.sign-type:RSA2}") String signType,
            @Value("${yq.hq.payment.alipay.notify-url:}") String notifyUrl,
            @Value("${yq.hq.payment.alipay.return-url:}") String returnUrl,
            CircuitBreakerRegistry cbRegistry,
            BulkheadRegistry bhRegistry
    ) {
        this.enabled = enabled;
        this.appId = trimToEmpty(appId);
        this.sellerId = trimToEmpty(sellerId);
        this.gatewayUrl = trimToEmpty(gatewayUrl).isEmpty() ? "https://openapi.alipay.com/gateway.do" : gatewayUrl.trim();
        this.privateKey = normalizeKeyBody(privateKey);
        this.alipayPublicKey = normalizeKeyBody(alipayPublicKey);
        this.signType = trimToEmpty(signType).isEmpty() ? "RSA2" : signType.trim().toUpperCase(Locale.ROOT);
        this.notifyUrl = trimToEmpty(notifyUrl);
        this.returnUrl = trimToEmpty(returnUrl);
        this.circuitBreaker = cbRegistry.circuitBreaker("paymentGateway");
        this.bulkhead = bhRegistry.bulkhead("paymentGateway");
    }

    @Override
    public Set<String> supportedChannels() {
        return Set.of(CHANNEL_ALIPAY_PAGE, CHANNEL_ALIPAY_PRECREATE);
    }

    @Override
    public String displayName() {
        return "支付宝官方直连（电脑网站 + 当面付扫码 / RSA2）";
    }

    @Override
    public boolean isEnabled() {
        return enabled;
    }

    @Override
    public boolean isConfigured() {
        return enabled && !appId.isEmpty() && !privateKey.isEmpty() && !alipayPublicKey.isEmpty();
    }

    @Override
    public Map<String, Object> describeStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("channels", List.of(CHANNEL_ALIPAY_PAGE, CHANNEL_ALIPAY_PRECREATE));
        m.put("display_name", displayName());
        m.put("sdk", "com.alipay.sdk:alipay-sdk-java:4.40.1120.ALL");
        m.put("enabled", enabled);
        m.put("configured", isConfigured());
        m.put("gateway_url", gatewayUrl);
        m.put("sign_type", signType);
        m.put("app_id_configured", !appId.isEmpty());
        m.put("notify_url_configured", !notifyUrl.isEmpty());
        return m;
    }

    protected AlipayClient getOrCreateClient() {
        if (!isConfigured()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE,
                    "支付宝官方通道未完成配置（请设置 YQ_ALIPAY_ENABLED=true、YQ_ALIPAY_APP_ID、YQ_ALIPAY_PRIVATE_KEY、YQ_ALIPAY_PUBLIC_KEY、YQ_ALIPAY_NOTIFY_URL）");
        }
        AlipayClient client = cachedClient;
        if (client == null) {
            synchronized (this) {
                client = cachedClient;
                if (client == null) {
                    client = new DefaultAlipayClient(
                            gatewayUrl, appId, privateKey, "json", "UTF-8", alipayPublicKey, signType
                    );
                    cachedClient = client;
                }
            }
        }
        return client;
    }

    @Override
    public CreatePaymentResult createPayment(CreatePaymentCmd cmd) {
        AlipayClient client = getOrCreateClient();
        String amountStr = V21PricingCalculator.fenToYuan(cmd.amountFen()).toPlainString();
        String timeExpire = cmd.expireAt() != null ? ALIPAY_TIME_FMT.format(cmd.expireAt()) : null;

        if (CHANNEL_ALIPAY_PAGE.equals(cmd.channel())) {
            AlipayTradePagePayRequest req = new AlipayTradePagePayRequest();
            if (!notifyUrl.isEmpty()) req.setNotifyUrl(notifyUrl);
            String effReturn = (cmd.returnUrl() != null && !cmd.returnUrl().isBlank()) ? cmd.returnUrl().trim() : returnUrl;
            if (!effReturn.isEmpty()) req.setReturnUrl(effReturn);

            AlipayTradePagePayModel model = new AlipayTradePagePayModel();
            model.setOutTradeNo(cmd.outTradeNo());
            model.setTotalAmount(amountStr);
            model.setSubject(cmd.subject());
            model.setProductCode("FAST_INSTANT_TRADE_PAY");
            if (timeExpire != null) model.setTimeExpire(timeExpire);
            req.setBizModel(model);

            AlipayTradePagePayResponse resp = executeResilient(() -> {
                try {
                    return client.pageExecute(req);
                } catch (AlipayApiException e) {
                    throw new IllegalStateException("Alipay pageExecute failed: " + e.getErrMsg(), e);
                }
            });
            if (resp == null || !resp.isSuccess()) {
                throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE,
                        "支付宝电脑网站下单失败：" + (resp != null ? resp.getSubMsg() : "无响应"));
            }
            return new CreatePaymentResult(null, null, null, resp.getBody(), null, null, "alipay_page_form_created");
        }

        // Default: alipay_precreate (QR code)
        AlipayTradePrecreateRequest req = new AlipayTradePrecreateRequest();
        if (!notifyUrl.isEmpty()) req.setNotifyUrl(notifyUrl);

        AlipayTradePrecreateModel model = new AlipayTradePrecreateModel();
        model.setOutTradeNo(cmd.outTradeNo());
        model.setTotalAmount(amountStr);
        model.setSubject(cmd.subject());
        if (timeExpire != null) model.setTimeExpire(timeExpire);
        req.setBizModel(model);

        AlipayTradePrecreateResponse resp = executeResilient(() -> {
            try {
                return client.execute(req);
            } catch (AlipayApiException e) {
                throw new IllegalStateException("Alipay precreate failed: " + e.getErrMsg(), e);
            }
        });
        if (resp == null || !resp.isSuccess()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE,
                    "支付宝扫码下单失败：" + (resp != null ? resp.getSubMsg() : "无响应"));
        }
        return new CreatePaymentResult(null, null, resp.getQrCode(), null, null, null, resp.getBody());
    }

    @Override
    public QueryPaymentResult queryPayment(String outTradeNo, String channel) {
        AlipayClient client = getOrCreateClient();
        AlipayTradeQueryRequest req = new AlipayTradeQueryRequest();
        AlipayTradeQueryModel model = new AlipayTradeQueryModel();
        model.setOutTradeNo(outTradeNo);
        req.setBizModel(model);

        AlipayTradeQueryResponse resp = executeResilient(() -> {
            try {
                return client.execute(req);
            } catch (AlipayApiException e) {
                throw new IllegalStateException("Alipay query failed: " + e.getErrMsg(), e);
            }
        });
        if (resp == null) {
            return new QueryPaymentResult("PENDING", null, null, null, null, "{}");
        }
        if (!resp.isSuccess()) {
            if ("ACQ.TRADE_NOT_EXIST".equalsIgnoreCase(resp.getSubCode())) {
                return new QueryPaymentResult("PENDING", null, null, null, null, resp.getBody());
            }
            return new QueryPaymentResult("FAILED", resp.getTradeNo(), null, null, null, resp.getBody());
        }

        String tradeStatus = trimToEmpty(resp.getTradeStatus()).toUpperCase(Locale.ROOT);
        String normalized = switch (tradeStatus) {
            case "TRADE_SUCCESS", "TRADE_FINISHED" -> "PAID";
            case "TRADE_CLOSED" -> "CLOSED";
            case "WAIT_BUYER_PAY" -> "PENDING";
            default -> "PENDING";
        };
        Long paidFen = null;
        if (resp.getTotalAmount() != null && !resp.getTotalAmount().isBlank()) {
            paidFen = V21PricingCalculator.yuanToFen(new BigDecimal(resp.getTotalAmount().trim()));
        }
        String paidAtIso = resp.getSendPayDate() != null ? resp.getSendPayDate().toInstant().toString() : null;
        return new QueryPaymentResult(normalized, resp.getTradeNo(), paidFen, resp.getBuyerLogonId(), paidAtIso, resp.getBody());
    }

    @Override
    public void closePayment(String outTradeNo, String channel) {
        if (!isConfigured()) return;
        AlipayClient client = getOrCreateClient();
        AlipayTradeCloseRequest req = new AlipayTradeCloseRequest();
        AlipayTradeCloseModel model = new AlipayTradeCloseModel();
        model.setOutTradeNo(outTradeNo);
        req.setBizModel(model);

        executeResilient(() -> {
            try {
                AlipayTradeCloseResponse resp = client.execute(req);
                if (resp != null && !resp.isSuccess() && !"ACQ.TRADE_NOT_EXIST".equalsIgnoreCase(resp.getSubCode())) {
                    log.warn("Alipay closePayment non-success for {}: {} {}", outTradeNo, resp.getSubCode(), resp.getSubMsg());
                }
                return resp;
            } catch (AlipayApiException e) {
                throw new IllegalStateException("Alipay close failed: " + e.getErrMsg(), e);
            }
        });
    }

    @Override
    public RefundPaymentResult refundPayment(RefundPaymentCmd cmd, String channel) {
        AlipayClient client = getOrCreateClient();
        AlipayTradeRefundRequest req = new AlipayTradeRefundRequest();
        AlipayTradeRefundModel model = new AlipayTradeRefundModel();
        model.setOutTradeNo(cmd.outTradeNo());
        if (cmd.providerTradeNo() != null && !cmd.providerTradeNo().isBlank()) {
            model.setTradeNo(cmd.providerTradeNo());
        }
        model.setOutRequestNo(cmd.outRefundNo());
        model.setRefundAmount(V21PricingCalculator.fenToYuan(cmd.refundAmountFen()).toPlainString());
        model.setRefundReason(cmd.reason());
        req.setBizModel(model);

        AlipayTradeRefundResponse resp = executeResilient(() -> {
            try {
                return client.execute(req);
            } catch (AlipayApiException e) {
                throw new IllegalStateException("Alipay refund failed: " + e.getErrMsg(), e);
            }
        });
        if (resp == null || !resp.isSuccess()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE,
                    "支付宝原路退款失败：" + (resp != null ? resp.getSubMsg() : "无响应"));
        }
        String status = "Y".equalsIgnoreCase(resp.getFundChange()) ? "SUCCEEDED" : "PROCESSING";
        String refundedAt = resp.getGmtRefundPay() != null
                ? resp.getGmtRefundPay().toInstant().toString()
                : Instant.now().toString();
        return new RefundPaymentResult(status, resp.getTradeNo() + "#" + cmd.outRefundNo(), refundedAt, resp.getBody());
    }

    /**
     * Cryptographically verifies an Alipay asynchronous webhook notification using official
     * AlipaySignature.rsaCheckV1 and strict app_id / seller_id matching.
     */
    public VerifiedWebhookEvent verifyAndParseNotify(Map<String, String> params) {
        if (!isConfigured()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "支付宝通道未配置，拒绝处理异步回调");
        }
        return verifyAndParseNotifyWithKey(params, alipayPublicKey, signType, appId, sellerId);
    }

    /**
     * Package/test-accessible pure verification method powered directly by official AlipaySignature.rsaCheckV1.
     */
    public static VerifiedWebhookEvent verifyAndParseNotifyWithKey(
            Map<String, String> params,
            String expectedAlipayPublicKey,
            String expectedSignType,
            String expectedAppId,
            String expectedSellerId
    ) {
        if (params == null || params.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "支付宝回调参数为空");
        }
        boolean sigOk;
        try {
            sigOk = AlipaySignature.rsaCheckV1(
                    new HashMap<>(params),
                    normalizeKeyBody(expectedAlipayPublicKey),
                    "UTF-8",
                    expectedSignType != null && !expectedSignType.isBlank() ? expectedSignType : "RSA2"
            );
        } catch (AlipayApiException e) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "支付宝回调 RSA2 验签异常：" + e.getErrMsg());
        }
        if (!sigOk) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "支付宝回调数字签名校验未通过");
        }

        String incomingAppId = trimToEmpty(params.get("app_id"));
        if (expectedAppId != null && !expectedAppId.isBlank() && !expectedAppId.equals(incomingAppId)) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "支付宝回调 app_id 不匹配");
        }
        String incomingSellerId = trimToEmpty(params.get("seller_id"));
        if (expectedSellerId != null && !expectedSellerId.isBlank() && !expectedSellerId.equals(incomingSellerId)) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "支付宝回调 seller_id 不匹配");
        }

        String outTradeNo = trimToEmpty(params.get("out_trade_no"));
        String tradeNo = trimToEmpty(params.get("trade_no"));
        String tradeStatus = trimToEmpty(params.get("trade_status")).toUpperCase(Locale.ROOT);
        String totalAmountStr = trimToEmpty(params.get("total_amount"));
        if (outTradeNo.isEmpty() || totalAmountStr.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "支付宝回调缺少 out_trade_no 或 total_amount");
        }
        long amountFen = V21PricingCalculator.yuanToFen(new BigDecimal(totalAmountStr));
        String normalizedStatus = switch (tradeStatus) {
            case "TRADE_SUCCESS", "TRADE_FINISHED" -> "SUCCEEDED";
            case "TRADE_CLOSED" -> "CLOSED";
            default -> "FAILED";
        };
        String buyerAccount = !trimToEmpty(params.get("buyer_logon_id")).isEmpty()
                ? params.get("buyer_logon_id").trim()
                : trimToEmpty(params.get("buyer_id"));
        String paidAt = !trimToEmpty(params.get("gmt_payment")).isEmpty()
                ? params.get("gmt_payment").trim()
                : Instant.now().toString();

        return new VerifiedWebhookEvent(
                "PAYMENT",
                outTradeNo,
                null,
                tradeNo,
                null,
                amountFen,
                normalizedStatus,
                buyerAccount,
                paidAt,
                params.toString()
        );
    }

    @Override
    public Optional<ChannelBillSummary> fetchDailyBill(LocalDate billDate, String channel) {
        if (!isConfigured()) {
            return Optional.empty();
        }
        try {
            AlipayClient client = getOrCreateClient();
            AlipayDataDataserviceBillDownloadurlQueryRequest req = new AlipayDataDataserviceBillDownloadurlQueryRequest();
            AlipayDataDataserviceBillDownloadurlQueryModel model = new AlipayDataDataserviceBillDownloadurlQueryModel();
            model.setBillType("trade");
            model.setBillDate(billDate.toString());
            req.setBizModel(model);
            AlipayDataDataserviceBillDownloadurlQueryResponse resp = executeResilient(() -> {
                try {
                    return client.execute(req);
                } catch (AlipayApiException e) {
                    throw new IllegalStateException(e);
                }
            });
            if (resp != null && resp.isSuccess() && resp.getBillDownloadUrl() != null) {
                return Optional.of(new ChannelBillSummary(
                        false, 0, 0L, 0, 0L, Map.of(),
                        "支付宝官方日账单已生成（可从官方对账地址拉取核对）"
                ));
            }
        } catch (Exception e) {
            log.warn("Alipay daily bill query skipped for {}: {}", billDate, e.getMessage());
        }
        return Optional.empty();
    }

    private <T> T executeResilient(Supplier<T> call) {
        Supplier<T> decorated = CircuitBreaker.decorateSupplier(
                circuitBreaker, Bulkhead.decorateSupplier(bulkhead, call)
        );
        try {
            return decorated.get();
        } catch (BusinessException be) {
            throw be;
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "支付宝官方接口调用异常：" + e.getMessage());
        }
    }

    public static String normalizeKeyBody(String pemOrBase64) {
        if (pemOrBase64 == null) return "";
        return pemOrBase64
                .replace("\\n", "\n")
                .replaceAll("-----BEGIN [A-Z0-9 ]+-----", "")
                .replaceAll("-----END [A-Z0-9 ]+-----", "")
                .replaceAll("\\s+", "")
                .trim();
    }

    private static String trimToEmpty(String s) {
        return s == null ? "" : s.trim();
    }
}
