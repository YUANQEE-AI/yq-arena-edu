package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_meter_ledger")
@EntityListeners(TenantEntityListener.class)
public class MeterLedgerEntry implements TenantScopedEntity {

    @Id
    @Column(name = "entry_id", length = 64)
    private String entryId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "org_id", nullable = false, length = 64)
    private String orgId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Column(name = "entry_type", nullable = false, length = 32)
    private String entryType;

    @Column(name = "delta_points", nullable = false)
    private int deltaPoints;

    @Column(name = "balance_after", nullable = false)
    private int balanceAfter;

    @Column(name = "billing_mode", length = 32)
    private String billingMode;

    @Column(name = "external_batch_id", length = 96)
    private String externalBatchId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "detail", columnDefinition = "TEXT")
    private String detail;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "actor", nullable = false, columnDefinition = "TEXT")
    private String actor;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    public String getEntryId() { return entryId; }
    public void setEntryId(String entryId) { this.entryId = entryId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getEntryType() { return entryType; }
    public void setEntryType(String entryType) { this.entryType = entryType; }
    public int getDeltaPoints() { return deltaPoints; }
    public void setDeltaPoints(int deltaPoints) { this.deltaPoints = deltaPoints; }
    public int getBalanceAfter() { return balanceAfter; }
    public void setBalanceAfter(int balanceAfter) { this.balanceAfter = balanceAfter; }
    public String getBillingMode() { return billingMode; }
    public void setBillingMode(String billingMode) { this.billingMode = billingMode; }
    public String getExternalBatchId() { return externalBatchId; }
    public void setExternalBatchId(String externalBatchId) { this.externalBatchId = externalBatchId; }
    public String getDetail() { return detail; }
    public void setDetail(String detail) { this.detail = detail; }
    public String getActor() { return actor; }
    public void setActor(String actor) { this.actor = actor; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
}
