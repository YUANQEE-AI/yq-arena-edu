package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.dto.HqDtos.ApproveLicenseApplicationRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.RejectLicenseApplicationRequest;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.service.LicenseApplicationService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/license-applications")
@Tag(name = "校端序列号许可申请审批", description = "受理校端桌面主机凭本机序列号发起的授权申请，支持一键审批建档签发并推送授权")
public class LicenseApplicationController {

    private final LicenseApplicationService licenseApplicationService;

    public LicenseApplicationController(LicenseApplicationService licenseApplicationService) {
        this.licenseApplicationService = licenseApplicationService;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页查询校端序列号许可申请列表（待审核优先）")
    public Map<String, Object> listApplications(
            @RequestParam(required = false) String status,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "200") int size
    ) {
        return licenseApplicationService.listApplications(status, page, size);
    }

    @PostMapping("/{applicationId}/approve")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "approve_lic_app", ttlSeconds = 10, message = "审批签发请求已提交，请勿重复操作")
    @AuditAction(action = "approve_license_application")
    @Operation(summary = "批准许可申请：自动建档/绑定单位、签发签名授权并入队自动推送")
    public Map<String, Object> approve(
            HttpServletRequest req,
            @PathVariable String applicationId,
            @Valid @RequestBody(required = false) ApproveLicenseApplicationRequest body
    ) {
        return licenseApplicationService.approveApplication(
                applicationId, body, AuthRequestContext.currentClaims(req)
        );
    }

    @PostMapping("/{applicationId}/reject")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @AuditAction(action = "reject_license_application")
    @Operation(summary = "驳回许可申请")
    public Map<String, Object> reject(
            HttpServletRequest req,
            @PathVariable String applicationId,
            @RequestBody(required = false) RejectLicenseApplicationRequest body
    ) {
        return licenseApplicationService.rejectApplication(
                applicationId, body, AuthRequestContext.currentClaims(req)
        );
    }
}
