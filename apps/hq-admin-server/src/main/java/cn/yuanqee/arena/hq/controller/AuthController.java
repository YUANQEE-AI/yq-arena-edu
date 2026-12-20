package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.dto.HqDtos.*;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "认证与四级 RBAC 管理", description = "登录、令牌轮换、即时登出、改密与总部角色账号管理")
public class AuthController {

    private final HqAdminUserRepository adminRepo;
    private final CryptoService cryptoService;
    private final HqPlatformService platformService;
    private final RedisMiddlewareService redisMiddleware;
    private final String version;
    private final boolean seedDemo;

    public AuthController(
            HqAdminUserRepository adminRepo,
            CryptoService cryptoService,
            HqPlatformService platformService,
            RedisMiddlewareService redisMiddleware,
            @Value("${yq.hq.version:3.0.0}") String version,
            @Value("${yq.hq.seed-demo:true}") boolean seedDemo
    ) {
        this.adminRepo = adminRepo;
        this.cryptoService = cryptoService;
        this.platformService = platformService;
        this.redisMiddleware = redisMiddleware;
        this.version = version;
        this.seedDemo = seedDemo;
    }

    @GetMapping("/health")
    @Operation(summary = "服务健康与基础设施状态检查")
    public Map<String, Object> health() {
        Map<String, Object> redisTel = redisMiddleware.getTelemetry();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ok", true);
        m.put("service", "yq-hq-admin-server");
        m.put("framework", "Spring Boot 3.4 / Spring Security 6 / Java 21 / Gradle / Flyway / Encrypted PostgreSQL / Redis 7");
        m.put("version", version);
        m.put("demo_mode", seedDemo);
        m.put("redis_connected", redisTel.get("connected"));
        m.put("redis_version", redisTel.get("redis_version"));
        m.put("timestamp", Instant.now().toString());
        return m;
    }

    @GetMapping("/public-key")
    @Operation(summary = "获取总部数字签名验签公钥")
    public Map<String, Object> publicKey() {
        return Map.of("ok", true, "algorithm", "Ed25519", "public_key_pem", cryptoService.getPublicKeyPem());
    }

    @PostMapping("/auth/login")
    @Operation(summary = "总部管理员登录（签发 Access + Refresh 双令牌）")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest body) {
        String username = body.username().trim();
        String password = body.password();

        String usernameHash = cryptoService.blindIndex("admin_user", username);
        long redisLockSec = redisMiddleware.getLoginLockRemainingSeconds(usernameHash);
        if (redisLockSec > 0) {
            throw new BusinessException(ErrorCode.ACCOUNT_LOCKED, "密码连续输错次数过多，请 " + redisLockSec + " 秒后再试");
        }

        HqAdminUser user = adminRepo.findByUsernameHash(usernameHash)
                .filter(HqAdminUser::isActive)
                .orElseThrow(() -> {
                    redisMiddleware.recordLoginFailure(usernameHash);
                    return new BusinessException(ErrorCode.UNAUTHORIZED, "账号不存在或已停用");
                });

        if (user.getLockedUntil() != null) {
            try {
                if (Instant.parse(user.getLockedUntil()).isAfter(Instant.now())) {
                    throw new BusinessException(ErrorCode.ACCOUNT_LOCKED, "密码连续输错次数过多，请 5 分钟后再试");
                }
            } catch (BusinessException be) {
                throw be;
            } catch (Exception ignored) {}
        }

        if (!cryptoService.verifyPassword(password, user.getPasswordHash())) {
            int fails = user.getFailedAttempts() + 1;
            user.setFailedAttempts(fails);
            if (fails >= 5) {
                user.setLockedUntil(Instant.now().plusSeconds(300).toString());
            }
            user.setUpdatedAt(platformService.nowIso());
            adminRepo.save(user);
            redisMiddleware.recordLoginFailure(usernameHash);
            platformService.logAudit(null, "总部平台", username, user.getRole(), "login_failed", "登录失败（第 " + fails + " 次）");
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "账号或密码错误");
        }

        user.setFailedAttempts(0);
        user.setLockedUntil(null);
        user.setUpdatedAt(platformService.nowIso());
        adminRepo.save(user);
        redisMiddleware.clearLoginFailures(usernameHash);

        HqRole role = HqRole.fromCode(user.getRole());
        String accessToken = cryptoService.issueToken(user.getUid(), user.getUsername(), user.getDisplayName(), role.code());
        String refreshToken = cryptoService.issueRefreshToken(user.getUid(), user.getUsername(), user.getDisplayName(), role.code());
        redisMiddleware.registerSessionPair(accessToken, refreshToken, user.getUid(), user.getUsername(), user.getDisplayName(), role.code());
        platformService.logAudit(null, "总部平台", user.getUsername(), role.code(), "login", "登录总部多单位授权管理后台（角色：" + role.label() + "）");

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("token", accessToken);
        resp.put("refresh_token", refreshToken);
        resp.put("expires_in", 7200);
        resp.put("user", Map.of(
                "uid", user.getUid(),
                "username", user.getUsername(),
                "display_name", user.getDisplayName(),
                "role", role.code(),
                "role_label", role.label()
        ));
        return resp;
    }

    @PostMapping("/auth/refresh")
    @Operation(summary = "单次轮换刷新 Access Token 与 Refresh Token")
    public Map<String, Object> refresh(@Valid @RequestBody RefreshTokenRequest body) {
        String rt = body.refreshToken().trim();
        CryptoService.TokenClaims claims = cryptoService.verifyRefreshToken(rt)
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "刷新令牌已过期或签名无效，请重新登录"));

        Map<String, String> sessionData = redisMiddleware.consumeRefreshToken(rt)
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "刷新令牌已失效或已被使用，请重新登录"));

        HqAdminUser user = adminRepo.findById(claims.uid())
                .filter(HqAdminUser::isActive)
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "账号已被停用，请重新登录"));

        HqRole role = HqRole.fromCode(user.getRole());
        String nextAccess = cryptoService.issueToken(user.getUid(), user.getUsername(), user.getDisplayName(), role.code());
        String nextRefresh = cryptoService.issueRefreshToken(user.getUid(), user.getUsername(), user.getDisplayName(), role.code());
        redisMiddleware.registerSessionPair(nextAccess, nextRefresh, user.getUid(), user.getUsername(), user.getDisplayName(), role.code());

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("token", nextAccess);
        resp.put("refresh_token", nextRefresh);
        resp.put("expires_in", 7200);
        resp.put("user", Map.of(
                "uid", user.getUid(),
                "username", sessionData.getOrDefault("username", user.getUsername()),
                "display_name", user.getDisplayName(),
                "role", role.code(),
                "role_label", role.label()
        ));
        return resp;
    }

    @PostMapping("/auth/logout")
    @Operation(summary = "安全退出并立即吊销 Redis 会话")
    public Map<String, Object> logout(HttpServletRequest req, @RequestBody(required = false) LogoutRequest body) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String accessToken = (String) req.getAttribute(AuthInterceptor.ATTR_TOKEN);
        String refreshToken = body != null ? body.refreshToken() : null;
        redisMiddleware.revokeSession(accessToken, refreshToken, c.uid());
        platformService.logAudit(null, "总部平台", c.username(), c.role(), "logout", "安全退出总部管理后台并即时注销 Redis 会话");
        return Map.of("ok", true, "message", "已安全退出登录");
    }

    @GetMapping("/auth/me")
    @Operation(summary = "获取当前登录管理员身份与角色权限")
    public Map<String, Object> me(HttpServletRequest req) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        HqRole role = HqRole.fromCode(c.role());
        return Map.of(
                "ok", true,
                "user", Map.of(
                        "uid", c.uid(),
                        "username", c.username(),
                        "display_name", c.displayName(),
                        "role", role.code(),
                        "role_label", role.label()
                ),
                "version", version
        );
    }

    @PostMapping("/auth/change-password")
    @Operation(summary = "修改当前管理员密码并注销全部在线会话")
    public Map<String, Object> changePassword(
            HttpServletRequest req,
            @Valid @RequestBody ChangePasswordRequest body
    ) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        HqAdminUser user = adminRepo.findByUsernameHash(cryptoService.blindIndex("admin_user", c.username()))
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "账号不存在"));
        if (!cryptoService.verifyPassword(body.oldPassword(), user.getPasswordHash())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "当前密码不正确");
        }
        user.setPasswordHash(cryptoService.hashPassword(body.newPassword()));
        user.setUpdatedAt(platformService.nowIso());
        adminRepo.save(user);
        redisMiddleware.revokeAllUserSessions(user.getUid());
        platformService.logAudit(null, "总部平台", user.getUsername(), user.getRole(), "change_password", "修改总部管理员登录密码并注销全部在线会话");
        return Map.of("ok", true, "message", "密码修改成功，请重新登录");
    }

    // ==================== 总部 RBAC 管理员账号管理（仅 SUPER_ADMIN） ====================

    @GetMapping("/admin-users")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "查询总部管理员账号与角色列表（仅超级管理员）")
    public Map<String, Object> listAdminUsers() {
        List<Map<String, Object>> users = adminRepo.findAll().stream()
                .sorted(Comparator.comparing(HqAdminUser::getCreatedAt))
                .map(u -> {
                    HqRole r = HqRole.fromCode(u.getRole());
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("uid", u.getUid());
                    m.put("username", u.getUsername());
                    m.put("display_name", u.getDisplayName());
                    m.put("role", r.code());
                    m.put("role_label", r.label());
                    m.put("active", u.isActive());
                    m.put("created_at", u.getCreatedAt());
                    m.put("updated_at", u.getUpdatedAt());
                    return m;
                }).toList();
        return Map.of("ok", true, "users", users);
    }

    @PostMapping("/admin-users")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "创建总部 RBAC 管理员账号（仅超级管理员）")
    public Map<String, Object> createAdminUser(
            HttpServletRequest req,
            @Valid @RequestBody CreateAdminUserRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        if (!HqRole.isValidCode(body.role())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "无效角色，仅支持 super_admin / license_manager / ops_operator / auditor");
        }
        String username = body.username().trim();
        String hash = cryptoService.blindIndex("admin_user", username);
        if (adminRepo.findByUsernameHash(hash).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "管理员账号已存在：" + username);
        }
        HqRole role = HqRole.fromCode(body.role());
        String now = platformService.nowIso();
        HqAdminUser u = new HqAdminUser();
        u.setUid("hq_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        u.setUsername(username);
        u.setDisplayName(body.displayName().trim());
        u.setRole(role.code());
        u.setPasswordHash(cryptoService.hashPassword(body.password()));
        u.setActive(true);
        u.setCreatedAt(now);
        u.setUpdatedAt(now);
        adminRepo.save(u);

        platformService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "create_admin_user", "新增总部管理员账号 " + username + "（角色：" + role.label() + "）");
        return Map.of("ok", true, "uid", u.getUid(), "role", role.code(), "role_label", role.label());
    }

    @PatchMapping("/admin-users/{uid}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Operation(summary = "更新总部管理员角色/启停/重置密码（仅超级管理员）")
    public Map<String, Object> updateAdminUser(
            HttpServletRequest req,
            @PathVariable String uid,
            @RequestBody UpdateAdminUserRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        HqAdminUser u = adminRepo.findById(uid)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "管理员账号不存在"));
        if (actor.uid().equals(uid) && Boolean.FALSE.equals(body.active())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不可停用当前登录的超级管理员账号");
        }
        if (body.displayName() != null && !body.displayName().isBlank()) {
            u.setDisplayName(body.displayName().trim());
        }
        if (body.role() != null && !body.role().isBlank()) {
            if (!HqRole.isValidCode(body.role())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "无效角色类型");
            }
            u.setRole(HqRole.normalizeCode(body.role()));
        }
        if (body.active() != null) {
            u.setActive(body.active());
            if (!body.active()) {
                redisMiddleware.revokeAllUserSessions(u.getUid());
            }
        }
        if (body.resetPassword() != null && !body.resetPassword().isBlank()) {
            if (body.resetPassword().length() < 6) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "新密码至少需要 6 位");
            }
            u.setPasswordHash(cryptoService.hashPassword(body.resetPassword()));
            redisMiddleware.revokeAllUserSessions(u.getUid());
        }
        u.setUpdatedAt(platformService.nowIso());
        adminRepo.save(u);
        platformService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "update_admin_user", "更新总部管理员 " + u.getUsername() + "（角色：" + u.getRole() + "，状态：" + (u.isActive() ? "启用" : "停用") + "）");
        return Map.of("ok", true);
    }
}
