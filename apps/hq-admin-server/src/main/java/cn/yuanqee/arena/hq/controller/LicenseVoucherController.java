package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.dto.HqDtos.IssueLicenseRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.IssueVoucherRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.RevokeLicenseRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.UpdateLicenseRequest;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.util.StringSupport;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.Map;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "多单位授权与点卡池", description = "四大商业模式授权签发、续期、吊销、离线凭证下载及 EDU-Y1 点卡池管理")
public class LicenseVoucherController {

    private final LicenseVoucherService licenseVoucherService;

    public LicenseVoucherController(LicenseVoucherService licenseVoucherService) {
        this.licenseVoucherService = licenseVoucherService;
    }

    @GetMapping("/licenses/renewals-due")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询当前租户内即将到期或已过期（30/15/7天预警分档）的学校授权续费清单")
    public Map<String, Object> listRenewalsDue(
            @RequestParam(required = false, defaultValue = "30") int withinDays
    ) {
        return licenseVoucherService.listRenewalsDue(withinDays);
    }

    @GetMapping("/licenses")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询多单位系统授权列表（支持分页与筛选）")
    public Map<String, Object> listLicenses(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String licenseType,
            @RequestParam(required = false, defaultValue = "false") boolean includeHistory,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "200") int size
    ) {
        return licenseVoucherService.listLicenses(orgId, licenseType, includeHistory, page, size);
    }

    @PostMapping("/licenses")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "issue_license", ttlSeconds = 8, message = "授权签发请求已提交，请勿重复操作")
    @AuditAction(action = "issue_license")
    @Operation(summary = "为合作单位签发新授权并密文归档至加密文件库")
    public Map<String, Object> issueLicense(
            HttpServletRequest req,
            @Valid @RequestBody IssueLicenseRequest body
    ) {
        return licenseVoucherService.issueLicenseForRequest(body, AuthRequestContext.currentClaims(req));
    }

    @PutMapping("/licenses/{licenseId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "update_license", ttlSeconds = 5, message = "授权续期/变更已提交，请勿重复操作")
    @AuditAction(action = "update_license")
    @Operation(summary = "续期或扩容授权并自动重签凭证")
    public Map<String, Object> updateLicense(
            HttpServletRequest req,
            @PathVariable String licenseId,
            @Valid @RequestBody UpdateLicenseRequest body
    ) {
        return licenseVoucherService.updateLicense(licenseId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/licenses/{licenseId}/revoke")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "吊销授权")
    public Map<String, Object> revokeLicense(
            HttpServletRequest req,
            @PathVariable String licenseId,
            @RequestBody(required = false) RevokeLicenseRequest body
    ) {
        return licenseVoucherService.revokeLicense(licenseId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/licenses/{licenseId}/restore")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "恢复已吊销授权")
    public Map<String, Object> restoreLicense(
            HttpServletRequest req,
            @PathVariable String licenseId
    ) {
        return licenseVoucherService.restoreLicense(licenseId, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/licenses/{licenseId}/download")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "下载数字签名离线授权凭证文件")
    public ResponseEntity<byte[]> downloadLicense(@PathVariable String licenseId) {
        LicenseRecord rec = licenseVoucherService.getLicenseRecord(licenseId);
        String filename = rec.getLicenseId() + "_" + rec.getServerSerial() + ".yqlic.json";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename))
                .contentType(MediaType.APPLICATION_JSON)
                .body(rec.getSignedJson().getBytes(StandardCharsets.UTF_8));
    }

    @GetMapping("/vouchers")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页查询全平台点卡签发记录、余额与流水账本")
    public Map<String, Object> listVouchers(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "200") int size
    ) {
        return licenseVoucherService.listVouchers(orgId, page, size);
    }

    @PostMapping("/vouchers/issue")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "issue_voucher", ttlSeconds = 10, message = "点卡签发请求已提交，请勿重复充值")
    @AuditAction(action = "issue_voucher")
    @Operation(summary = "为单位签发计次点卡并实时记入点数流水账本")
    public Map<String, Object> issueVoucher(
            HttpServletRequest req,
            @Valid @RequestBody IssueVoucherRequest body
    ) {
        return licenseVoucherService.issueVoucherForRequest(body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/vouchers/{voucherId}/download")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "下载计次点卡签名凭证")
    public ResponseEntity<byte[]> downloadVoucher(@PathVariable String voucherId) {
        PointVoucher v = licenseVoucherService.getVoucherRecord(voucherId);
        String filename = v.getVoucherId() + "_" + v.getServerSerial() + ".yqvoucher.json";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename))
                .contentType(MediaType.APPLICATION_JSON)
                .body(v.getSignedJson().getBytes(StandardCharsets.UTF_8));
    }
}
