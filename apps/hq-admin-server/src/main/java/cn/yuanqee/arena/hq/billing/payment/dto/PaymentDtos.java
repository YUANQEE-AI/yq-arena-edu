package cn.yuanqee.arena.hq.billing.payment.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;

/**
 * Strongly-typed Bean Validation DTOs for mature payment gateway operations.
 */
public final class PaymentDtos {

    private PaymentDtos() {}

    public record CreateOrderPaymentRequest(
            @NotBlank(message = "请选择支付通道")
            @Pattern(regexp = "wechat_native|alipay_page|alipay_precreate|bank_transfer",
                    message = "支付通道仅支持 wechat_native / alipay_page / alipay_precreate / bank_transfer")
            String channel,
            @JsonProperty("use_prepayment") Boolean usePrepayment,
            @JsonProperty("return_url") @Size(max = 500) String returnUrl,
            @JsonProperty("expire_minutes") @Min(5) @Max(10080) Integer expireMinutes
    ) {}

    public record CreatePrepaymentTopUpPaymentRequest(
            @JsonProperty("amount_yuan")
            @NotNull(message = "请填写预付款充值金额（元）")
            @DecimalMin(value = "0.01", message = "充值金额必须大于 0")
            BigDecimal amountYuan,
            @NotBlank(message = "请选择支付通道")
            @Pattern(regexp = "wechat_native|alipay_page|alipay_precreate|bank_transfer",
                    message = "支付通道仅支持 wechat_native / alipay_page / alipay_precreate / bank_transfer")
            String channel,
            @JsonProperty("return_url") @Size(max = 500) String returnUrl,
            @JsonProperty("expire_minutes") @Min(5) @Max(10080) Integer expireMinutes,
            @Size(max = 300) String detail
    ) {}

    public record ConfirmBankTransferRequest(
            @JsonProperty("bank_voucher_ref")
            @NotBlank(message = "请填写银行电子回单号或对公流水号")
            @Size(max = 128)
            String bankVoucherRef,
            @JsonProperty("payer_account") @Size(max = 128) String payerAccount,
            @JsonProperty("invoice_title") @Size(max = 200) String invoiceTitle,
            @JsonProperty("invoice_no") @Size(max = 80) String invoiceNo,
            @Size(max = 500) String note
    ) {}

    public record RefundPaymentRequest(
            @NotBlank(message = "请填写原路退款原因")
            @Size(max = 500)
            String reason,
            @JsonProperty("amount_yuan")
            @DecimalMin(value = "0.01", message = "退款金额必须大于 0")
            BigDecimal amountYuan,
            @JsonProperty("revoke_license") Boolean revokeLicense,
            @JsonProperty("provider_refund_no") @Size(max = 128) String providerRefundNo
    ) {}

    public record RunReconciliationRequest(
            @JsonProperty("bill_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "对账日期格式须为 YYYY-MM-DD")
            String billDate,
            @Pattern(regexp = "^$|all|wechat_native|alipay_page|alipay_precreate|bank_transfer",
                    message = "对账通道参数无效")
            String channel
    ) {}
}
