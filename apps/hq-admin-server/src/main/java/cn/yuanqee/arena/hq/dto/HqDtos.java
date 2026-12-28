package cn.yuanqee.arena.hq.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.*;

import java.util.List;
import java.util.Map;

/**
 * Strongly-typed Jakarta Bean Validation request/response DTOs for enterprise REST APIs.
 */
public final class HqDtos {

    private HqDtos() {}

    public record LoginRequest(
            @NotBlank(message = "请输入管理员账号")
            @Size(min = 2, max = 64, message = "账号长度须为 2-64 位")
            String username,
            @NotBlank(message = "请输入登录密码")
            @Size(min = 4, max = 128, message = "密码长度须为 4-128 位")
            String password,
            @JsonProperty("totp_code")
            @Size(max = 16)
            String totpCode
    ) {}

    public record MfaEnableRequest(
            @NotBlank(message = "缺少密钥")
            String secret,
            @NotBlank(message = "请输入 6 位动态口令")
            @Pattern(regexp = "\\d{6}", message = "动态口令必须为 6 位数字")
            String code
    ) {}

    public record MfaDisableRequest(
            @NotBlank(message = "请输入当前登录密码")
            String password,
            @NotBlank(message = "请输入 6 位动态口令")
            @Pattern(regexp = "\\d{6}", message = "动态口令必须为 6 位数字")
            String code
    ) {}

    public record RefreshTokenRequest(
            @JsonProperty("refresh_token")
            @NotBlank(message = "缺少 refresh_token")
            String refreshToken
    ) {}

    public record LogoutRequest(
            @JsonProperty("refresh_token")
            String refreshToken
    ) {}

    public record ChangePasswordRequest(
            @JsonProperty("old_password")
            @NotBlank(message = "请输入当前密码")
            String oldPassword,
            @JsonProperty("new_password")
            @NotBlank(message = "请输入新密码")
            @Size(min = 6, max = 128, message = "新密码至少需要 6 位")
            String newPassword
    ) {}

    public record CreateAdminUserRequest(
            @NotBlank(message = "请输入登录账号")
            @Size(min = 3, max = 64, message = "账号长度须为 3-64 位")
            String username,
            @JsonProperty("display_name")
            @NotBlank(message = "请输入姓名")
            @Size(max = 64)
            String displayName,
            @NotBlank(message = "请选择角色")
            String role,
            @NotBlank(message = "请输入初始密码")
            @Size(min = 6, max = 128, message = "初始密码至少需要 6 位")
            String password
    ) {}

    public record UpdateAdminUserRequest(
            @JsonProperty("display_name") @Size(max = 64) String displayName,
            String role,
            Boolean active,
            @JsonProperty("reset_password")
            @Size(min = 6, max = 128, message = "重置密码长度须为 6-128 位")
            String resetPassword
    ) {}

    public record CreateOrgRequest(
            @JsonProperty("school_name")
            @NotBlank(message = "请填写单位/学校名称")
            @Size(max = 120)
            String schoolName,
            @NotBlank(message = "请填写所属地区")
            @Size(max = 120)
            String region,
            @JsonProperty("venue_name") String venueName,
            @JsonProperty("server_serial") String serverSerial,
            @JsonProperty("org_code") String orgCode,
            @JsonProperty("org_type") String orgType,
            @JsonProperty("country_code") String countryCode,
            @JsonProperty("contact_name") String contactName,
            @JsonProperty("contact_phone") String contactPhone,
            @JsonProperty("device_auth_mode") String deviceAuthMode,
            String notes
    ) {}

    public record UpdateOrgRequest(
            @JsonProperty("school_name") String schoolName,
            @JsonProperty("org_type") String orgType,
            String region,
            @JsonProperty("venue_name") String venueName,
            @JsonProperty("server_serial") String serverSerial,
            @JsonProperty("contact_name") String contactName,
            @JsonProperty("contact_phone") String contactPhone,
            @JsonProperty("device_auth_mode") String deviceAuthMode,
            String notes
    ) {}

    public record OrgStatusRequest(
            @NotBlank(message = "请指定状态")
            @Pattern(regexp = "active|suspended|archived", message = "无效状态，仅支持 active / suspended / archived")
            String status
    ) {}

    public record IssueLicenseRequest(
            @JsonProperty("org_id")
            @NotBlank(message = "请选择有效的合作单位")
            String orgId,
            @JsonProperty("license_type") String licenseType,
            @JsonProperty("student_seats")
            @Min(value = 10, message = "学生席位最少 10 席")
            @Max(value = 200, message = "学生席位上限 200 席")
            Integer studentSeats,
            @JsonProperty("teacher_accounts")
            @Min(value = 1, message = "教师名额最少 1 位")
            @Max(value = 50, message = "教师名额上限 50 位")
            Integer teacherAccounts,
            @JsonProperty("pack_ids") List<String> packIds,
            @JsonProperty("service_start_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务开始日期格式须为 YYYY-MM-DD")
            String serviceStartDate,
            @JsonProperty("service_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务截止日期格式须为 YYYY-MM-DD")
            String serviceEndDate,
            @JsonProperty("expire_at")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "到期日期格式须为 YYYY-MM-DD")
            String expireAt,
            @JsonProperty("watermark_text") String watermarkText,
            @JsonProperty("country_code")
            @Pattern(regexp = "^$|[A-Za-z]{2,8}", message = "国家/地区代码格式不正确")
            String countryCode,
            @Pattern(regexp = "^$|zh-CN|zh-TW|pt-PT|en-US", message = "语言代码仅支持 zh-CN / zh-TW / pt-PT / en-US")
            String locale,
            @JsonProperty("tier_label") String tierLabel,
            @JsonProperty("legacy_contract") Boolean legacyContract
    ) {
        public IssueLicenseRequest(
                String orgId, String licenseType, Integer studentSeats, Integer teacherAccounts,
                List<String> packIds, String serviceStartDate, String serviceEndDate, String expireAt,
                String watermarkText, String countryCode, String locale, String tierLabel
        ) {
            this(orgId, licenseType, studentSeats, teacherAccounts, packIds, serviceStartDate,
                    serviceEndDate, expireAt, watermarkText, countryCode, locale, tierLabel, null);
        }
    }

    public record UpdateLicenseRequest(
            @JsonProperty("student_seats") @Min(10) @Max(200) Integer studentSeats,
            @JsonProperty("teacher_accounts") @Min(1) @Max(50) Integer teacherAccounts,
            @JsonProperty("service_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务截止日期格式须为 YYYY-MM-DD")
            String serviceEndDate,
            @JsonProperty("expire_at")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "到期日期格式须为 YYYY-MM-DD")
            String expireAt,
            @JsonProperty("pack_ids") List<String> packIds
    ) {}

    public record RevokeLicenseRequest(String reason) {}

    public record IssueVoucherRequest(
            @JsonProperty("org_id")
            @NotBlank(message = "请选择有效单位")
            String orgId,
            @NotNull(message = "请填写充值点数")
            @Min(value = 1, message = "充值点数须在 1–100000 之间")
            @Max(value = 100_000, message = "充值点数须在 1–100000 之间")
            Integer points,
            @JsonProperty("tier_label") String tierLabel,
            String note
    ) {}

    public record CreateTeacherRequest(
            @JsonProperty("org_id") @NotBlank(message = "请选择所属学校/单位") String orgId,
            @NotBlank(message = "请填写登录账号") @Size(min = 2, max = 64) String username,
            @JsonProperty("display_name") @NotBlank(message = "请填写教师姓名") @Size(max = 64) String displayName,
            @NotBlank(message = "请填写至少 6 位登录密码") @Size(min = 6, max = 128, message = "登录密码至少 6 位") String password,
            String subject,
            String phone
    ) {}

    public record UpdateTeacherRequest(
            Boolean active,
            @JsonProperty("reset_password")
            @Size(min = 6, max = 128, message = "重置密码长度须为 6-128 位")
            String resetPassword
    ) {}

    public record SavePackRequest(
            @JsonProperty("pack_id") @NotBlank(message = "请填写课程包编号") String packId,
            @NotBlank(message = "请填写课程包名称") String name,
            @JsonProperty("pack_type") String packType,
            @NotBlank(message = "请填写版本号") String version,
            @JsonProperty("unit_count") @Min(1) @Max(200) Integer unitCount,
            @JsonProperty("grade_band") String gradeBand,
            String description,
            String status
    ) {}

    public record GrantPackRequest(
            @JsonProperty("org_ids")
            @NotEmpty(message = "请至少选择一所授权单位")
            List<String> orgIds
    ) {}

    public record DispatchCommandRequest(
            @JsonProperty("org_id") String orgId,
            @JsonProperty("org_ids") List<String> orgIds,
            @JsonProperty("all_orgs") Boolean allOrgs,
            @JsonProperty("command_type")
            @NotBlank(message = "请指定云端控制指令类型")
            String commandType,
            Map<String, Object> payload
    ) {}

    public record SchoolHeartbeatRequest(
            @JsonProperty("server_serial")
            @NotBlank(message = "缺少 server_serial 参数")
            String serverSerial,
            @JsonProperty("client_version") String clientVersion,
            @JsonProperty("online_seats") Integer onlineSeats,
            @JsonProperty("school_name") String schoolName,
            @JsonProperty("installed_license_signature") @Size(max = 256) String installedLicenseSignature,
            Boolean silent
    ) {}

    public record CommandAckRequest(
            @JsonProperty("server_serial")
            @NotBlank(message = "缺少 server_serial 参数")
            String serverSerial,
            String status,
            String message
    ) {}

    public record MeterConsumeRequest(
            @JsonProperty("server_serial")
            @NotBlank(message = "缺少 server_serial 参数")
            String serverSerial,
            @JsonProperty("batch_id")
            @NotBlank(message = "缺少幂等批次号 batch_id")
            @Size(min = 4, max = 96, message = "batch_id 长度须为 4-96 位")
            String batchId,
            @NotNull(message = "请提供扣减点数")
            @Min(value = 1, message = "扣减点数最少 1 点")
            @Max(value = 100_000, message = "单次扣减点数不超过 100000 点")
            Integer points,
            @JsonProperty("billing_mode")
            @Size(max = 32)
            String billingMode,
            @Size(max = 500)
            String detail
    ) {}

    public record LicenseApplyRequest(
            @JsonProperty("server_serial")
            @NotBlank(message = "缺少本机设备序列号")
            @Size(min = 6, max = 64, message = "设备序列号长度须为 6-64 位")
            String serverSerial,
            @JsonProperty("school_name")
            @NotBlank(message = "请填写学校或单位名称")
            @Size(max = 120, message = "学校名称不超过 120 字")
            String schoolName,
            @JsonProperty("venue_name")
            @Size(max = 120)
            String venueName,
            @JsonProperty("org_type")
            String orgType,
            @Size(max = 120)
            String region,
            @JsonProperty("country_code")
            String countryCode,
            @JsonProperty("contact_name")
            @Size(max = 64)
            String contactName,
            @JsonProperty("contact_phone")
            @Size(max = 64)
            String contactPhone,
            @JsonProperty("requested_license_type")
            String requestedLicenseType,
            @JsonProperty("requested_seats")
            @Min(value = 10, message = "申请学生席位最少 10 席")
            @Max(value = 200, message = "申请学生席位上限 200 席")
            Integer requestedSeats,
            @JsonProperty("requested_teachers")
            @Min(value = 1, message = "申请教师账号最少 1 位")
            @Max(value = 50, message = "申请教师账号上限 50 位")
            Integer requestedTeachers,
            @JsonProperty("requested_packs")
            List<String> requestedPacks,
            @JsonProperty("client_version")
            String clientVersion,
            @Size(max = 500)
            String note,
            @JsonProperty("tenant_code")
            @Size(max = 48)
            String tenantCode
    ) {
        public LicenseApplyRequest(
                String serverSerial, String schoolName, String venueName, String orgType,
                String region, String countryCode, String contactName, String contactPhone,
                String requestedLicenseType, Integer requestedSeats, Integer requestedTeachers,
                List<String> requestedPacks, String clientVersion, String note
        ) {
            this(serverSerial, schoolName, venueName, orgType, region, countryCode, contactName,
                    contactPhone, requestedLicenseType, requestedSeats, requestedTeachers,
                    requestedPacks, clientVersion, note, null);
        }
    }

    public record ApproveLicenseApplicationRequest(
            @JsonProperty("license_type") String licenseType,
            @JsonProperty("student_seats") @Min(10) @Max(200) Integer studentSeats,
            @JsonProperty("teacher_accounts") @Min(1) @Max(50) Integer teacherAccounts,
            @JsonProperty("pack_ids") List<String> packIds,
            @JsonProperty("service_start_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务开始日期格式须为 YYYY-MM-DD")
            String serviceStartDate,
            @JsonProperty("service_end_date")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "服务截止日期格式须为 YYYY-MM-DD")
            String serviceEndDate,
            @JsonProperty("expire_at")
            @Pattern(regexp = "^$|\\d{4}-\\d{2}-\\d{2}", message = "到期日期格式须为 YYYY-MM-DD")
            String expireAt,
            @JsonProperty("watermark_text") String watermarkText,
            @JsonProperty("tier_label") String tierLabel,
            @JsonProperty("review_note") String reviewNote,
            @JsonProperty("auto_push") Boolean autoPush
    ) {}

    public record RejectLicenseApplicationRequest(
            @JsonProperty("review_note") String reviewNote
    ) {}

    public record PageMeta(int page, int size, long total, int total_pages) {}
}
