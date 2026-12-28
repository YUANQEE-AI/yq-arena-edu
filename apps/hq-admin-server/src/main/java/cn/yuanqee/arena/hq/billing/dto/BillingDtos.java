package cn.yuanqee.arena.hq.billing.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;
import java.util.List;

/**
 * Strongly-typed Jakarta Bean Validation request DTOs for the V2.1 Channel & Billing module.
 */
public final class BillingDtos {

    private BillingDtos() {}

    // ===== 1. Channel Partners & City Exclusive Agents =====

    public record CreatePartnerRequest(
            @JsonProperty("partner_name")
            @NotBlank(message = "请填写合作伙伴/代理商名称")
            @Size(max = 120)
            String partnerName,
            @JsonProperty("partner_code")
            @Size(max = 40)
            String partnerCode,
            @JsonProperty("partner_type")
            @NotBlank(message = "请选择合作角色类型")
            @Pattern(regexp = "ordinary_partner|city_exclusive_agent",
                    message = "合作类型仅支持 ordinary_partner（普通合作伙伴）或 city_exclusive_agent（城市独家代理）")
            String partnerType,
            @Size(max = 64) String province,
            @Size(max = 64) String city,
            @Size(max = 64) String district,
            @JsonProperty("authorization_scope")
            @Pattern(regexp = "^$|city_wide|custom_districts",
                    message = "授权范围仅支持 city_wide / custom_districts")
            String authorizationScope,
            @JsonProperty("scope_description") @Size(max = 500) String scopeDescription,
            @JsonProperty("exceptions_json") @Size(max = 4000) String exceptionsJson,
            @JsonProperty("contact_name") @Size(max = 64) String contactName,
            @JsonProperty("contact_phone") @Size(max = 64) String contactPhone,
            @JsonProperty("contact_email") @Size(max = 120) String contactEmail,
            @JsonProperty("initial_prepayment_yuan")
            @DecimalMin(value = "0.00", message = "预付款金额不能为负数")
            BigDecimal initialPrepaymentYuan,
            @JsonProperty("prepayment_reference_no") @Size(max = 128) String prepaymentReferenceNo,
            @JsonProperty("prepayment_expire_at")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "预付款有效期格式须为 YYYY-MM-DD")
            String prepaymentExpireAt,
            @JsonProperty("auth_start_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "授权开始日期格式须为 YYYY-MM-DD")
            String authStartDate,
            @JsonProperty("auth_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "授权结束日期格式须为 YYYY-MM-DD")
            String authEndDate,
            @JsonProperty("target_90d_schools") @Min(0) @Max(500) Integer target90dSchools,
            @JsonProperty("target_180d_schools") @Min(0) @Max(500) Integer target180dSchools,
            @JsonProperty("annual_target_schools") @Min(0) @Max(1000) Integer annualTargetSchools,
            @JsonProperty("renewal_counts_toward_quota") Boolean renewalCountsTowardQuota,
            @JsonProperty("downgrade_deduction_policy") @Size(max = 40) String downgradeDeductionPolicy,
            @Size(max = 1000) String notes
    ) {}

    public record UpdatePartnerRequest(
            @JsonProperty("partner_name") @Size(max = 120) String partnerName,
            @Pattern(regexp = "^$|active|suspended|expired", message = "无效状态，降级请调用专用 /downgrade 接口")
            String status,
            @Size(max = 64) String province,
            @Size(max = 64) String city,
            @Size(max = 64) String district,
            @JsonProperty("scope_description") @Size(max = 500) String scopeDescription,
            @JsonProperty("exceptions_json") @Size(max = 4000) String exceptionsJson,
            @JsonProperty("contact_name") @Size(max = 64) String contactName,
            @JsonProperty("contact_phone") @Size(max = 64) String contactPhone,
            @JsonProperty("contact_email") @Size(max = 120) String contactEmail,
            @JsonProperty("prepayment_expire_at")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "预付款有效期格式须为 YYYY-MM-DD")
            String prepaymentExpireAt,
            @JsonProperty("auth_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "授权结束日期格式须为 YYYY-MM-DD")
            String authEndDate,
            @JsonProperty("target_90d_schools") @Min(0) @Max(500) Integer target90dSchools,
            @JsonProperty("target_180d_schools") @Min(0) @Max(500) Integer target180dSchools,
            @JsonProperty("annual_target_schools") @Min(0) @Max(1000) Integer annualTargetSchools,
            @JsonProperty("renewal_counts_toward_quota") Boolean renewalCountsTowardQuota,
            @Size(max = 1000) String notes
    ) {}

    public record TopUpPrepaymentRequest(
            @JsonProperty("amount_yuan")
            @NotNull(message = "请填写预付款充值金额（元）")
            @DecimalMin(value = "0.01", message = "预付款充值金额必须大于 0")
            BigDecimal amountYuan,
            @JsonProperty("reference_no") @Size(max = 128) String referenceNo,
            @Size(max = 500) String detail
    ) {}

    public record DowngradePartnerRequest(
            @NotBlank(message = "请填写降级原因（例如：未达 90 天/180 天/年度任务）")
            @Size(max = 500)
            String reason
    ) {}

    // ===== 2. Deal Registration & 30d/90d Protection =====

    public record CreateRegistrationRequest(
            @JsonProperty("school_name")
            @NotBlank(message = "请填写报备学校名称")
            @Size(max = 120)
            String schoolName,
            @Size(max = 64) String province,
            @NotBlank(message = "请填写学校所在城市")
            @Size(max = 64)
            String city,
            @Size(max = 64) String district,
            @JsonProperty("reporting_partner_id")
            @NotBlank(message = "请选择报备合作伙伴")
            String reportingPartnerId,
            @JsonProperty("submitted_via_partner_id") String submittedViaPartnerId,
            @JsonProperty("school_code") @Size(max = 64) String schoolCode,
            @JsonProperty("progress_summary") @Size(max = 1000) String progressSummary,
            @JsonProperty("prior_rights_note") @Size(max = 500) String priorRightsNote,
            @JsonProperty("auto_approve") Boolean autoApprove
    ) {}

    public record ReviewRegistrationRequest(
            @JsonProperty("protection_days")
            @Min(value = 1, message = "保护期最少 1 天")
            @Max(value = 90, message = "保护期上限 90 天")
            Integer protectionDays,
            @JsonProperty("review_note") @Size(max = 500) String reviewNote
    ) {}

    public record ExtendRegistrationRequest(
            @JsonProperty("extend_days")
            @NotNull(message = "请填写延期天数")
            @Min(value = 1, message = "延期天数最少 1 天")
            @Max(value = 60, message = "单次延期不超过 60 天")
            Integer extendDays,
            @NotBlank(message = "保护期延期须提供明确推进记录（演示、试用、立项或审批等）")
            @Size(max = 1000)
            String evidence
    ) {}

    public record ReleaseRegistrationRequest(
            @Size(max = 500) String reason
    ) {}

    public record IssueDemoForRegistrationRequest(
            @JsonProperty("server_serial") @Size(max = 64) String serverSerial,
            @JsonProperty("venue_name") @Size(max = 120) String venueName,
            @JsonProperty("contact_name") @Size(max = 64) String contactName,
            @JsonProperty("contact_phone") @Size(max = 64) String contactPhone,
            @JsonProperty("demo_days") @Min(3) @Max(30) Integer demoDays,
            @JsonProperty("pack_ids") List<String> packIds
    ) {}

    // ===== 3. Single-School Billing, Settlement & Activation Orders =====

    public record QuoteOrderRequest(
            @NotBlank(message = "请填写学校所在城市")
            @Size(max = 64)
            String city,
            @JsonProperty("signing_partner_id") String signingPartnerId,
            @JsonProperty("city_agent_id") String cityAgentId,
            @JsonProperty("deal_mode") String dealMode,
            @JsonProperty("school_payment_yuan")
            @DecimalMin(value = "0.00", message = "学校实际成交价不能为负数")
            BigDecimal schoolPaymentYuan,
            @JsonProperty("use_prepayment") Boolean usePrepayment
    ) {}

    public record CreateOrderRequest(
            @JsonProperty("contract_no") @Size(max = 80) String contractNo,
            @JsonProperty("business_type")
            @Pattern(regexp = "^$|new_sign|renewal", message = "业务类型仅支持 new_sign（新签）或 renewal（续费）")
            String businessType,
            @JsonProperty("deal_mode")
            @Pattern(regexp = "^$|non_exclusive_ordinary|exclusive_direct|exclusive_distribution|yuanqee_direct",
                    message = "成交结算模式无效")
            String dealMode,
            @JsonProperty("registration_id") String registrationId,
            @JsonProperty("org_id") String orgId,
            @JsonProperty("school_code") @Size(max = 64) String schoolCode,
            @JsonProperty("school_name")
            @NotBlank(message = "请填写学校名称")
            @Size(max = 120)
            String schoolName,
            @Size(max = 64) String province,
            @NotBlank(message = "请填写学校所在城市")
            @Size(max = 64)
            String city,
            @Size(max = 64) String district,
            @JsonProperty("reporting_partner_id") String reportingPartnerId,
            @JsonProperty("signing_partner_id") String signingPartnerId,
            @JsonProperty("city_agent_id") String cityAgentId,
            @JsonProperty("renewal_owner_partner_id") String renewalOwnerPartnerId,
            @JsonProperty("school_payment_yuan")
            @DecimalMin(value = "0.00", message = "学校实际成交价不能为负数")
            BigDecimal schoolPaymentYuan,
            @JsonProperty("use_prepayment") Boolean usePrepayment,
            @JsonProperty("invoice_title") @Size(max = 200) String invoiceTitle,
            @JsonProperty("invoice_no") @Size(max = 80) String invoiceNo,
            @JsonProperty("student_seats") @Min(10) @Max(200) Integer studentSeats,
            @JsonProperty("teacher_accounts") @Min(1) @Max(50) Integer teacherAccounts,
            @JsonProperty("pack_ids") List<String> packIds,
            @JsonProperty("service_start_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务开始日期格式须为 YYYY-MM-DD")
            String serviceStartDate,
            @JsonProperty("service_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务结束日期格式须为 YYYY-MM-DD")
            String serviceEndDate,
            @JsonProperty("assessment_year") @Size(max = 24) String assessmentYear,
            @JsonProperty("bypass_override_reason") @Size(max = 500) String bypassOverrideReason,
            @Size(max = 1000) String notes
    ) {}

    public record ConfirmOrderPaymentRequest(
            @JsonProperty("payment_voucher_ref")
            @NotBlank(message = "请填写打款/结算凭证号")
            @Size(max = 200)
            String paymentVoucherRef,
            @JsonProperty("invoice_title") @Size(max = 200) String invoiceTitle,
            @JsonProperty("invoice_no") @Size(max = 80) String invoiceNo,
            @JsonProperty("use_prepayment") Boolean usePrepayment,
            @Size(max = 500) String note
    ) {}

    public record ReviewOrderRequest(
            @JsonProperty("review_stage")
            @NotBlank(message = "请指定复核环节（business 或 finance）")
            @Pattern(regexp = "business|finance", message = "复核环节仅支持 business（商务复核）或 finance（财务复核）")
            String reviewStage,
            @Size(max = 500) String note
    ) {}

    public record ActivateOrderRequest(
            @JsonProperty("org_id") String orgId,
            @JsonProperty("server_serial") @Size(max = 64) String serverSerial,
            @JsonProperty("venue_name") @Size(max = 120) String venueName,
            @JsonProperty("contact_name") @Size(max = 64) String contactName,
            @JsonProperty("contact_phone") @Size(max = 64) String contactPhone,
            @JsonProperty("service_start_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务开始日期格式须为 YYYY-MM-DD")
            String serviceStartDate,
            @JsonProperty("service_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务结束日期格式须为 YYYY-MM-DD")
            String serviceEndDate,
            @JsonProperty("auto_push") Boolean autoPush,
            @JsonProperty("locale")
            @Pattern(regexp = "^$|zh-CN|zh-TW|pt-PT|en-US", message = "语言代码仅支持 zh-CN / zh-TW / pt-PT / en-US")
            String locale
    ) {}

    public record RecordAcceptanceRequest(
            @JsonProperty("accepted_at") @Size(max = 40) String acceptedAt,
            @JsonProperty("acceptance_note")
            @NotBlank(message = "请填写首课交付验收说明")
            @Size(max = 500)
            String acceptanceNote
    ) {}

    public record VoidRefundOrderRequest(
            @NotBlank(message = "请填写作废或退款原因")
            @Size(max = 500)
            String reason,
            @JsonProperty("revoke_license") Boolean revokeLicense
    ) {}
}
