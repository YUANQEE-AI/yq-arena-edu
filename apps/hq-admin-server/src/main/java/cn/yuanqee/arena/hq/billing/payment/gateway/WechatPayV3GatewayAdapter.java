package cn.yuanqee.arena.hq.billing.payment.gateway;

import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import com.wechat.pay.java.core.Config;
import com.wechat.pay.java.core.RSAAutoCertificateConfig;
import com.wechat.pay.java.core.RSAPublicKeyConfig;
import com.wechat.pay.java.core.exception.ValidationException;
import com.wechat.pay.java.core.notification.NotificationConfig;
import com.wechat.pay.java.core.notification.NotificationParser;
import com.wechat.pay.java.core.notification.RequestParam;
import com.wechat.pay.java.service.billdownload.BillDownloadService;
import com.wechat.pay.java.service.billdownload.model.GetTradeBillRequest;
import com.wechat.pay.java.service.billdownload.model.QueryBillEntity;
import com.wechat.pay.java.service.payments.model.Transaction;
import com.wechat.pay.java.service.payments.nativepay.NativePayService;
import com.wechat.pay.java.service.payments.nativepay.model.Amount;
import com.wechat.pay.java.service.payments.nativepay.model.CloseOrderRequest;
import com.wechat.pay.java.service.payments.nativepay.model.PrepayRequest;
import com.wechat.pay.java.service.payments.nativepay.model.PrepayResponse;
import com.wechat.pay.java.service.payments.nativepay.model.QueryOrderByOutTradeNoRequest;
import com.wechat.pay.java.service.refund.RefundService;
import com.wechat.pay.java.service.refund.model.AmountReq;
import com.wechat.pay.java.service.refund.model.CreateRequest;
import com.wechat.pay.java.service.refund.model.Refund;
import com.wechat.pay.java.service.refund.model.RefundNotification;
import com.wechat.pay.java.service.refund.model.Status;
import io.github.resilience4j.bulkhead.Bulkhead;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.function.Supplier;

/**
 * Official WeChat Pay V3 Java SDK (com.github.wechatpay-apiv3:wechatpay-java) direct adapter.
 * Supports BOTH WeChat Pay Public Key mode (RSAPublicKeyConfig, recommended for new merchants)
 * and Auto-Rotating Platform Certificate mode (RSAAutoCertificateConfig), Native QR pay,
 * active query, close, original-route refund, AES-256-GCM + RSA webhook parsing, and trade bill API.
 */
@Component
public class WechatPayV3GatewayAdapter implements PaymentChannelGateway {

    private static final Logger log = LoggerFactory.getLogger(WechatPayV3GatewayAdapter.class);
    private static final DateTimeFormatter RFC3339_CN =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss+08:00").withZone(ZoneId.of("Asia/Shanghai"));

    private final boolean enabled;
    private final String mchId;
    private final String appId;
    private final String mchSerialNo;
    private final String privateKeyPem;
    private final String privateKeyPath;
    private final String apiV3Key;
    private final String publicKeyId;
    private final String publicKeyPem;
    private final String publicKeyPath;
    private final String notifyUrl;
    private final String refundNotifyUrl;
    private final CircuitBreaker circuitBreaker;
    private final Bulkhead bulkhead;

    private volatile SdkRuntime cachedRuntime;

    private record SdkRuntime(
            Config config,
            NotificationConfig notificationConfig,
            NativePayService nativePayService,
            RefundService refundService,
            BillDownloadService billDownloadService,
            NotificationParser notificationParser,
            String authMode
    ) {}

    public WechatPayV3GatewayAdapter(
            @Value("${yq.hq.payment.wechat.enabled:false}") boolean enabled,
            @Value("${yq.hq.payment.wechat.mch-id:}") String mchId,
            @Value("${yq.hq.payment.wechat.app-id:}") String appId,
            @Value("${yq.hq.payment.wechat.mch-serial-no:}") String mchSerialNo,
            @Value("${yq.hq.payment.wechat.private-key-pem:}") String privateKeyPem,
            @Value("${yq.hq.payment.wechat.private-key-path:}") String privateKeyPath,
            @Value("${yq.hq.payment.wechat.api-v3-key:}") String apiV3Key,
            @Value("${yq.hq.payment.wechat.public-key-id:}") String publicKeyId,
            @Value("${yq.hq.payment.wechat.public-key-pem:}") String publicKeyPem,
            @Value("${yq.hq.payment.wechat.public-key-path:}") String publicKeyPath,
            @Value("${yq.hq.payment.wechat.notify-url:}") String notifyUrl,
            @Value("${yq.hq.payment.wechat.refund-notify-url:}") String refundNotifyUrl,
            CircuitBreakerRegistry cbRegistry,
            BulkheadRegistry bhRegistry
    ) {
        this.enabled = enabled;
        this.mchId = trimToEmpty(mchId);
        this.appId = trimToEmpty(appId);
        this.mchSerialNo = trimToEmpty(mchSerialNo);
        this.privateKeyPem = unescapePem(privateKeyPem);
        this.privateKeyPath = trimToEmpty(privateKeyPath);
        this.apiV3Key = trimToEmpty(apiV3Key);
        this.publicKeyId = trimToEmpty(publicKeyId);
        this.publicKeyPem = unescapePem(publicKeyPem);
        this.publicKeyPath = trimToEmpty(publicKeyPath);
        this.notifyUrl = trimToEmpty(notifyUrl);
        this.refundNotifyUrl = trimToEmpty(refundNotifyUrl);
        this.circuitBreaker = cbRegistry.circuitBreaker("paymentGateway");
        this.bulkhead = bhRegistry.bulkhead("paymentGateway");
    }

    @Override
    public Set<String> supportedChannels() {
        return Set.of(CHANNEL_WECHAT_NATIVE);
    }

    @Override
    public String displayName() {
        return "微信支付 V3 官方直连（Native 扫码支付）";
    }

    @Override
    public boolean isEnabled() {
        return enabled;
    }

    @Override
    public boolean isConfigured() {
        boolean hasPrivateKey = !privateKeyPem.isEmpty() || !privateKeyPath.isEmpty();
        return enabled && !mchId.isEmpty() && !appId.isEmpty()
                && !mchSerialNo.isEmpty() && hasPrivateKey && !apiV3Key.isEmpty();
    }

    public boolean usesPublicKeyMode() {
        return !publicKeyId.isEmpty() && (!publicKeyPem.isEmpty() || !publicKeyPath.isEmpty());
    }

    @Override
    public Map<String, Object> describeStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("channel", CHANNEL_WECHAT_NATIVE);
        m.put("display_name", displayName());
        m.put("sdk", "com.github.wechatpay-apiv3:wechatpay-java:0.2.17");
        m.put("enabled", enabled);
        m.put("configured", isConfigured());
        m.put("auth_mode", usesPublicKeyMode() ? "RSAPublicKeyConfig" : "RSAAutoCertificateConfig");
        m.put("mch_id_configured", !mchId.isEmpty());
        m.put("notify_url_configured", !notifyUrl.isEmpty());
        return m;
    }

    private SdkRuntime getOrCreateRuntime() {
        if (!isConfigured()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE,
                    "微信支付 V3 官方通道未完成配置（请设置 YQ_WECHAT_PAY_ENABLED=true、YQ_WECHAT_MCH_ID、YQ_WECHAT_APP_ID、"
                            + "YQ_WECHAT_MCH_SERIAL_NO、YQ_WECHAT_PRIVATE_KEY_PEM/PATH、YQ_WECHAT_API_V3_KEY 及 YQ_WECHAT_NOTIFY_URL）");
        }
        SdkRuntime rt = cachedRuntime;
        if (rt == null) {
            synchronized (this) {
                rt = cachedRuntime;
                if (rt == null) {
                    Config config;
                    NotificationConfig notifConfig;
                    String authMode;
                    if (usesPublicKeyMode()) {
                        RSAPublicKeyConfig.Builder b = new RSAPublicKeyConfig.Builder()
                                .merchantId(mchId)
                                .merchantSerialNumber(mchSerialNo)
                                .apiV3Key(apiV3Key)
                                .publicKeyId(publicKeyId);
                        if (!privateKeyPem.isEmpty()) b.privateKey(privateKeyPem);
                        else b.privateKeyFromPath(privateKeyPath);
                        if (!publicKeyPem.isEmpty()) b.publicKey(publicKeyPem);
                        else b.publicKeyFromPath(publicKeyPath);
                        RSAPublicKeyConfig pkCfg = b.build();
                        config = pkCfg;
                        notifConfig = pkCfg;
                        authMode = "RSAPublicKeyConfig";
                    } else {
                        RSAAutoCertificateConfig.Builder b = new RSAAutoCertificateConfig.Builder()
                                .merchantId(mchId)
                                .merchantSerialNumber(mchSerialNo)
                                .apiV3Key(apiV3Key);
                        if (!privateKeyPem.isEmpty()) b.privateKey(privateKeyPem);
                        else b.privateKeyFromPath(privateKeyPath);
                        RSAAutoCertificateConfig autoCfg = b.build();
                        config = autoCfg;
                        notifConfig = autoCfg;
                        authMode = "RSAAutoCertificateConfig";
                    }
                    rt = new SdkRuntime(
                            config,
                            notifConfig,
                            new NativePayService.Builder().config(config).build(),
                            new RefundService.Builder().config(config).build(),
                            new BillDownloadService.Builder().config(config).build(),
                            new NotificationParser(notifConfig),
                            authMode
                    );
                    cachedRuntime = rt;
                    log.info("Initialized official WeChat Pay V3 SDK runtime (mode={})", authMode);
                }
            }
        }
        return rt;
    }

    @Override
    public CreatePaymentResult createPayment(CreatePaymentCmd cmd) {
        SdkRuntime rt = getOrCreateRuntime();
        if (notifyUrl.isEmpty()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "微信支付 V3 缺少 YQ_WECHAT_NOTIFY_URL 回调地址配置");
        }
        if (cmd.amountFen() > Integer.MAX_VALUE) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "单笔微信支付金额超出上限");
        }
        PrepayRequest req = new PrepayRequest();
        Amount amount = new Amount();
        amount.setTotal((int) cmd.amountFen());
        amount.setCurrency("CNY");
        req.setAmount(amount);
        req.setAppid(appId);
        req.setMchid(mchId);
        req.setDescription(truncate(cmd.subject(), 120));
        req.setNotifyUrl(notifyUrl);
        req.setOutTradeNo(cmd.outTradeNo());
        if (cmd.attach() != null && !cmd.attach().isBlank()) {
            req.setAttach(truncate(cmd.attach(), 120));
        }
        if (cmd.expireAt() != null) {
            req.setTimeExpire(RFC3339_CN.format(cmd.expireAt()));
        }

        PrepayResponse resp = executeResilient(() -> rt.nativePayService().prepay(req));
        if (resp == null || resp.getCodeUrl() == null || resp.getCodeUrl().isBlank()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "微信支付 V3 下单未返回 code_url");
        }
        return new CreatePaymentResult(null, null, resp.getCodeUrl(), null, null, null, resp.toString());
    }

    @Override
    public QueryPaymentResult queryPayment(String outTradeNo, String channel) {
        SdkRuntime rt = getOrCreateRuntime();
        QueryOrderByOutTradeNoRequest req = new QueryOrderByOutTradeNoRequest();
        req.setMchid(mchId);
        req.setOutTradeNo(outTradeNo);

        Transaction tx = executeResilient(() -> rt.nativePayService().queryOrderByOutTradeNo(req));
        if (tx == null) {
            return new QueryPaymentResult("PENDING", null, null, null, null, "{}");
        }
        String normalized = mapWechatTradeState(tx.getTradeState());
        Long paidFen = (tx.getAmount() != null && tx.getAmount().getTotal() != null)
                ? tx.getAmount().getTotal().longValue() : null;
        String payer = tx.getPayer() != null ? tx.getPayer().getOpenid() : null;
        return new QueryPaymentResult(normalized, tx.getTransactionId(), paidFen, payer, tx.getSuccessTime(), tx.toString());
    }

    @Override
    public void closePayment(String outTradeNo, String channel) {
        if (!isConfigured()) return;
        SdkRuntime rt = getOrCreateRuntime();
        CloseOrderRequest req = new CloseOrderRequest();
        req.setMchid(mchId);
        req.setOutTradeNo(outTradeNo);
        executeResilient(() -> {
            rt.nativePayService().closeOrder(req);
            return null;
        });
    }

    @Override
    public RefundPaymentResult refundPayment(RefundPaymentCmd cmd, String channel) {
        SdkRuntime rt = getOrCreateRuntime();
        CreateRequest req = new CreateRequest();
        AmountReq amt = new AmountReq();
        amt.setTotal(cmd.totalAmountFen());
        amt.setRefund(cmd.refundAmountFen());
        amt.setCurrency("CNY");
        req.setAmount(amt);
        req.setOutTradeNo(cmd.outTradeNo());
        if (cmd.providerTradeNo() != null && !cmd.providerTradeNo().isBlank()) {
            req.setTransactionId(cmd.providerTradeNo());
        }
        req.setOutRefundNo(cmd.outRefundNo());
        req.setReason(truncate(cmd.reason(), 80));
        if (!refundNotifyUrl.isEmpty()) {
            req.setNotifyUrl(refundNotifyUrl);
        }

        Refund refund = executeResilient(() -> rt.refundService().create(req));
        if (refund == null) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "微信支付 V3 原路退款无响应");
        }
        String status = mapWechatRefundStatus(refund.getStatus());
        return new RefundPaymentResult(status, refund.getRefundId(), refund.getSuccessTime(), refund.toString());
    }

    /**
     * Cryptographically verifies WeChat Pay V3 payment callback signature + decrypts AES-256-GCM resource
     * using official NotificationParser.
     */
    public VerifiedWebhookEvent verifyAndParsePaymentNotify(
            String serialNumber,
            String nonce,
            String timestamp,
            String signature,
            String signType,
            String rawBody
    ) {
        SdkRuntime rt = getOrCreateRuntime();
        return verifyAndParsePaymentNotifyWithParser(
                rt.notificationParser(), serialNumber, nonce, timestamp, signature, signType, rawBody
        );
    }

    /**
     * Pure static verification helper using official NotificationParser (directly testable with real RSA + AES-GCM keys).
     */
    public static VerifiedWebhookEvent verifyAndParsePaymentNotifyWithParser(
            NotificationParser parser,
            String serialNumber,
            String nonce,
            String timestamp,
            String signature,
            String signType,
            String rawBody
    ) {
        RequestParam param = buildRequestParam(serialNumber, nonce, timestamp, signature, signType, rawBody);
        Transaction tx;
        try {
            tx = parser.parse(param, Transaction.class);
        } catch (ValidationException e) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "微信支付 V3 回调验签失败：" + e.getMessage());
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "微信支付 V3 回调报文解密解析失败：" + e.getMessage());
        }
        long amountFen = (tx.getAmount() != null && tx.getAmount().getTotal() != null)
                ? tx.getAmount().getTotal().longValue() : 0L;
        String payer = tx.getPayer() != null ? tx.getPayer().getOpenid() : null;
        String state = mapWechatTradeState(tx.getTradeState());
        String eventStatus = "PAID".equals(state) ? "SUCCEEDED" : state;
        return new VerifiedWebhookEvent(
                "PAYMENT",
                tx.getOutTradeNo(),
                null,
                tx.getTransactionId(),
                null,
                amountFen,
                eventStatus,
                payer,
                tx.getSuccessTime() != null ? tx.getSuccessTime() : Instant.now().toString(),
                tx.toString()
        );
    }

    /**
     * Cryptographically verifies WeChat Pay V3 refund callback notification.
     */
    public VerifiedWebhookEvent verifyAndParseRefundNotify(
            String serialNumber,
            String nonce,
            String timestamp,
            String signature,
            String signType,
            String rawBody
    ) {
        SdkRuntime rt = getOrCreateRuntime();
        return verifyAndParseRefundNotifyWithParser(
                rt.notificationParser(), serialNumber, nonce, timestamp, signature, signType, rawBody
        );
    }

    public static VerifiedWebhookEvent verifyAndParseRefundNotifyWithParser(
            NotificationParser parser,
            String serialNumber,
            String nonce,
            String timestamp,
            String signature,
            String signType,
            String rawBody
    ) {
        RequestParam param = buildRequestParam(serialNumber, nonce, timestamp, signature, signType, rawBody);
        RefundNotification rn;
        try {
            rn = parser.parse(param, RefundNotification.class);
        } catch (ValidationException e) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "微信支付 V3 退款回调验签失败：" + e.getMessage());
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "微信支付 V3 退款回调解密解析失败：" + e.getMessage());
        }
        long refundFen = (rn.getAmount() != null && rn.getAmount().getRefund() != null)
                ? rn.getAmount().getRefund() : 0L;
        String status = rn.getRefundStatus() != null && "SUCCESS".equalsIgnoreCase(rn.getRefundStatus().name())
                ? "SUCCEEDED" : "FAILED";
        return new VerifiedWebhookEvent(
                "REFUND",
                rn.getOutTradeNo(),
                rn.getOutRefundNo(),
                rn.getTransactionId(),
                rn.getRefundId(),
                refundFen,
                status,
                null,
                rn.getSuccessTime() != null ? rn.getSuccessTime() : Instant.now().toString(),
                rn.toString()
        );
    }

    @Override
    public Optional<ChannelBillSummary> fetchDailyBill(LocalDate billDate, String channel) {
        if (!isConfigured()) {
            return Optional.empty();
        }
        try {
            SdkRuntime rt = getOrCreateRuntime();
            GetTradeBillRequest req = new GetTradeBillRequest();
            req.setBillDate(billDate.toString());
            QueryBillEntity bill = executeResilient(() -> rt.billDownloadService().getTradeBill(req));
            if (bill != null && bill.getDownloadUrl() != null) {
                return Optional.of(new ChannelBillSummary(
                        false, 0, 0L, 0, 0L, Map.of(),
                        "微信支付官方交易账单已就绪（SHA1=" + bill.getHashValue() + "）"
                ));
            }
        } catch (Exception e) {
            log.warn("WeChat Pay V3 daily bill query skipped for {}: {}", billDate, e.getMessage());
        }
        return Optional.empty();
    }

    private static RequestParam buildRequestParam(
            String serialNumber, String nonce, String timestamp, String signature, String signType, String rawBody
    ) {
        if (serialNumber == null || serialNumber.isBlank()
                || nonce == null || nonce.isBlank()
                || timestamp == null || timestamp.isBlank()
                || signature == null || signature.isBlank()
                || rawBody == null || rawBody.isBlank()) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "缺少微信支付 V3 验签请求头或报文体");
        }
        RequestParam.Builder b = new RequestParam.Builder()
                .serialNumber(serialNumber.trim())
                .nonce(nonce.trim())
                .timestamp(timestamp.trim())
                .signature(signature.trim())
                .body(rawBody);
        if (signType != null && !signType.isBlank()) {
            b.signType(signType.trim());
        }
        return b.build();
    }

    private static String mapWechatTradeState(Transaction.TradeStateEnum state) {
        if (state == null) return "PENDING";
        return switch (state) {
            case SUCCESS -> "PAID";
            case REFUND -> "REFUNDED";
            case CLOSED, REVOKED -> "CLOSED";
            case PAYERROR -> "FAILED";
            default -> "PENDING";
        };
    }

    private static String mapWechatRefundStatus(Status status) {
        if (status == null) return "PROCESSING";
        return switch (status) {
            case SUCCESS -> "SUCCEEDED";
            case PROCESSING -> "PROCESSING";
            default -> "FAILED";
        };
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
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "微信支付 V3 官方接口调用异常：" + e.getMessage());
        }
    }

    private static String unescapePem(String raw) {
        if (raw == null || raw.isBlank()) return "";
        return raw.replace("\\n", "\n").trim();
    }

    private static String trimToEmpty(String s) {
        return s == null ? "" : s.trim();
    }

    private static String truncate(String s, int maxLen) {
        if (s == null) return "";
        return s.length() <= maxLen ? s : s.substring(0, maxLen);
    }
}
