package cn.yuanqee.arena.hq.tenant.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_tenants")
public class Tenant {

    public static final String TYPE_PLATFORM = "platform";
    public static final String TYPE_CITY_AGENT = "city_agent";
    public static final String TYPE_EDU_BUREAU = "edu_bureau";
    public static final String TYPE_OEM_BRAND = "oem_brand";

    @Id
    @Column(name = "tenant_id", length = 64)
    private String tenantId;

    @Column(name = "tenant_code", unique = true, nullable = false, length = 48)
    private String tenantCode;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "tenant_name", nullable = false, columnDefinition = "TEXT")
    private String tenantName;

    @Column(name = "tenant_type", nullable = false, length = 32)
    private String tenantType = TYPE_CITY_AGENT;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "active";

    @Column(name = "linked_partner_id", length = 64)
    private String linkedPartnerId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "brand_name", nullable = false, columnDefinition = "TEXT")
    private String brandName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "brand_subtitle", columnDefinition = "TEXT")
    private String brandSubtitle;

    @Column(name = "brand_logo_url", columnDefinition = "TEXT")
    private String brandLogoUrl;

    @Column(name = "brand_primary_color", nullable = false, length = 24)
    private String brandPrimaryColor = "#0E3386";

    @Column(name = "province", length = 64)
    private String province;

    @Column(name = "city", length = 64)
    private String city;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_name", columnDefinition = "TEXT")
    private String contactName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_phone", columnDefinition = "TEXT")
    private String contactPhone;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_email", columnDefinition = "TEXT")
    private String contactEmail;

    @Column(name = "max_orgs", nullable = false)
    private int maxOrgs = 50;

    @Column(name = "max_student_seats", nullable = false)
    private int maxStudentSeats = 2500;

    @Column(name = "max_admin_users", nullable = false)
    private int maxAdminUsers = 10;

    @Column(name = "allow_custom_payment_channels", nullable = false)
    private boolean allowCustomPaymentChannels = true;

    @Column(name = "fallback_to_platform_payment", nullable = false)
    private boolean fallbackToPlatformPayment = true;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "notes", columnDefinition = "TEXT")
    private String notes;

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

    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getTenantCode() { return tenantCode; }
    public void setTenantCode(String tenantCode) { this.tenantCode = tenantCode; }
    public String getTenantName() { return tenantName; }
    public void setTenantName(String tenantName) { this.tenantName = tenantName; }
    public String getTenantType() { return tenantType; }
    public void setTenantType(String tenantType) { this.tenantType = tenantType; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getLinkedPartnerId() { return linkedPartnerId; }
    public void setLinkedPartnerId(String linkedPartnerId) { this.linkedPartnerId = linkedPartnerId; }
    public String getBrandName() { return brandName; }
    public void setBrandName(String brandName) { this.brandName = brandName; }
    public String getBrandSubtitle() { return brandSubtitle; }
    public void setBrandSubtitle(String brandSubtitle) { this.brandSubtitle = brandSubtitle; }
    public String getBrandLogoUrl() { return brandLogoUrl; }
    public void setBrandLogoUrl(String brandLogoUrl) { this.brandLogoUrl = brandLogoUrl; }
    public String getBrandPrimaryColor() { return brandPrimaryColor; }
    public void setBrandPrimaryColor(String brandPrimaryColor) { this.brandPrimaryColor = brandPrimaryColor; }
    public String getProvince() { return province; }
    public void setProvince(String province) { this.province = province; }
    public String getCity() { return city; }
    public void setCity(String city) { this.city = city; }
    public String getContactName() { return contactName; }
    public void setContactName(String contactName) { this.contactName = contactName; }
    public String getContactPhone() { return contactPhone; }
    public void setContactPhone(String contactPhone) { this.contactPhone = contactPhone; }
    public String getContactEmail() { return contactEmail; }
    public void setContactEmail(String contactEmail) { this.contactEmail = contactEmail; }
    public int getMaxOrgs() { return maxOrgs; }
    public void setMaxOrgs(int maxOrgs) { this.maxOrgs = maxOrgs; }
    public int getMaxStudentSeats() { return maxStudentSeats; }
    public void setMaxStudentSeats(int maxStudentSeats) { this.maxStudentSeats = maxStudentSeats; }
    public int getMaxAdminUsers() { return maxAdminUsers; }
    public void setMaxAdminUsers(int maxAdminUsers) { this.maxAdminUsers = maxAdminUsers; }
    public boolean isAllowCustomPaymentChannels() { return allowCustomPaymentChannels; }
    public void setAllowCustomPaymentChannels(boolean allowCustomPaymentChannels) { this.allowCustomPaymentChannels = allowCustomPaymentChannels; }
    public boolean isFallbackToPlatformPayment() { return fallbackToPlatformPayment; }
    public void setFallbackToPlatformPayment(boolean fallbackToPlatformPayment) { this.fallbackToPlatformPayment = fallbackToPlatformPayment; }
    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
