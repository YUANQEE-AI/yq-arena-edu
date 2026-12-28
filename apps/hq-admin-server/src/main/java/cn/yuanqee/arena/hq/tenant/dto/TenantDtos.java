package cn.yuanqee.arena.hq.tenant.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.*;

public final class TenantDtos {

    private TenantDtos() {}

    public record CreateTenantRequest(
            @JsonProperty("tenant_code")
            @NotBlank(message = "请填写租户编码")
            @Pattern(regexp = "^[A-Za-z0-9_-]{3,40}$", message = "租户编码仅支持 3-40 位字母、数字、下划线或连字符")
            String tenantCode,
            @JsonProperty("tenant_name")
            @NotBlank(message = "请填写租户名称")
            @Size(max = 120)
            String tenantName,
            @JsonProperty("tenant_type")
            @Pattern(regexp = "^$|city_agent|edu_bureau|oem_brand", message = "租户类型仅支持 city_agent / edu_bureau / oem_brand")
            String tenantType,
            @JsonProperty("linked_partner_id") @Size(max = 64) String linkedPartnerId,
            @JsonProperty("brand_name") @Size(max = 120) String brandName,
            @JsonProperty("brand_subtitle") @Size(max = 200) String brandSubtitle,
            @JsonProperty("brand_logo_url") @Size(max = 500) String brandLogoUrl,
            @JsonProperty("brand_primary_color") @Size(max = 24) String brandPrimaryColor,
            @Size(max = 64) String province,
            @Size(max = 64) String city,
            @JsonProperty("contact_name") @Size(max = 64) String contactName,
            @JsonProperty("contact_phone") @Size(max = 64) String contactPhone,
            @JsonProperty("contact_email") @Size(max = 120) String contactEmail,
            @JsonProperty("max_orgs") @Min(1) @Max(50000) Integer maxOrgs,
            @JsonProperty("max_student_seats") @Min(10) @Max(5000000) Integer maxStudentSeats,
            @JsonProperty("max_admin_users") @Min(1) @Max(1000) Integer maxAdminUsers,
            @JsonProperty("allow_custom_payment_channels") Boolean allowCustomPaymentChannels,
            @JsonProperty("fallback_to_platform_payment") Boolean fallbackToPlatformPayment,
            @Size(max = 1000) String notes,
            // Optional one-step initial tenant super admin creation
            @JsonProperty("initial_admin_username") @Size(max = 64) String initialAdminUsername,
            @JsonProperty("initial_admin_display_name") @Size(max = 80) String initialAdminDisplayName,
            @JsonProperty("initial_admin_password") @Size(max = 128) String initialAdminPassword
    ) {}

    public record UpdateTenantRequest(
            @JsonProperty("tenant_name") @Size(max = 120) String tenantName,
            @JsonProperty("tenant_type")
            @Pattern(regexp = "^$|platform|city_agent|edu_bureau|oem_brand", message = "无效租户类型")
            String tenantType,
            @JsonProperty("linked_partner_id") @Size(max = 64) String linkedPartnerId,
            @JsonProperty("brand_name") @Size(max = 120) String brandName,
            @JsonProperty("brand_subtitle") @Size(max = 200) String brandSubtitle,
            @JsonProperty("brand_logo_url") @Size(max = 500) String brandLogoUrl,
            @JsonProperty("brand_primary_color") @Size(max = 24) String brandPrimaryColor,
            @Size(max = 64) String province,
            @Size(max = 64) String city,
            @JsonProperty("contact_name") @Size(max = 64) String contactName,
            @JsonProperty("contact_phone") @Size(max = 64) String contactPhone,
            @JsonProperty("contact_email") @Size(max = 120) String contactEmail,
            @JsonProperty("max_orgs") @Min(1) @Max(50000) Integer maxOrgs,
            @JsonProperty("max_student_seats") @Min(10) @Max(5000000) Integer maxStudentSeats,
            @JsonProperty("max_admin_users") @Min(1) @Max(1000) Integer maxAdminUsers,
            @JsonProperty("allow_custom_payment_channels") Boolean allowCustomPaymentChannels,
            @JsonProperty("fallback_to_platform_payment") Boolean fallbackToPlatformPayment,
            @Size(max = 1000) String notes
    ) {}

    public record TenantStatusRequest(
            @NotBlank(message = "请指定租户状态")
            @Pattern(regexp = "active|suspended|archived", message = "租户状态仅支持 active / suspended / archived")
            String status,
            @Size(max = 300) String reason
    ) {}

    public record CreateTenantAdminRequest(
            @NotBlank(message = "请填写登录账号")
            @Size(min = 3, max = 64)
            String username,
            @JsonProperty("display_name")
            @NotBlank(message = "请填写姓名/显示名称")
            @Size(max = 80)
            String displayName,
            @NotBlank(message = "请选择角色")
            String role,
            @NotBlank(message = "请填写初始密码")
            @Size(min = 6, max = 128)
            String password
    ) {}

    public record UpdateTenantAdminRequest(
            @JsonProperty("display_name") @Size(max = 80) String displayName,
            String role,
            Boolean active,
            @JsonProperty("reset_password") @Size(max = 128) String resetPassword
    ) {}
}
