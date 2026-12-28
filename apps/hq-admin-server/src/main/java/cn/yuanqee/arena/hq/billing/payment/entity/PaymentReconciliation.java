package cn.yuanqee.arena.hq.billing.payment.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_payment_reconciliations")
@EntityListeners(TenantEntityListener.class)
public class PaymentReconciliation implements TenantScopedEntity {

    @Id
    @Column(name = "reconcile_id", length = 64)
    private String reconcileId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "bill_date", nullable = false, length = 20)
    private String billDate;

    @Column(name = "channel", nullable = false, length = 32)
    private String channel;

    @Column(name = "local_paid_count", nullable = false)
    private int localPaidCount = 0;

    @Column(name = "local_paid_fen", nullable = false)
    private long localPaidFen = 0L;

    @Column(name = "local_refund_count", nullable = false)
    private int localRefundCount = 0;

    @Column(name = "local_refund_fen", nullable = false)
    private long localRefundFen = 0L;

    @Column(name = "channel_paid_count", nullable = false)
    private int channelPaidCount = 0;

    @Column(name = "channel_paid_fen", nullable = false)
    private long channelPaidFen = 0L;

    @Column(name = "channel_refund_count", nullable = false)
    private int channelRefundCount = 0;

    @Column(name = "channel_refund_fen", nullable = false)
    private long channelRefundFen = 0L;

    @Column(name = "discrepancy_count", nullable = false)
    private int discrepancyCount = 0;

    @Column(name = "status", nullable = false, length = 32)
    private String status = "matched"; // matched | mismatch | pending_channel_bill

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "discrepancies_json", columnDefinition = "TEXT")
    private String discrepanciesJson;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "generated_by", nullable = false, columnDefinition = "TEXT")
    private String generatedBy;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    public String getReconcileId() { return reconcileId; }
    public void setReconcileId(String reconcileId) { this.reconcileId = reconcileId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getBillDate() { return billDate; }
    public void setBillDate(String billDate) { this.billDate = billDate; }
    public String getChannel() { return channel; }
    public void setChannel(String channel) { this.channel = channel; }
    public int getLocalPaidCount() { return localPaidCount; }
    public void setLocalPaidCount(int localPaidCount) { this.localPaidCount = localPaidCount; }
    public long getLocalPaidFen() { return localPaidFen; }
    public void setLocalPaidFen(long localPaidFen) { this.localPaidFen = localPaidFen; }
    public int getLocalRefundCount() { return localRefundCount; }
    public void setLocalRefundCount(int localRefundCount) { this.localRefundCount = localRefundCount; }
    public long getLocalRefundFen() { return localRefundFen; }
    public void setLocalRefundFen(long localRefundFen) { this.localRefundFen = localRefundFen; }
    public int getChannelPaidCount() { return channelPaidCount; }
    public void setChannelPaidCount(int channelPaidCount) { this.channelPaidCount = channelPaidCount; }
    public long getChannelPaidFen() { return channelPaidFen; }
    public void setChannelPaidFen(long channelPaidFen) { this.channelPaidFen = channelPaidFen; }
    public int getChannelRefundCount() { return channelRefundCount; }
    public void setChannelRefundCount(int channelRefundCount) { this.channelRefundCount = channelRefundCount; }
    public long getChannelRefundFen() { return channelRefundFen; }
    public void setChannelRefundFen(long channelRefundFen) { this.channelRefundFen = channelRefundFen; }
    public int getDiscrepancyCount() { return discrepancyCount; }
    public void setDiscrepancyCount(int discrepancyCount) { this.discrepancyCount = discrepancyCount; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getDiscrepanciesJson() { return discrepanciesJson; }
    public void setDiscrepanciesJson(String discrepanciesJson) { this.discrepanciesJson = discrepanciesJson; }
    public String getGeneratedBy() { return generatedBy; }
    public void setGeneratedBy(String generatedBy) { this.generatedBy = generatedBy; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
}
