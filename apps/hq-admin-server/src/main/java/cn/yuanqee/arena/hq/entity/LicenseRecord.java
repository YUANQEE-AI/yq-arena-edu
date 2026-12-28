package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_licenses")
@EntityListeners(TenantEntityListener.class)
public class LicenseRecord implements TenantScopedEntity {

    @Id
    @Column(name = "license_id", length = 64)
    private String licenseId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "org_id", nullable = false, length = 64)
    private String orgId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "venue_name", nullable = false, columnDefinition = "TEXT")
    private String venueName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "server_serial", nullable = false, columnDefinition = "TEXT")
    private String serverSerial;

    @Column(name = "license_type", nullable = false, length = 24)
    private String licenseType;

    @Column(name = "sku", nullable = false, length = 32)
    private String sku;

    @Column(name = "tier", nullable = false, length = 32)
    private String tier = "maker_classroom";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "tier_label", nullable = false, columnDefinition = "TEXT")
    private String tierLabel = "科创教室 · 引导模式";

    @Column(name = "student_seats", nullable = false)
    private int studentSeats = 45;

    @Column(name = "teacher_accounts", nullable = false)
    private int teacherAccounts = 5;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "authorized_packs_json", nullable = false, columnDefinition = "TEXT")
    private String authorizedPacksJson = "[]";

    @Column(name = "service_start_date", nullable = false, length = 20)
    private String serviceStartDate;

    @Column(name = "service_end_date", nullable = false, length = 20)
    private String serviceEndDate;

    @Column(name = "expire_at", length = 20)
    private String expireAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "watermark_text", columnDefinition = "TEXT")
    private String watermarkText;

    @Column(name = "meter_enabled", nullable = false)
    private boolean meterEnabled = false;

    @Column(name = "country_code", nullable = false, length = 16)
    private String countryCode = "CN";

    @Column(name = "locale", nullable = false, length = 16)
    private String locale = "zh-CN";

    @Column(name = "status", nullable = false, length = 24)
    private String status = "active";

    @Column(name = "is_current", nullable = false)
    private boolean current = true;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "revoked_reason", columnDefinition = "TEXT")
    private String revokedReason;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "signed_json", nullable = false, columnDefinition = "TEXT")
    private String signedJson;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "issued_by", nullable = false, columnDefinition = "TEXT")
    private String issuedBy;

    @Column(name = "issued_at", nullable = false, length = 40)
    private String issuedAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    public String getLicenseId() { return licenseId; }
    public void setLicenseId(String licenseId) { this.licenseId = licenseId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getVenueName() { return venueName; }
    public void setVenueName(String venueName) { this.venueName = venueName; }
    public String getServerSerial() { return serverSerial; }
    public void setServerSerial(String serverSerial) { this.serverSerial = serverSerial; }
    public String getLicenseType() { return licenseType; }
    public void setLicenseType(String licenseType) { this.licenseType = licenseType; }
    public String getSku() { return sku; }
    public void setSku(String sku) { this.sku = sku; }
    public String getTier() { return tier; }
    public void setTier(String tier) { this.tier = tier; }
    public String getTierLabel() { return tierLabel; }
    public void setTierLabel(String tierLabel) { this.tierLabel = tierLabel; }
    public int getStudentSeats() { return studentSeats; }
    public void setStudentSeats(int studentSeats) { this.studentSeats = studentSeats; }
    public int getTeacherAccounts() { return teacherAccounts; }
    public void setTeacherAccounts(int teacherAccounts) { this.teacherAccounts = teacherAccounts; }
    public String getAuthorizedPacksJson() { return authorizedPacksJson; }
    public void setAuthorizedPacksJson(String authorizedPacksJson) { this.authorizedPacksJson = authorizedPacksJson; }
    public String getServiceStartDate() { return serviceStartDate; }
    public void setServiceStartDate(String serviceStartDate) { this.serviceStartDate = serviceStartDate; }
    public String getServiceEndDate() { return serviceEndDate; }
    public void setServiceEndDate(String serviceEndDate) { this.serviceEndDate = serviceEndDate; }
    public String getExpireAt() { return expireAt; }
    public void setExpireAt(String expireAt) { this.expireAt = expireAt; }
    public String getWatermarkText() { return watermarkText; }
    public void setWatermarkText(String watermarkText) { this.watermarkText = watermarkText; }
    public boolean isMeterEnabled() { return meterEnabled; }
    public void setMeterEnabled(boolean meterEnabled) { this.meterEnabled = meterEnabled; }
    public String getCountryCode() { return countryCode; }
    public void setCountryCode(String countryCode) { this.countryCode = countryCode; }
    public String getLocale() { return locale; }
    public void setLocale(String locale) { this.locale = locale; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public boolean isCurrent() { return current; }
    public void setCurrent(boolean current) { this.current = current; }
    public String getRevokedReason() { return revokedReason; }
    public void setRevokedReason(String revokedReason) { this.revokedReason = revokedReason; }
    public String getSignedJson() { return signedJson; }
    public void setSignedJson(String signedJson) { this.signedJson = signedJson; }
    public String getIssuedBy() { return issuedBy; }
    public void setIssuedBy(String issuedBy) { this.issuedBy = issuedBy; }
    public String getIssuedAt() { return issuedAt; }
    public void setIssuedAt(String issuedAt) { this.issuedAt = issuedAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
