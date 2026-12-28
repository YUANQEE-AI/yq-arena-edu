package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_license_applications")
@EntityListeners(TenantEntityListener.class)
public class LicenseApplication implements TenantScopedEntity {

    @Id
    @Column(name = "application_id", length = 64)
    private String applicationId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "server_serial_hash", nullable = false, length = 64)
    private String serverSerialHash;

    @Column(name = "pending_serial_hash", length = 64)
    private String pendingSerialHash;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "server_serial", nullable = false, columnDefinition = "TEXT")
    private String serverSerial;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "venue_name", nullable = false, columnDefinition = "TEXT")
    private String venueName;

    @Column(name = "org_type", nullable = false, length = 32)
    private String orgType = "primary_school";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "region", nullable = false, columnDefinition = "TEXT")
    private String region;

    @Column(name = "country_code", nullable = false, length = 16)
    private String countryCode = "CN";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_name", columnDefinition = "TEXT")
    private String contactName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_phone", columnDefinition = "TEXT")
    private String contactPhone;

    @Column(name = "requested_license_type", nullable = false, length = 24)
    private String requestedLicenseType = "perpetual";

    @Column(name = "requested_seats", nullable = false)
    private int requestedSeats = 45;

    @Column(name = "requested_teachers", nullable = false)
    private int requestedTeachers = 5;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "requested_packs_json", nullable = false, columnDefinition = "TEXT")
    private String requestedPacksJson = "[\"base_v2\"]";

    @Column(name = "client_version", length = 32)
    private String clientVersion;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "note", columnDefinition = "TEXT")
    private String note;

    /**
     * pending | approved | rejected
     */
    @Column(name = "status", nullable = false, length = 24)
    private String status = "pending";

    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "issued_license_id", length = 64)
    private String issuedLicenseId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "review_note", columnDefinition = "TEXT")
    private String reviewNote;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "reviewed_by", columnDefinition = "TEXT")
    private String reviewedBy;

    @Column(name = "reviewed_at", length = 40)
    private String reviewedAt;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    @PrePersist
    @PreUpdate
    public void syncBlindIndexes() {
        if (this.serverSerial != null) {
            this.serverSerialHash = DbEncryptionEngine.current().blindIndex("server_serial", this.serverSerial);
        }
        this.pendingSerialHash = "pending".equalsIgnoreCase(this.status) ? this.serverSerialHash : null;
    }

    public String getApplicationId() { return applicationId; }
    public void setApplicationId(String applicationId) { this.applicationId = applicationId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getServerSerialHash() { return serverSerialHash; }
    public void setServerSerialHash(String serverSerialHash) { this.serverSerialHash = serverSerialHash; }
    public String getPendingSerialHash() { return pendingSerialHash; }
    public void setPendingSerialHash(String pendingSerialHash) { this.pendingSerialHash = pendingSerialHash; }
    public String getServerSerial() { return serverSerial; }
    public void setServerSerial(String serverSerial) { this.serverSerial = serverSerial; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getVenueName() { return venueName; }
    public void setVenueName(String venueName) { this.venueName = venueName; }
    public String getOrgType() { return orgType; }
    public void setOrgType(String orgType) { this.orgType = orgType; }
    public String getRegion() { return region; }
    public void setRegion(String region) { this.region = region; }
    public String getCountryCode() { return countryCode; }
    public void setCountryCode(String countryCode) { this.countryCode = countryCode; }
    public String getContactName() { return contactName; }
    public void setContactName(String contactName) { this.contactName = contactName; }
    public String getContactPhone() { return contactPhone; }
    public void setContactPhone(String contactPhone) { this.contactPhone = contactPhone; }
    public String getRequestedLicenseType() { return requestedLicenseType; }
    public void setRequestedLicenseType(String requestedLicenseType) { this.requestedLicenseType = requestedLicenseType; }
    public int getRequestedSeats() { return requestedSeats; }
    public void setRequestedSeats(int requestedSeats) { this.requestedSeats = requestedSeats; }
    public int getRequestedTeachers() { return requestedTeachers; }
    public void setRequestedTeachers(int requestedTeachers) { this.requestedTeachers = requestedTeachers; }
    public String getRequestedPacksJson() { return requestedPacksJson; }
    public void setRequestedPacksJson(String requestedPacksJson) { this.requestedPacksJson = requestedPacksJson; }
    public String getClientVersion() { return clientVersion; }
    public void setClientVersion(String clientVersion) { this.clientVersion = clientVersion; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getIssuedLicenseId() { return issuedLicenseId; }
    public void setIssuedLicenseId(String issuedLicenseId) { this.issuedLicenseId = issuedLicenseId; }
    public String getReviewNote() { return reviewNote; }
    public void setReviewNote(String reviewNote) { this.reviewNote = reviewNote; }
    public String getReviewedBy() { return reviewedBy; }
    public void setReviewedBy(String reviewedBy) { this.reviewedBy = reviewedBy; }
    public String getReviewedAt() { return reviewedAt; }
    public void setReviewedAt(String reviewedAt) { this.reviewedAt = reviewedAt; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
