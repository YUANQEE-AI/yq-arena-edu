package cn.yuanqee.arena.hq.billing.payment.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_payment_transactions")
@EntityListeners(TenantEntityListener.class)
public class PaymentTransaction implements TenantScopedEntity {

    @Id
    @Column(name = "payment_id", length = 64)
    private String paymentId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "out_trade_no", unique = true, nullable = false, length = 64)
    private String outTradeNo;

    @Column(name = "business_purpose", nullable = false, length = 32)
    private String businessPurpose; // order_settlement | partner_prepayment_topup

    @Column(name = "order_id", length = 64)
    private String orderId;

    @Column(name = "partner_id", length = 64)
    private String partnerId;

    @Column(name = "school_code", length = 64)
    private String schoolCode;

    @Column(name = "channel", nullable = false, length = 32)
    private String channel; // wechat_native | alipay_page | alipay_precreate | bank_transfer

    @Column(name = "provider_trade_no", length = 128)
    private String providerTradeNo;

    @Column(name = "amount_fen", nullable = false)
    private long amountFen;

    @Column(name = "currency", nullable = false, length = 8)
    private String currency = "CNY";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "subject", nullable = false, columnDefinition = "TEXT")
    private String subject;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "pending"; // pending | succeeded | failed | closed | refunded

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "pay_url", columnDefinition = "TEXT")
    private String payUrl;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "code_url", columnDefinition = "TEXT")
    private String codeUrl;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "form_html", columnDefinition = "TEXT")
    private String formHtml;

    @Column(name = "bank_memo_code", length = 40)
    private String bankMemoCode;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "bank_voucher_ref", columnDefinition = "TEXT")
    private String bankVoucherRef;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "payer_account", columnDefinition = "TEXT")
    private String payerAccount;

    @Column(name = "expire_at", length = 40)
    private String expireAt;

    @Column(name = "paid_at", length = 40)
    private String paidAt;

    @Column(name = "closed_at", length = 40)
    private String closedAt;

    @Column(name = "notify_verified", nullable = false)
    private boolean notifyVerified = false;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "notify_raw_json", columnDefinition = "TEXT")
    private String notifyRawJson;

    @Column(name = "last_query_at", length = 40)
    private String lastQueryAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "failure_reason", columnDefinition = "TEXT")
    private String failureReason;

    @Column(name = "idempotency_key", length = 128)
    private String idempotencyKey;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "created_by", nullable = false, columnDefinition = "TEXT")
    private String createdBy;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    public String getPaymentId() { return paymentId; }
    public void setPaymentId(String paymentId) { this.paymentId = paymentId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOutTradeNo() { return outTradeNo; }
    public void setOutTradeNo(String outTradeNo) { this.outTradeNo = outTradeNo; }
    public String getBusinessPurpose() { return businessPurpose; }
    public void setBusinessPurpose(String businessPurpose) { this.businessPurpose = businessPurpose; }
    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    public String getPartnerId() { return partnerId; }
    public void setPartnerId(String partnerId) { this.partnerId = partnerId; }
    public String getSchoolCode() { return schoolCode; }
    public void setSchoolCode(String schoolCode) { this.schoolCode = schoolCode; }
    public String getChannel() { return channel; }
    public void setChannel(String channel) { this.channel = channel; }
    public String getProviderTradeNo() { return providerTradeNo; }
    public void setProviderTradeNo(String providerTradeNo) { this.providerTradeNo = providerTradeNo; }
    public long getAmountFen() { return amountFen; }
    public void setAmountFen(long amountFen) { this.amountFen = amountFen; }
    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }
    public String getSubject() { return subject; }
    public void setSubject(String subject) { this.subject = subject; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getPayUrl() { return payUrl; }
    public void setPayUrl(String payUrl) { this.payUrl = payUrl; }
    public String getCodeUrl() { return codeUrl; }
    public void setCodeUrl(String codeUrl) { this.codeUrl = codeUrl; }
    public String getFormHtml() { return formHtml; }
    public void setFormHtml(String formHtml) { this.formHtml = formHtml; }
    public String getBankMemoCode() { return bankMemoCode; }
    public void setBankMemoCode(String bankMemoCode) { this.bankMemoCode = bankMemoCode; }
    public String getBankVoucherRef() { return bankVoucherRef; }
    public void setBankVoucherRef(String bankVoucherRef) { this.bankVoucherRef = bankVoucherRef; }
    public String getPayerAccount() { return payerAccount; }
    public void setPayerAccount(String payerAccount) { this.payerAccount = payerAccount; }
    public String getExpireAt() { return expireAt; }
    public void setExpireAt(String expireAt) { this.expireAt = expireAt; }
    public String getPaidAt() { return paidAt; }
    public void setPaidAt(String paidAt) { this.paidAt = paidAt; }
    public String getClosedAt() { return closedAt; }
    public void setClosedAt(String closedAt) { this.closedAt = closedAt; }
    public boolean isNotifyVerified() { return notifyVerified; }
    public void setNotifyVerified(boolean notifyVerified) { this.notifyVerified = notifyVerified; }
    public String getNotifyRawJson() { return notifyRawJson; }
    public void setNotifyRawJson(String notifyRawJson) { this.notifyRawJson = notifyRawJson; }
    public String getLastQueryAt() { return lastQueryAt; }
    public void setLastQueryAt(String lastQueryAt) { this.lastQueryAt = lastQueryAt; }
    public String getFailureReason() { return failureReason; }
    public void setFailureReason(String failureReason) { this.failureReason = failureReason; }
    public String getIdempotencyKey() { return idempotencyKey; }
    public void setIdempotencyKey(String idempotencyKey) { this.idempotencyKey = idempotencyKey; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
