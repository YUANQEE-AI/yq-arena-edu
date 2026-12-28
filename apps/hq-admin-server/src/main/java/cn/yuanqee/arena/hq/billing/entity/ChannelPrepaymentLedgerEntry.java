package cn.yuanqee.arena.hq.billing.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_channel_prepayment_ledger")
@EntityListeners(TenantEntityListener.class)
public class ChannelPrepaymentLedgerEntry implements TenantScopedEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id")
    private Long id;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "partner_id", nullable = false, length = 64)
    private String partnerId;

    @Column(name = "entry_type", nullable = false, length = 32)
    private String entryType; // initial_prepayment | topup | order_deduct | order_refund | adjustment

    @Column(name = "delta_fen", nullable = false)
    private long deltaFen;

    @Column(name = "balance_before_fen", nullable = false)
    private long balanceBeforeFen;

    @Column(name = "balance_after_fen", nullable = false)
    private long balanceAfterFen;

    @Column(name = "order_id", length = 64)
    private String orderId;

    @Column(name = "school_code", length = 64)
    private String schoolCode;

    @Column(name = "reference_no", length = 128)
    private String referenceNo;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "detail", nullable = false, columnDefinition = "TEXT")
    private String detail;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "actor", nullable = false, columnDefinition = "TEXT")
    private String actor;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getPartnerId() { return partnerId; }
    public void setPartnerId(String partnerId) { this.partnerId = partnerId; }
    public String getEntryType() { return entryType; }
    public void setEntryType(String entryType) { this.entryType = entryType; }
    public long getDeltaFen() { return deltaFen; }
    public void setDeltaFen(long deltaFen) { this.deltaFen = deltaFen; }
    public long getBalanceBeforeFen() { return balanceBeforeFen; }
    public void setBalanceBeforeFen(long balanceBeforeFen) { this.balanceBeforeFen = balanceBeforeFen; }
    public long getBalanceAfterFen() { return balanceAfterFen; }
    public void setBalanceAfterFen(long balanceAfterFen) { this.balanceAfterFen = balanceAfterFen; }
    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    public String getSchoolCode() { return schoolCode; }
    public void setSchoolCode(String schoolCode) { this.schoolCode = schoolCode; }
    public String getReferenceNo() { return referenceNo; }
    public void setReferenceNo(String referenceNo) { this.referenceNo = referenceNo; }
    public String getDetail() { return detail; }
    public void setDetail(String detail) { this.detail = detail; }
    public String getActor() { return actor; }
    public void setActor(String actor) { this.actor = actor; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
}
