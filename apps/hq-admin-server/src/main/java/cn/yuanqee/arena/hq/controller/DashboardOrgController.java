package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.dto.HqDtos.CreateOrgRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.OrgStatusRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.UpdateOrgRequest;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.OrganizationService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "总览大盘与合作单位管理", description = "全平台统计大盘（Redis 密文缓存）与合作单位档案、设备认证密钥管理")
public class DashboardOrgController {

    private final OrganizationService organizationService;

    public DashboardOrgController(OrganizationService organizationService) {
        this.organizationService = organizationService;
    }

    @GetMapping("/dashboard/overview")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取全平台多单位总览大盘（30s Redis 密文缓存）")
    public Map<String, Object> overview(@RequestParam(required = false, defaultValue = "false") boolean refresh) {
        return organizationService.buildOverview(refresh);
    }

    @GetMapping("/orgs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页查询合作单位列表（支持状态与关键字检索）")
    public Map<String, Object> listOrgs(
            HttpServletRequest req,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String status,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "100") int size
    ) {
        CryptoService.TokenClaims claims = AuthRequestContext.currentClaims(req);
        return organizationService.listOrgs(q, status, page, size, organizationService.canInspectDeviceSecret(claims));
    }

    @PostMapping("/orgs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "create_org", ttlSeconds = 8, message = "正在创建单位，请勿重复提交")
    @AuditAction(action = "create_org")
    @Operation(summary = "新建合作单位并自动生成专属设备 HMAC 认证密钥")
    public Map<String, Object> createOrg(
            HttpServletRequest req,
            @Valid @RequestBody CreateOrgRequest body
    ) {
        return organizationService.createOrg(body, AuthRequestContext.currentClaims(req));
    }

    @PutMapping("/orgs/{orgId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "更新合作单位档案与设备 HMAC 认证模式")
    public Map<String, Object> updateOrg(
            HttpServletRequest req,
            @PathVariable String orgId,
            @Valid @RequestBody UpdateOrgRequest body
    ) {
        CryptoService.TokenClaims actor = AuthRequestContext.currentClaims(req);
        return organizationService.updateOrg(orgId, body, actor, organizationService.canInspectDeviceSecret(actor));
    }

    @PatchMapping("/orgs/{orgId}/status")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "变更单位服务状态（active / suspended / archived）")
    public Map<String, Object> updateOrgStatus(
            HttpServletRequest req,
            @PathVariable String orgId,
            @Valid @RequestBody OrgStatusRequest body
    ) {
        CryptoService.TokenClaims actor = AuthRequestContext.currentClaims(req);
        return organizationService.updateOrgStatus(orgId, body, actor, organizationService.canInspectDeviceSecret(actor));
    }

    @PostMapping("/orgs/{orgId}/rotate-device-secret")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "轮换指定学校的校端 HMAC 设备认证密钥")
    public Map<String, Object> rotateDeviceSecret(
            HttpServletRequest req,
            @PathVariable String orgId,
            @RequestParam(required = false) String authMode
    ) {
        return organizationService.rotateDeviceSecret(orgId, authMode, AuthRequestContext.currentClaims(req));
    }
}
