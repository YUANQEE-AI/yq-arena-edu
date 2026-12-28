package cn.yuanqee.arena.hq.billing.finance.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;

/**
 * Strongly-typed Bean Validation DTOs for dynamic Web Payment Channel Configuration,
 * Finance Policy Settings, and B2B VAT Invoicing.
 */
public final class FinanceDtos {

    private FinanceDtos() {}

    // ===== 1. Web-Configurable Payment Channels & Finance Policy =====

    public record SaveWechatConfigRequest(
            Boolean enabled,
            @JsonProperty("mch_id") @Size(max = 64) String mchId,
            @JsonProperty("app_id") @Size(max = 64) String appId,
            @JsonProperty("mch_serial_no") @Size(max = 128) String mchSerialNo,
            @JsonProperty("private_key_pem") @Size(max = 16000) String privateKeyPem,
            @JsonProperty("private_key_path") @Size(max = 500) String privateKeyPath,
            @JsonProperty("api_v3_key") @Size(max = 128) String apiV3Key,
            @JsonProperty("auth_mode")
            @Pattern(regexp = "^$|public_key|auto_cert", message = "验签模式仅支持 public_key 或 auto_cert")
            String authMode,
            @JsonProperty("public_key_id") @Size(max = 128) String publicKeyId,
            @JsonProperty("public_key_pem") @Size(max = 16000) String publicKeyPem,
            @JsonProperty("public_key_path") @Size(max = 500) String publicKeyPath,
            @JsonProperty("notify_url") @Size(max = 500) String notifyUrl,
            @JsonProperty("refund_notify_url") @Size(max = 500) String refundNotifyUrl,
            @JsonProperty("clear_secrets") Boolean clearSecrets
    ) {}

    public record SaveAlipayConfigRequest(
            Boolean enabled,
            @JsonProperty("app_id") @Size(max = 64) String appId,
            @JsonProperty("seller_id") @Size(max = 64) String sellerId,
            @JsonProperty("gateway_url") @Size(max = 500) String gatewayUrl,
            @JsonProperty("private_key") @Size(max = 16000) String privateKey,
            @JsonProperty("alipay_public_key") @Size(max = 16000) String alipayPublicKey,
            @JsonProperty("sign_type")
            @Pattern(regexp = "^$|RSA2|RSA", message = "签名算法仅支持 RSA2 / RSA")
            String signType,
            @JsonProperty("notify_url") @Size(max = 500) String notifyUrl,
            @JsonProperty("return_url") @Size(max = 500) String returnUrl,
            @JsonProperty("clear_secrets") Boolean clearSecrets
    ) {}

    public record SaveBankTransferConfigRequest(
            Boolean enabled,
            @JsonProperty("account_name")
            @NotBlank(message = "请填写对公收款户名")
            @Size(max = 200)
            String accountName,
            @JsonProperty("bank_name")
            @NotBlank(message = "请填写开户银行名称")
            @Size(max = 200)
            String bankName,
            @JsonProperty("account_number")
            @NotBlank(message = "请填写对公银行账号")
            @Size(max = 80)
            String accountNumber,
            @JsonProperty("bank_branch_code") @Size(max = 64) String bankBranchCode,
            @JsonProperty("expire_hours") @Min(1) @Max(720) Integer expireHours
    ) {}

    public record SaveFinancePolicyRequest(
            @JsonProperty("seller_company_name") @Size(max = 200) String sellerCompanyName,
            @JsonProperty("seller_tax_no") @Size(max = 64) String sellerTaxNo,
            @JsonProperty("seller_address_phone") @Size(max = 300) String sellerAddressPhone,
            @JsonProperty("default_invoice_type")
            @Pattern(regexp = "^$|vat_normal|vat_special", message = "默认发票类型仅支持 vat_normal / vat_special")
            String defaultInvoiceType,
            @JsonProperty("default_tax_rate_bps") @Min(0) @Max(5000) Integer defaultTaxRateBps,
            @JsonProperty("default_payment_expire_minutes") @Min(5) @Max(10080) Integer defaultPaymentExpireMinutes,
            @JsonProperty("v21_annual_only_new_contracts") Boolean v21AnnualOnlyNewContracts,
            @JsonProperty("public_webhook_base_url") @Size(max = 300) String publicWebhookBaseUrl
    ) {}

    // ===== 2. B2B VAT Invoice Management =====

    public record CreateInvoiceRequest(
            @JsonProperty("order_id") String orderId,
            @JsonProperty("payment_id") String paymentId,
            @JsonProperty("partner_id") String partnerId,
            @JsonProperty("school_code") @Size(max = 64) String schoolCode,
            @JsonProperty("invoice_type")
            @Pattern(regexp = "^$|vat_normal|vat_special", message = "发票类型仅支持 vat_normal（普票）或 vat_special（专票）")
            String invoiceType,
            @JsonProperty("buyer_title")
            @NotBlank(message = "请填写购方开票抬头")
            @Size(max = 200)
            String buyerTitle,
            @JsonProperty("buyer_tax_no") @Size(max = 64) String buyerTaxNo,
            @JsonProperty("buyer_bank_info") @Size(max = 300) String buyerBankInfo,
            @JsonProperty("buyer_address_phone") @Size(max = 300) String buyerAddressPhone,
            @JsonProperty("buyer_email") @Size(max = 120) String buyerEmail,
            @JsonProperty("amount_yuan")
            @DecimalMin(value = "0.01", message = "开票金额必须大于 0")
            BigDecimal amountYuan,
            @JsonProperty("tax_rate_bps") @Min(0) @Max(5000) Integer taxRateBps,
            @Size(max = 500) String notes
    ) {}

    public record IssueInvoiceRequest(
            @JsonProperty("invoice_code") @Size(max = 64) String invoiceCode,
            @JsonProperty("invoice_no")
            @NotBlank(message = "请填写发票号码")
            @Size(max = 80)
            String invoiceNo,
            @JsonProperty("pdf_url") @Size(max = 500) String pdfUrl,
            @Size(max = 500) String notes
    ) {}

    public record RedReverseInvoiceRequest(
            @NotBlank(message = "请填写红冲或驳回原因")
            @Size(max = 500)
            String reason
    ) {}
}
