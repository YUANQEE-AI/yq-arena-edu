package cn.yuanqee.arena.hq.billing.payment.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_payment_refunds")
@EntityListeners(TenantEntityListener.class)
public class PaymentRefund implements TenantScopedEntity {

    @Id
    @Column(name = "refund_id", length = 64)
    private String refundId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "out_refund_no", unique = true, nullable = false, length = 64)
    private String outRefundNo;

    @Column(name = "payment_id", nullable = false, length = 64)
    private String paymentId;

    @Column(name = "out_trade_no", nullable = false, length = 64)
    private String outTradeNo;

    @Column(name = "order_id", length = 64)
    private String orderId;

    @Column(name = "partner_id", length = 64)
    private String partnerId;

    @Column(name = "channel", nullable = false, length = 32)
    private String channel;

    @Column(name = "provider_refund_no", length = 128)
    private String providerRefundNo;

    @Column(name = "amount_fen", nullable = false)
    private long amountFen;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "processing"; // processing | succeeded | failed

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "reason", nullable = false, columnDefinition = "TEXT")
    private String reason;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "notify_raw_json", columnDefinition = "TEXT")
    private String notifyRawJson;

    @Column(name = "refunded_at", length = 40)
    private String refundedAt;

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

    public String getRefundId() { return refundId; }
    public void setRefundId(String refundId) { this.refundId = refundId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOutRefundNo() { return outRefundNo; }
    public void setOutRefundNo(String outRefundNo) { this.outRefundNo = outRefundNo; }
    public String getPaymentId() { return paymentId; }
    public void setPaymentId(String paymentId) { this.paymentId = paymentId; }
    public String getOutTradeNo() { return outTradeNo; }
    public void setOutTradeNo(String outTradeNo) { this.outTradeNo = outTradeNo; }
    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    public String getPartnerId() { return partnerId; }
    public void setPartnerId(String partnerId) { this.partnerId = partnerId; }
    public String getChannel() { return channel; }
    public void setChannel(String channel) { this.channel = channel; }
    public String getProviderRefundNo() { return providerRefundNo; }
    public void setProviderRefundNo(String providerRefundNo) { this.providerRefundNo = providerRefundNo; }
    public long getAmountFen() { return amountFen; }
    public void setAmountFen(long amountFen) { this.amountFen = amountFen; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }
    public String getNotifyRawJson() { return notifyRawJson; }
    public void setNotifyRawJson(String notifyRawJson) { this.notifyRawJson = notifyRawJson; }
    public String getRefundedAt() { return refundedAt; }
    public void setRefundedAt(String refundedAt) { this.refundedAt = refundedAt; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
