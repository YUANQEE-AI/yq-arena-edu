package cn.yuanqee.arena.hq.billing.payment.gateway;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Standardized Payment Channel SPI abstracting official direct payment SDKs
 * (WeChat Pay V3, Alipay Open Platform) and Corporate Bank Transfer rails.
 */
public interface PaymentChannelGateway {

    String CHANNEL_WECHAT_NATIVE = "wechat_native";
    String CHANNEL_ALIPAY_PAGE = "alipay_page";
    String CHANNEL_ALIPAY_PRECREATE = "alipay_precreate";
    String CHANNEL_BANK_TRANSFER = "bank_transfer";

    record CreatePaymentCmd(
            String outTradeNo,
            String channel,
            long amountFen,
            String subject,
            String description,
            String attach,
            Instant expireAt,
            String returnUrl
    ) {}

    record CreatePaymentResult(
            String providerTradeNo,
            String payUrl,
            String codeUrl,
            String formHtml,
            String bankMemoCode,
            Map<String, Object> bankInstructions,
            String rawSummary
    ) {}

    record QueryPaymentResult(
            String tradeState, // PAID | PENDING | CLOSED | FAILED | REFUNDED
            String providerTradeNo,
            Long paidAmountFen,
            String payerAccount,
            String paidAtIso,
            String rawJson
    ) {}

    record RefundPaymentCmd(
            String outTradeNo,
            String providerTradeNo,
            String outRefundNo,
            long totalAmountFen,
            long refundAmountFen,
            String reason
    ) {}

    record RefundPaymentResult(
            String status, // SUCCEEDED | PROCESSING | FAILED
            String providerRefundNo,
            String refundedAtIso,
            String rawJson
    ) {}

    record VerifiedWebhookEvent(
            String eventType, // PAYMENT | REFUND
            String outTradeNo,
            String outRefundNo,
            String providerTradeNo,
            String providerRefundNo,
            long amountFen,
            String status, // SUCCEEDED | CLOSED | FAILED | REFUNDED
            String payerAccount,
            String paidAtIso,
            String rawJson
    ) {}

    record ChannelBillSummary(
            boolean available,
            int paidCount,
            long paidFen,
            int refundCount,
            long refundFen,
            Map<String, Long> paidAmountByOutTradeNo,
            String note
    ) {}

    Set<String> supportedChannels();

    String displayName();

    boolean isEnabled();

    boolean isConfigured();

    Map<String, Object> describeStatus();

    CreatePaymentResult createPayment(CreatePaymentCmd cmd);

    QueryPaymentResult queryPayment(String outTradeNo, String channel);

    void closePayment(String outTradeNo, String channel);

    RefundPaymentResult refundPayment(RefundPaymentCmd cmd, String channel);

    Optional<ChannelBillSummary> fetchDailyBill(LocalDate billDate, String channel);
}
