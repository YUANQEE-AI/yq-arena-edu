package cn.yuanqee.arena.hq.billing.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_channel_partners")
@EntityListeners(TenantEntityListener.class)
public class ChannelPartner implements TenantScopedEntity {

    @Id
    @Column(name = "partner_id", length = 64)
    private String partnerId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "partner_code", unique = true, nullable = false, length = 40)
    private String partnerCode;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "partner_name", nullable = false, columnDefinition = "TEXT")
    private String partnerName;

    @Column(name = "partner_type", nullable = false, length = 32)
    private String partnerType; // ordinary_partner | city_exclusive_agent

    @Column(name = "status", nullable = false, length = 24)
    private String status = "active"; // active | downgraded | suspended | expired

    @Column(name = "province", length = 64)
    private String province;

    @Column(name = "city", length = 64)
    private String city;

    @Column(name = "district", length = 64)
    private String district;

    @Column(name = "authorization_scope", nullable = false, length = 32)
    private String authorizationScope = "city_wide"; // city_wide | custom_districts

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "scope_description", columnDefinition = "TEXT")
    private String scopeDescription;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "exceptions_json", columnDefinition = "TEXT")
    private String exceptionsJson;

    @Column(name = "active_exclusive_city_key", length = 160)
    private String activeExclusiveCityKey;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_name", columnDefinition = "TEXT")
    private String contactName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_phone", columnDefinition = "TEXT")
    private String contactPhone;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_email", columnDefinition = "TEXT")
    private String contactEmail;

    @Column(name = "discount_bps", nullable = false)
    private int discountBps = 7500;

    @Column(name = "unit_purchase_price_fen", nullable = false)
    private long unitPurchasePriceFen = 2_235_000L;

    @Column(name = "initial_prepayment_fen", nullable = false)
    private long initialPrepaymentFen = 0L;

    @Column(name = "prepayment_balance_fen", nullable = false)
    private long prepaymentBalanceFen = 0L;

    @Column(name = "prepayment_deducted_total_fen", nullable = false)
    private long prepaymentDeductedTotalFen = 0L;

    @Column(name = "prepayment_expire_at", length = 20)
    private String prepaymentExpireAt;

    @Column(name = "auth_start_date", length = 20)
    private String authStartDate;

    @Column(name = "auth_end_date", length = 20)
    private String authEndDate;

    @Column(name = "target_90d_schools", nullable = false)
    private int target90dSchools = 1;

    @Column(name = "target_180d_schools", nullable = false)
    private int target180dSchools = 3;

    @Column(name = "annual_target_schools", nullable = false)
    private int annualTargetSchools = 8;

    @Column(name = "renewal_counts_toward_quota", nullable = false)
    private boolean renewalCountsTowardQuota = false;

    @Column(name = "downgrade_deduction_policy", nullable = false, length = 40)
    private String downgradeDeductionPolicy = "continue_until_exhausted";

    @Column(name = "downgraded_at", length = 40)
    private String downgradedAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "downgrade_reason", columnDefinition = "TEXT")
    private String downgradeReason;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "prior_rights_snapshot_json", columnDefinition = "TEXT")
    private String priorRightsSnapshotJson;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "notes", columnDefinition = "TEXT")
    private String notes;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    public String getPartnerId() { return partnerId; }
    public void setPartnerId(String partnerId) { this.partnerId = partnerId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getPartnerCode() { return partnerCode; }
    public void setPartnerCode(String partnerCode) { this.partnerCode = partnerCode; }
    public String getPartnerName() { return partnerName; }
    public void setPartnerName(String partnerName) { this.partnerName = partnerName; }
    public String getPartnerType() { return partnerType; }
    public void setPartnerType(String partnerType) { this.partnerType = partnerType; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getProvince() { return province; }
    public void setProvince(String province) { this.province = province; }
    public String getCity() { return city; }
    public void setCity(String city) { this.city = city; }
    public String getDistrict() { return district; }
    public void setDistrict(String district) { this.district = district; }
    public String getAuthorizationScope() { return authorizationScope; }
    public void setAuthorizationScope(String authorizationScope) { this.authorizationScope = authorizationScope; }
    public String getScopeDescription() { return scopeDescription; }
    public void setScopeDescription(String scopeDescription) { this.scopeDescription = scopeDescription; }
    public String getExceptionsJson() { return exceptionsJson; }
    public void setExceptionsJson(String exceptionsJson) { this.exceptionsJson = exceptionsJson; }
    public String getActiveExclusiveCityKey() { return activeExclusiveCityKey; }
    public void setActiveExclusiveCityKey(String activeExclusiveCityKey) { this.activeExclusiveCityKey = activeExclusiveCityKey; }
    public String getContactName() { return contactName; }
    public void setContactName(String contactName) { this.contactName = contactName; }
    public String getContactPhone() { return contactPhone; }
    public void setContactPhone(String contactPhone) { this.contactPhone = contactPhone; }
    public String getContactEmail() { return contactEmail; }
    public void setContactEmail(String contactEmail) { this.contactEmail = contactEmail; }
    public int getDiscountBps() { return discountBps; }
    public void setDiscountBps(int discountBps) { this.discountBps = discountBps; }
    public long getUnitPurchasePriceFen() { return unitPurchasePriceFen; }
    public void setUnitPurchasePriceFen(long unitPurchasePriceFen) { this.unitPurchasePriceFen = unitPurchasePriceFen; }
    public long getInitialPrepaymentFen() { return initialPrepaymentFen; }
    public void setInitialPrepaymentFen(long initialPrepaymentFen) { this.initialPrepaymentFen = initialPrepaymentFen; }
    public long getPrepaymentBalanceFen() { return prepaymentBalanceFen; }
    public void setPrepaymentBalanceFen(long prepaymentBalanceFen) { this.prepaymentBalanceFen = prepaymentBalanceFen; }
    public long getPrepaymentDeductedTotalFen() { return prepaymentDeductedTotalFen; }
    public void setPrepaymentDeductedTotalFen(long prepaymentDeductedTotalFen) { this.prepaymentDeductedTotalFen = prepaymentDeductedTotalFen; }
    public String getPrepaymentExpireAt() { return prepaymentExpireAt; }
    public void setPrepaymentExpireAt(String prepaymentExpireAt) { this.prepaymentExpireAt = prepaymentExpireAt; }
    public String getAuthStartDate() { return authStartDate; }
    public void setAuthStartDate(String authStartDate) { this.authStartDate = authStartDate; }
    public String getAuthEndDate() { return authEndDate; }
    public void setAuthEndDate(String authEndDate) { this.authEndDate = authEndDate; }
    public int getTarget90dSchools() { return target90dSchools; }
    public void setTarget90dSchools(int target90dSchools) { this.target90dSchools = target90dSchools; }
    public int getTarget180dSchools() { return target180dSchools; }
    public void setTarget180dSchools(int target180dSchools) { this.target180dSchools = target180dSchools; }
    public int getAnnualTargetSchools() { return annualTargetSchools; }
    public void setAnnualTargetSchools(int annualTargetSchools) { this.annualTargetSchools = annualTargetSchools; }
    public boolean isRenewalCountsTowardQuota() { return renewalCountsTowardQuota; }
    public void setRenewalCountsTowardQuota(boolean renewalCountsTowardQuota) { this.renewalCountsTowardQuota = renewalCountsTowardQuota; }
    public String getDowngradeDeductionPolicy() { return downgradeDeductionPolicy; }
    public void setDowngradeDeductionPolicy(String downgradeDeductionPolicy) { this.downgradeDeductionPolicy = downgradeDeductionPolicy; }
    public String getDowngradedAt() { return downgradedAt; }
    public void setDowngradedAt(String downgradedAt) { this.downgradedAt = downgradedAt; }
    public String getDowngradeReason() { return downgradeReason; }
    public void setDowngradeReason(String downgradeReason) { this.downgradeReason = downgradeReason; }
    public String getPriorRightsSnapshotJson() { return priorRightsSnapshotJson; }
    public void setPriorRightsSnapshotJson(String priorRightsSnapshotJson) { this.priorRightsSnapshotJson = priorRightsSnapshotJson; }
    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
