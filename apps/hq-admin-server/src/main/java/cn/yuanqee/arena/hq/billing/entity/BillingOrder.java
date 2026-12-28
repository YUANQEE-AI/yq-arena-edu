package cn.yuanqee.arena.hq.billing.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_billing_orders")
@EntityListeners(TenantEntityListener.class)
public class BillingOrder implements TenantScopedEntity {

    @Id
    @Column(name = "order_id", length = 64)
    private String orderId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "contract_no", length = 80)
    private String contractNo;

    @Column(name = "business_type", nullable = false, length = 24)
    private String businessType = "new_sign"; // new_sign | renewal

    @Column(name = "deal_mode", nullable = false, length = 32)
    private String dealMode; // non_exclusive_ordinary | exclusive_direct | exclusive_distribution | yuanqee_direct

    @Column(name = "status", nullable = false, length = 24)
    private String status = "draft"; // draft | confirmed | paid | activated | refunded | voided

    @Column(name = "school_code", nullable = false, length = 64)
    private String schoolCode;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Column(name = "province", length = 64)
    private String province;

    @Column(name = "city", nullable = false, length = 64)
    private String city;

    @Column(name = "district", length = 64)
    private String district;

    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "registration_id", length = 64)
    private String registrationId;

    @Column(name = "reporting_partner_id", length = 64)
    private String reportingPartnerId;

    @Column(name = "signing_partner_id", length = 64)
    private String signingPartnerId;

    @Column(name = "city_agent_id", length = 64)
    private String cityAgentId;

    @Column(name = "upstream_supplier_type", nullable = false, length = 32)
    private String upstreamSupplierType = "yuanqee"; // yuanqee | city_exclusive_agent

    @Column(name = "upstream_supplier_partner_id", length = 64)
    private String upstreamSupplierPartnerId;

    @Column(name = "renewal_owner_partner_id", length = 64)
    private String renewalOwnerPartnerId;

    @Column(name = "list_price_fen", nullable = false)
    private long listPriceFen = 2_980_000L;

    @Column(name = "school_payment_fen", nullable = false)
    private long schoolPaymentFen = 2_980_000L;

    @Column(name = "partner_purchase_price_fen", nullable = false)
    private long partnerPurchasePriceFen = 0L;

    @Column(name = "yuanqee_settlement_fen", nullable = false)
    private long yuanqeeSettlementFen;

    @Column(name = "prepayment_deducted_fen", nullable = false)
    private long prepaymentDeductedFen = 0L;

    @Column(name = "additional_payable_fen", nullable = false)
    private long additionalPayableFen;

    @Column(name = "prepayment_balance_after_fen", nullable = false)
    private long prepaymentBalanceAfterFen = 0L;

    @Column(name = "city_agent_margin_fen", nullable = false)
    private long cityAgentMarginFen = 0L;

    @Column(name = "partner_margin_fen", nullable = false)
    private long partnerMarginFen = 0L;

    @Column(name = "prepayment_partner_id", length = 64)
    private String prepaymentPartnerId;

    @Column(name = "payment_status", nullable = false, length = 24)
    private String paymentStatus = "unpaid"; // unpaid | paid | refunded

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "payment_voucher_ref", columnDefinition = "TEXT")
    private String paymentVoucherRef;

    @Column(name = "paid_at", length = 40)
    private String paidAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "invoice_title", columnDefinition = "TEXT")
    private String invoiceTitle;

    @Column(name = "invoice_no", length = 80)
    private String invoiceNo;

    @Column(name = "student_seats", nullable = false)
    private int studentSeats = 45;

    @Column(name = "teacher_accounts", nullable = false)
    private int teacherAccounts = 5;

    @Column(name = "course_packs_json", nullable = false, columnDefinition = "TEXT")
    private String coursePacksJson = "[]";

    @Column(name = "license_id", length = 64)
    private String licenseId;

    @Column(name = "activated_at", length = 40)
    private String activatedAt;

    @Column(name = "service_start_date", length = 20)
    private String serviceStartDate;

    @Column(name = "service_end_date", length = 20)
    private String serviceEndDate;

    @Column(name = "first_lesson_accepted_at", length = 40)
    private String firstLessonAcceptedAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "acceptance_note", columnDefinition = "TEXT")
    private String acceptanceNote;

    @Column(name = "assessment_city", length = 64)
    private String assessmentCity;

    @Column(name = "assessment_year", length = 24)
    private String assessmentYear;

    @Column(name = "counts_toward_quota", nullable = false)
    private boolean countsTowardQuota = false;

    @Column(name = "quota_dedup_key", length = 160)
    private String quotaDedupKey;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "business_reviewed_by", columnDefinition = "TEXT")
    private String businessReviewedBy;

    @Column(name = "business_reviewed_at", length = 40)
    private String businessReviewedAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "finance_reviewed_by", columnDefinition = "TEXT")
    private String financeReviewedBy;

    @Column(name = "finance_reviewed_at", length = 40)
    private String financeReviewedAt;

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

    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getContractNo() { return contractNo; }
    public void setContractNo(String contractNo) { this.contractNo = contractNo; }
    public String getBusinessType() { return businessType; }
    public void setBusinessType(String businessType) { this.businessType = businessType; }
    public String getDealMode() { return dealMode; }
    public void setDealMode(String dealMode) { this.dealMode = dealMode; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getSchoolCode() { return schoolCode; }
    public void setSchoolCode(String schoolCode) { this.schoolCode = schoolCode; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getProvince() { return province; }
    public void setProvince(String province) { this.province = province; }
    public String getCity() { return city; }
    public void setCity(String city) { this.city = city; }
    public String getDistrict() { return district; }
    public void setDistrict(String district) { this.district = district; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getRegistrationId() { return registrationId; }
    public void setRegistrationId(String registrationId) { this.registrationId = registrationId; }
    public String getReportingPartnerId() { return reportingPartnerId; }
    public void setReportingPartnerId(String reportingPartnerId) { this.reportingPartnerId = reportingPartnerId; }
    public String getSigningPartnerId() { return signingPartnerId; }
    public void setSigningPartnerId(String signingPartnerId) { this.signingPartnerId = signingPartnerId; }
    public String getCityAgentId() { return cityAgentId; }
    public void setCityAgentId(String cityAgentId) { this.cityAgentId = cityAgentId; }
    public String getUpstreamSupplierType() { return upstreamSupplierType; }
    public void setUpstreamSupplierType(String upstreamSupplierType) { this.upstreamSupplierType = upstreamSupplierType; }
    public String getUpstreamSupplierPartnerId() { return upstreamSupplierPartnerId; }
    public void setUpstreamSupplierPartnerId(String upstreamSupplierPartnerId) { this.upstreamSupplierPartnerId = upstreamSupplierPartnerId; }
    public String getRenewalOwnerPartnerId() { return renewalOwnerPartnerId; }
    public void setRenewalOwnerPartnerId(String renewalOwnerPartnerId) { this.renewalOwnerPartnerId = renewalOwnerPartnerId; }
    public long getListPriceFen() { return listPriceFen; }
    public void setListPriceFen(long listPriceFen) { this.listPriceFen = listPriceFen; }
    public long getSchoolPaymentFen() { return schoolPaymentFen; }
    public void setSchoolPaymentFen(long schoolPaymentFen) { this.schoolPaymentFen = schoolPaymentFen; }
    public long getPartnerPurchasePriceFen() { return partnerPurchasePriceFen; }
    public void setPartnerPurchasePriceFen(long partnerPurchasePriceFen) { this.partnerPurchasePriceFen = partnerPurchasePriceFen; }
    public long getYuanqeeSettlementFen() { return yuanqeeSettlementFen; }
    public void setYuanqeeSettlementFen(long yuanqeeSettlementFen) { this.yuanqeeSettlementFen = yuanqeeSettlementFen; }
    public long getPrepaymentDeductedFen() { return prepaymentDeductedFen; }
    public void setPrepaymentDeductedFen(long prepaymentDeductedFen) { this.prepaymentDeductedFen = prepaymentDeductedFen; }
    public long getAdditionalPayableFen() { return additionalPayableFen; }
    public void setAdditionalPayableFen(long additionalPayableFen) { this.additionalPayableFen = additionalPayableFen; }
    public long getPrepaymentBalanceAfterFen() { return prepaymentBalanceAfterFen; }
    public void setPrepaymentBalanceAfterFen(long prepaymentBalanceAfterFen) { this.prepaymentBalanceAfterFen = prepaymentBalanceAfterFen; }
    public long getCityAgentMarginFen() { return cityAgentMarginFen; }
    public void setCityAgentMarginFen(long cityAgentMarginFen) { this.cityAgentMarginFen = cityAgentMarginFen; }
    public long getPartnerMarginFen() { return partnerMarginFen; }
    public void setPartnerMarginFen(long partnerMarginFen) { this.partnerMarginFen = partnerMarginFen; }
    public String getPrepaymentPartnerId() { return prepaymentPartnerId; }
    public void setPrepaymentPartnerId(String prepaymentPartnerId) { this.prepaymentPartnerId = prepaymentPartnerId; }
    public String getPaymentStatus() { return paymentStatus; }
    public void setPaymentStatus(String paymentStatus) { this.paymentStatus = paymentStatus; }
    public String getPaymentVoucherRef() { return paymentVoucherRef; }
    public void setPaymentVoucherRef(String paymentVoucherRef) { this.paymentVoucherRef = paymentVoucherRef; }
    public String getPaidAt() { return paidAt; }
    public void setPaidAt(String paidAt) { this.paidAt = paidAt; }
    public String getInvoiceTitle() { return invoiceTitle; }
    public void setInvoiceTitle(String invoiceTitle) { this.invoiceTitle = invoiceTitle; }
    public String getInvoiceNo() { return invoiceNo; }
    public void setInvoiceNo(String invoiceNo) { this.invoiceNo = invoiceNo; }
    public int getStudentSeats() { return studentSeats; }
    public void setStudentSeats(int studentSeats) { this.studentSeats = studentSeats; }
    public int getTeacherAccounts() { return teacherAccounts; }
    public void setTeacherAccounts(int teacherAccounts) { this.teacherAccounts = teacherAccounts; }
    public String getCoursePacksJson() { return coursePacksJson; }
    public void setCoursePacksJson(String coursePacksJson) { this.coursePacksJson = coursePacksJson; }
    public String getLicenseId() { return licenseId; }
    public void setLicenseId(String licenseId) { this.licenseId = licenseId; }
    public String getActivatedAt() { return activatedAt; }
    public void setActivatedAt(String activatedAt) { this.activatedAt = activatedAt; }
    public String getServiceStartDate() { return serviceStartDate; }
    public void setServiceStartDate(String serviceStartDate) { this.serviceStartDate = serviceStartDate; }
    public String getServiceEndDate() { return serviceEndDate; }
    public void setServiceEndDate(String serviceEndDate) { this.serviceEndDate = serviceEndDate; }
    public String getFirstLessonAcceptedAt() { return firstLessonAcceptedAt; }
    public void setFirstLessonAcceptedAt(String firstLessonAcceptedAt) { this.firstLessonAcceptedAt = firstLessonAcceptedAt; }
    public String getAcceptanceNote() { return acceptanceNote; }
    public void setAcceptanceNote(String acceptanceNote) { this.acceptanceNote = acceptanceNote; }
    public String getAssessmentCity() { return assessmentCity; }
    public void setAssessmentCity(String assessmentCity) { this.assessmentCity = assessmentCity; }
    public String getAssessmentYear() { return assessmentYear; }
    public void setAssessmentYear(String assessmentYear) { this.assessmentYear = assessmentYear; }
    public boolean isCountsTowardQuota() { return countsTowardQuota; }
    public void setCountsTowardQuota(boolean countsTowardQuota) { this.countsTowardQuota = countsTowardQuota; }
    public String getQuotaDedupKey() { return quotaDedupKey; }
    public void setQuotaDedupKey(String quotaDedupKey) { this.quotaDedupKey = quotaDedupKey; }
    public String getBusinessReviewedBy() { return businessReviewedBy; }
    public void setBusinessReviewedBy(String businessReviewedBy) { this.businessReviewedBy = businessReviewedBy; }
    public String getBusinessReviewedAt() { return businessReviewedAt; }
    public void setBusinessReviewedAt(String businessReviewedAt) { this.businessReviewedAt = businessReviewedAt; }
    public String getFinanceReviewedBy() { return financeReviewedBy; }
    public void setFinanceReviewedBy(String financeReviewedBy) { this.financeReviewedBy = financeReviewedBy; }
    public String getFinanceReviewedAt() { return financeReviewedAt; }
    public void setFinanceReviewedAt(String financeReviewedAt) { this.financeReviewedAt = financeReviewedAt; }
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
