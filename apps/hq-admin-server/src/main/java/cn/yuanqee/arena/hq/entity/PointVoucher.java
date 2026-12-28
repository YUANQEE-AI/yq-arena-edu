package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_vouchers")
@EntityListeners(TenantEntityListener.class)
public class PointVoucher implements TenantScopedEntity {

    @Id
    @Column(name = "voucher_id", length = 64)
    private String voucherId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "org_id", nullable = false, length = 64)
    private String orgId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "server_serial", nullable = false, columnDefinition = "TEXT")
    private String serverSerial;

    @Column(name = "points", nullable = false)
    private int points;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "tier_label", columnDefinition = "TEXT")
    private String tierLabel;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "note", columnDefinition = "TEXT")
    private String note;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "signed_json", nullable = false, columnDefinition = "TEXT")
    private String signedJson;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "issued_by", nullable = false, columnDefinition = "TEXT")
    private String issuedBy;

    @Column(name = "issued_at", nullable = false, length = 40)
    private String issuedAt;

    public String getVoucherId() { return voucherId; }
    public void setVoucherId(String voucherId) { this.voucherId = voucherId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getServerSerial() { return serverSerial; }
    public void setServerSerial(String serverSerial) { this.serverSerial = serverSerial; }
    public int getPoints() { return points; }
    public void setPoints(int points) { this.points = points; }
    public String getTierLabel() { return tierLabel; }
    public void setTierLabel(String tierLabel) { this.tierLabel = tierLabel; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public String getSignedJson() { return signedJson; }
    public void setSignedJson(String signedJson) { this.signedJson = signedJson; }
    public String getIssuedBy() { return issuedBy; }
    public void setIssuedBy(String issuedBy) { this.issuedBy = issuedBy; }
    public String getIssuedAt() { return issuedAt; }
    public void setIssuedAt(String issuedAt) { this.issuedAt = issuedAt; }
}
