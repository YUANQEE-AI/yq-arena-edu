package cn.yuanqee.arena.hq.billing.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_school_registrations")
@EntityListeners(TenantEntityListener.class)
public class SchoolRegistration implements TenantScopedEntity {

    @Id
    @Column(name = "registration_id", length = 64)
    private String registrationId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "school_code", nullable = false, length = 64)
    private String schoolCode;

    @Column(name = "school_identity_hash", nullable = false, length = 64)
    private String schoolIdentityHash;

    @Column(name = "active_protection_school_key", length = 64)
    private String activeProtectionSchoolKey;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Column(name = "province", length = 64)
    private String province;

    @Column(name = "city", nullable = false, length = 64)
    private String city;

    @Column(name = "district", length = 64)
    private String district;

    @Column(name = "reporting_partner_id", nullable = false, length = 64)
    private String reportingPartnerId;

    @Column(name = "city_agent_id", length = 64)
    private String cityAgentId;

    @Column(name = "upstream_supplier_type", nullable = false, length = 32)
    private String upstreamSupplierType = "yuanqee"; // yuanqee | city_exclusive_agent

    @Column(name = "upstream_supplier_partner_id", length = 64)
    private String upstreamSupplierPartnerId;

    @Column(name = "submitted_via_partner_id", length = 64)
    private String submittedViaPartnerId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "progress_summary", columnDefinition = "TEXT")
    private String progressSummary;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "extension_evidence", columnDefinition = "TEXT")
    private String extensionEvidence;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "prior_rights_note", columnDefinition = "TEXT")
    private String priorRightsNote;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "pending"; // pending | approved | extended | expired_released | converted | rejected | cancelled

    @Column(name = "reported_date", nullable = false, length = 20)
    private String reportedDate;

    @Column(name = "protection_start_date", length = 20)
    private String protectionStartDate;

    @Column(name = "protection_end_date", length = 20)
    private String protectionEndDate;

    @Column(name = "max_protection_end_date", length = 20)
    private String maxProtectionEndDate;

    @Column(name = "extension_count", nullable = false)
    private int extensionCount = 0;

    @Column(name = "demo_license_id", length = 64)
    private String demoLicenseId;

    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "renewal_owner_partner_id", length = 64)
    private String renewalOwnerPartnerId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "reviewed_by", columnDefinition = "TEXT")
    private String reviewedBy;

    @Column(name = "reviewed_at", length = 40)
    private String reviewedAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "review_note", columnDefinition = "TEXT")
    private String reviewNote;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    public String getRegistrationId() { return registrationId; }
    public void setRegistrationId(String registrationId) { this.registrationId = registrationId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getSchoolCode() { return schoolCode; }
    public void setSchoolCode(String schoolCode) { this.schoolCode = schoolCode; }
    public String getSchoolIdentityHash() { return schoolIdentityHash; }
    public void setSchoolIdentityHash(String schoolIdentityHash) { this.schoolIdentityHash = schoolIdentityHash; }
    public String getActiveProtectionSchoolKey() { return activeProtectionSchoolKey; }
    public void setActiveProtectionSchoolKey(String activeProtectionSchoolKey) { this.activeProtectionSchoolKey = activeProtectionSchoolKey; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getProvince() { return province; }
    public void setProvince(String province) { this.province = province; }
    public String getCity() { return city; }
    public void setCity(String city) { this.city = city; }
    public String getDistrict() { return district; }
    public void setDistrict(String district) { this.district = district; }
    public String getReportingPartnerId() { return reportingPartnerId; }
    public void setReportingPartnerId(String reportingPartnerId) { this.reportingPartnerId = reportingPartnerId; }
    public String getCityAgentId() { return cityAgentId; }
    public void setCityAgentId(String cityAgentId) { this.cityAgentId = cityAgentId; }
    public String getUpstreamSupplierType() { return upstreamSupplierType; }
    public void setUpstreamSupplierType(String upstreamSupplierType) { this.upstreamSupplierType = upstreamSupplierType; }
    public String getUpstreamSupplierPartnerId() { return upstreamSupplierPartnerId; }
    public void setUpstreamSupplierPartnerId(String upstreamSupplierPartnerId) { this.upstreamSupplierPartnerId = upstreamSupplierPartnerId; }
    public String getSubmittedViaPartnerId() { return submittedViaPartnerId; }
    public void setSubmittedViaPartnerId(String submittedViaPartnerId) { this.submittedViaPartnerId = submittedViaPartnerId; }
    public String getProgressSummary() { return progressSummary; }
    public void setProgressSummary(String progressSummary) { this.progressSummary = progressSummary; }
    public String getExtensionEvidence() { return extensionEvidence; }
    public void setExtensionEvidence(String extensionEvidence) { this.extensionEvidence = extensionEvidence; }
    public String getPriorRightsNote() { return priorRightsNote; }
    public void setPriorRightsNote(String priorRightsNote) { this.priorRightsNote = priorRightsNote; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getReportedDate() { return reportedDate; }
    public void setReportedDate(String reportedDate) { this.reportedDate = reportedDate; }
    public String getProtectionStartDate() { return protectionStartDate; }
    public void setProtectionStartDate(String protectionStartDate) { this.protectionStartDate = protectionStartDate; }
    public String getProtectionEndDate() { return protectionEndDate; }
    public void setProtectionEndDate(String protectionEndDate) { this.protectionEndDate = protectionEndDate; }
    public String getMaxProtectionEndDate() { return maxProtectionEndDate; }
    public void setMaxProtectionEndDate(String maxProtectionEndDate) { this.maxProtectionEndDate = maxProtectionEndDate; }
    public int getExtensionCount() { return extensionCount; }
    public void setExtensionCount(int extensionCount) { this.extensionCount = extensionCount; }
    public String getDemoLicenseId() { return demoLicenseId; }
    public void setDemoLicenseId(String demoLicenseId) { this.demoLicenseId = demoLicenseId; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getRenewalOwnerPartnerId() { return renewalOwnerPartnerId; }
    public void setRenewalOwnerPartnerId(String renewalOwnerPartnerId) { this.renewalOwnerPartnerId = renewalOwnerPartnerId; }
    public String getReviewedBy() { return reviewedBy; }
    public void setReviewedBy(String reviewedBy) { this.reviewedBy = reviewedBy; }
    public String getReviewedAt() { return reviewedAt; }
    public void setReviewedAt(String reviewedAt) { this.reviewedAt = reviewedAt; }
    public String getReviewNote() { return reviewNote; }
    public void setReviewNote(String reviewNote) { this.reviewNote = reviewNote; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
