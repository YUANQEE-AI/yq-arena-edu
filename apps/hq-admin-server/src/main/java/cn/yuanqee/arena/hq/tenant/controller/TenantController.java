package cn.yuanqee.arena.hq.tenant.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.tenant.dto.TenantDtos.*;
import cn.yuanqee.arena.hq.tenant.service.TenantManagementService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/tenants")
@Tag(name = "多租户工作空间管理", description = "平台级多租户建户、配额治理、白标品牌、租户管理员账号池与 PostgreSQL RLS 隔离态势")
public class TenantController {

    private final TenantManagementService tenantService;

    public TenantController(TenantManagementService tenantService) {
        this.tenantService = tenantService;
    }

    @GetMapping("/current")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取当前登录账号的工作空间租户信息、配额用量及可切换租户清单")
    public Map<String, Object> getCurrentWorkspace(HttpServletRequest req) {
        return tenantService.getCurrentWorkspace(AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/current/linked-partner")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询当前租户关联的上游 V2.1 渠道伙伴预付款余额、流水与年度考核进度（仅透传本租户自身绑定伙伴）")
    public Map<String, Object> getCurrentLinkedPartner() {
        return tenantService.getCurrentLinkedPartnerOverview();
    }

    @GetMapping("/isolation-status")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询多租户双层隔离状态（PostgreSQL FORCE RLS 与应用层防越权守卫）")
    public Map<String, Object> getIsolationStatus() {
        return tenantService.getIsolationStatus();
    }

    @GetMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "列出全部业务租户及实时资源用量（仅元企平台级超管）")
    public Map<String, Object> listTenants() {
        return tenantService.listTenants();
    }

    @PostMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "tenant_create", ttlSeconds = 8, message = "租户创建请求已提交，请勿重复提交")
    @AuditAction(action = "create_tenant")
    @Operation(summary = "创建独立业务租户（城市独家代理 / 教育局集团 / OEM 品牌），可选一步开通初始租户超管")
    public Map<String, Object> createTenant(
            HttpServletRequest req,
            @Valid @RequestBody CreateTenantRequest body
    ) {
        return tenantService.createTenant(body, AuthRequestContext.currentClaims(req));
    }

    @PutMapping("/{tenantId}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @AuditAction(action = "update_tenant")
    @Operation(summary = "更新租户品牌抬头、联系人或配额策略（租户超管仅可改自身品牌，平台超管可调配额）")
    public Map<String, Object> updateTenant(
            HttpServletRequest req,
            @PathVariable String tenantId,
            @Valid @RequestBody UpdateTenantRequest body
    ) {
        return tenantService.updateTenant(tenantId, body, AuthRequestContext.currentClaims(req));
    }

    @PatchMapping("/{tenantId}/status")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @AuditAction(action = "update_tenant_status")
    @Operation(summary = "暂停或恢复指定租户服务（暂停时即时注销该租户全部在线会话）")
    public Map<String, Object> updateTenantStatus(
            HttpServletRequest req,
            @PathVariable String tenantId,
            @Valid @RequestBody TenantStatusRequest body
    ) {
        return tenantService.updateTenantStatus(tenantId, body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/{tenantId}/admins")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "查询指定租户的 RBAC 管理员账号池")
    public Map<String, Object> listTenantAdmins(@PathVariable String tenantId) {
        return tenantService.listTenantAdmins(tenantId);
    }

    @PostMapping("/{tenantId}/admins")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "tenant_admin_create", ttlSeconds = 8)
    @AuditAction(action = "create_tenant_admin")
    @Operation(summary = "在指定租户内新增 RBAC 管理员账号（自动校验租户管理员配额上限）")
    public Map<String, Object> createTenantAdmin(
            HttpServletRequest req,
            @PathVariable String tenantId,
            @Valid @RequestBody CreateTenantAdminRequest body
    ) {
        return tenantService.createTenantAdmin(tenantId, body, AuthRequestContext.currentClaims(req));
    }

    @PatchMapping("/{tenantId}/admins/{uid}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @AuditAction(action = "update_tenant_admin")
    @Operation(summary = "更新指定租户内管理员的角色、启停状态或重置密码")
    public Map<String, Object> updateTenantAdmin(
            HttpServletRequest req,
            @PathVariable String tenantId,
            @PathVariable String uid,
            @Valid @RequestBody UpdateTenantAdminRequest body
    ) {
        return tenantService.updateTenantAdmin(tenantId, uid, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/{tenantId}/assign-org/{orgId}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @AuditAction(action = "assign_org_tenant")
    @Operation(summary = "平台超管将指定学校/单位及关联授权、教师与凭证原子划转至目标租户")
    public Map<String, Object> assignOrganizationToTenant(
            HttpServletRequest req,
            @PathVariable String tenantId,
            @PathVariable String orgId
    ) {
        return tenantService.assignOrganizationToTenant(tenantId, orgId, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/{tenantId}/assign-application/{applicationId}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @AuditAction(action = "assign_application_tenant")
    @Operation(summary = "平台超管将待审批的序列号许可申请改派给目标租户审批")
    public Map<String, Object> assignApplicationToTenant(
            HttpServletRequest req,
            @PathVariable String tenantId,
            @PathVariable String applicationId
    ) {
        return tenantService.assignApplicationToTenant(tenantId, applicationId, AuthRequestContext.currentClaims(req));
    }
}
