package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.dto.HqDtos.*;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.service.AdminAuthService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "认证与四级 RBAC 管理", description = "登录、令牌轮换、即时登出、改密与总部角色账号管理")
public class AuthController {

    private final AdminAuthService adminAuthService;

    public AuthController(AdminAuthService adminAuthService) {
        this.adminAuthService = adminAuthService;
    }

    @GetMapping("/health")
    @Operation(summary = "服务健康与基础设施状态检查")
    public Map<String, Object> health() {
        return adminAuthService.health();
    }

    @GetMapping("/public-key")
    @Operation(summary = "获取总部数字签名验签公钥")
    public Map<String, Object> publicKey() {
        return adminAuthService.publicKey();
    }

    @PostMapping("/auth/login")
    @Operation(summary = "总部管理员登录（签发 Access + Refresh 双令牌）")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest body) {
        return adminAuthService.login(body);
    }

    @PostMapping("/auth/refresh")
    @Operation(summary = "单次轮换刷新 Access Token 与 Refresh Token")
    public Map<String, Object> refresh(@Valid @RequestBody RefreshTokenRequest body) {
        return adminAuthService.refresh(body);
    }

    @PostMapping("/auth/logout")
    @Operation(summary = "安全退出并立即吊销 Redis 会话（支持过期 Access Token 凭 Refresh Token 吊销）")
    public Map<String, Object> logout(HttpServletRequest req, @RequestBody(required = false) LogoutRequest body) {
        String accessToken = AuthRequestContext.currentToken(req);
        if (accessToken == null || accessToken.isBlank()) {
            String auth = req.getHeader("Authorization");
            if (auth != null && auth.startsWith("Bearer ")) {
                accessToken = auth.substring(7).trim();
            }
        }
        return adminAuthService.logout(
                AuthRequestContext.currentClaims(req),
                accessToken,
                body != null ? body.refreshToken() : null
        );
    }

    @PostMapping("/auth/logout-all")
    @Operation(summary = "强制注销当前账号的全部在线会话并推进令牌撤销水位")
    public Map<String, Object> logoutAll(HttpServletRequest req) {
        return adminAuthService.logoutAll(AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/auth/me")
    @Operation(summary = "获取当前登录管理员身份、角色权限与 MFA 状态")
    public Map<String, Object> me(HttpServletRequest req) {
        return adminAuthService.me(AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/auth/mfa/setup")
    @Operation(summary = "初始化 TOTP 双因素认证密钥与绑定 URI（未校验启用前不生效）")
    public Map<String, Object> setupMfa(HttpServletRequest req) {
        return adminAuthService.setupMfa(AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/auth/mfa/enable")
    @AuditAction(action = "enable_mfa", summary = "启用管理员 TOTP 双因素认证")
    @Operation(summary = "校验 6 位动态口令并正式开启当前账号 TOTP 双因素认证")
    public Map<String, Object> enableMfa(HttpServletRequest req, @Valid @RequestBody MfaEnableRequest body) {
        return adminAuthService.enableMfa(AuthRequestContext.currentClaims(req), body);
    }

    @PostMapping("/auth/mfa/disable")
    @AuditAction(action = "disable_mfa", summary = "关闭管理员 TOTP 双因素认证")
    @Operation(summary = "验证密码与动态口令后关闭当前账号 TOTP 双因素认证")
    public Map<String, Object> disableMfa(HttpServletRequest req, @Valid @RequestBody MfaDisableRequest body) {
        return adminAuthService.disableMfa(AuthRequestContext.currentClaims(req), body);
    }

    @PostMapping("/auth/change-password")
    @Operation(summary = "修改当前管理员密码并注销全部在线会话")
    public Map<String, Object> changePassword(
            HttpServletRequest req,
            @Valid @RequestBody ChangePasswordRequest body
    ) {
        return adminAuthService.changePassword(AuthRequestContext.currentClaims(req), body);
    }

    @GetMapping("/admin-users")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "查询总部管理员账号与角色列表（仅超级管理员）")
    public Map<String, Object> listAdminUsers() {
        return adminAuthService.listAdminUsers();
    }

    @PostMapping("/admin-users")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "创建总部 RBAC 管理员账号（仅超级管理员）")
    public Map<String, Object> createAdminUser(
            HttpServletRequest req,
            @Valid @RequestBody CreateAdminUserRequest body
    ) {
        return adminAuthService.createAdminUser(body, AuthRequestContext.currentClaims(req));
    }

    @PatchMapping("/admin-users/{uid}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "更新总部管理员角色/启停/重置密码（仅超级管理员）")
    public Map<String, Object> updateAdminUser(
            HttpServletRequest req,
            @PathVariable String uid,
            @Valid @RequestBody UpdateAdminUserRequest body
    ) {
        return adminAuthService.updateAdminUser(uid, body, AuthRequestContext.currentClaims(req));
    }
}
