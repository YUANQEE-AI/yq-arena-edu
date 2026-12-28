package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.dto.HqDtos.*;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.security.TotpService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * HQ administrator authentication, token rotation, TOTP MFA lifecycle, and 4-tier RBAC user management.
 */
@Service
public class AdminAuthService {

    private static final DateTimeFormatter ISO_MILLIS_UTC =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSX").withZone(ZoneOffset.UTC);

    private final HqAdminUserRepository adminRepo;
    private final CryptoService cryptoService;
    private final RedisMiddlewareService redisMiddleware;
    private final TotpService totpService;
    private final AuditChainService auditChainService;
    private final LocalL1CacheService localL1Cache;
    private final TenantRepository tenantRepo;
    private final TenantScopeGuard scopeGuard;
    private final String version;
    private final boolean seedDemo;

    public AdminAuthService(
            HqAdminUserRepository adminRepo,
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            TotpService totpService,
            AuditChainService auditChainService,
            LocalL1CacheService localL1Cache,
            @Value("${yq.hq.version:3.0.0}") String version,
            @Value("${yq.hq.seed-demo:false}") boolean seedDemo
    ) {
        this(adminRepo, cryptoService, redisMiddleware, totpService, auditChainService,
                localL1Cache, null, null, version, seedDemo);
    }

    @Autowired
    public AdminAuthService(
            HqAdminUserRepository adminRepo,
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            TotpService totpService,
            AuditChainService auditChainService,
            LocalL1CacheService localL1Cache,
            TenantRepository tenantRepo,
            TenantScopeGuard scopeGuard,
            @Value("${yq.hq.version:3.0.0}") String version,
            @Value("${yq.hq.seed-demo:false}") boolean seedDemo
    ) {
        this.adminRepo = adminRepo;
        this.cryptoService = cryptoService;
        this.redisMiddleware = redisMiddleware;
        this.totpService = totpService;
        this.auditChainService = auditChainService;
        this.localL1Cache = localL1Cache;
        this.tenantRepo = tenantRepo;
        this.scopeGuard = scopeGuard;
        this.version = version;
        this.seedDemo = seedDemo;
    }

    public Map<String, Object> health() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ok", true);
        m.put("service", "yq-hq-admin-server");
        m.put("framework", "Spring Boot 3.4 / Spring Security 6 / Java 21 / Gradle / Flyway / Encrypted PostgreSQL / Redis 7");
        m.put("version", version);
        m.put("demo_mode", seedDemo);
        m.put("redis_connected", redisMiddleware.checkHealthPing());
        m.put("timestamp", Instant.now().toString());
        return m;
    }

    public Map<String, Object> publicKey() {
        return localL1Cache.getOrLoadPublicKey(
                () -> Map.of("ok", true, "algorithm", "Ed25519", "public_key_pem", cryptoService.getPublicKeyPem())
        );
    }

    // Intentionally NOT @Transactional: failed login counters and audit entries must persist even when BusinessException is thrown.
    public Map<String, Object> login(LoginRequest body) {
        String username = body.username().trim();
        String password = body.password();

        String usernameHash = cryptoService.blindIndex("admin_user", username);
        long redisLockSec = redisMiddleware.getLoginLockRemainingSeconds(usernameHash);
        if (redisLockSec > 0) {
            throw new BusinessException(ErrorCode.ACCOUNT_LOCKED, "密码连续输错次数过多，请 " + redisLockSec + " 秒后再试");
        }

        HqAdminUser user = DataSourceRoutingContext.executeOnPrimary(
                () -> TenantContext.runAsSystem(() -> adminRepo.findFirstByUsernameHashIn(cryptoService.blindIndexCandidates("admin_user", username)))
        )
                .filter(HqAdminUser::isActive)
                .orElseThrow(() -> {
                    // Constant-time PBKDF2 work + generic message prevents username enumeration
                    cryptoService.verifyDummyPassword(password);
                    redisMiddleware.recordLoginFailure(usernameHash);
                    return new BusinessException(ErrorCode.UNAUTHORIZED, "账号或密码错误");
                });

        String homeTenantId = TenantScopeGuard.normalizeTenantId(user.getTenantId());
        boolean isPlatformUser = user.isPlatformScope() && TenantContext.DEFAULT_TENANT_ID.equals(homeTenantId);
        if (!isPlatformUser && scopeGuard != null) {
            TenantContext.runAsSystem(() -> scopeGuard.assertTenantActive(homeTenantId));
        }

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
            recordAuthFailure(user, usernameHash, username, "login_failed", "登录密码校验失败");
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "账号或密码错误");
        }

        boolean mfaVerified = false;
        if (user.isMfaEnabled() && user.getMfaSecret() != null && !user.getMfaSecret().isBlank()) {
            if (body.totpCode() == null || body.totpCode().isBlank()) {
                throw new BusinessException(ErrorCode.MFA_REQUIRED, "该账号已启用双因素认证，请输入认证器中的 6 位动态口令");
            }
            OptionalLong matchedStep = totpService.verifyCodeAndReturnStep(user.getMfaSecret(), body.totpCode());
            if (matchedStep.isEmpty()) {
                recordAuthFailure(user, usernameHash, username, "mfa_failed", "登录双因素动态口令校验失败");
                throw new BusinessException(ErrorCode.MFA_REQUIRED, "动态口令无效或已过期，请核对时间后重试");
            }
            if (!redisMiddleware.consumeTotpStep(user.getUid(), matchedStep.getAsLong())) {
                recordAuthFailure(user, usernameHash, username, "mfa_replay", "检测到重复使用同一时间片动态口令");
                throw new BusinessException(ErrorCode.MFA_REQUIRED, "该动态口令已被使用，请等待认证器刷新下一个 6 位口令");
            }
            mfaVerified = true;
        }

        // Atomic guarded SQL UPDATE: reject login if active/passwordHash/mfaEnabled/tokenVersion changed during PBKDF2/TOTP.
        int updated = adminRepo.recordLoginSuccess(
                user.getUid(),
                user.getPasswordHash(),
                user.isMfaEnabled(),
                user.getTokenVersion(),
                auditChainService.nowIso()
        );
        if (updated == 0) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "账号状态已变更，请重新登录");
        }
        HqAdminUser freshUser = DataSourceRoutingContext.executeOnPrimary(() -> adminRepo.findById(user.getUid()))
                .filter(HqAdminUser::isActive)
                .filter(f -> Objects.equals(f.getPasswordHash(), user.getPasswordHash())
                        && f.isMfaEnabled() == user.isMfaEnabled()
                        && f.getTokenVersion() == user.getTokenVersion())
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "账号状态已变更，请重新登录"));
        redisMiddleware.clearLoginFailures(usernameHash);

        HqRole role = HqRole.fromCode(freshUser.getRole());
        String accessToken = cryptoService.issueToken(
                freshUser.getUid(), freshUser.getUsername(), freshUser.getDisplayName(), role.code(), freshUser.getTokenVersion()
        );
        String refreshToken = cryptoService.issueRefreshToken(
                freshUser.getUid(), freshUser.getUsername(), freshUser.getDisplayName(), role.code(), freshUser.getTokenVersion()
        );
        redisMiddleware.registerSessionPair(
                accessToken, refreshToken, freshUser.getUid(), freshUser.getUsername(), freshUser.getDisplayName(), role.code()
        );
        final boolean mfaChecked = mfaVerified;
        TenantContext.runInTenant(homeTenantId, () ->
                auditChainService.logAudit(null, "总部平台", freshUser.getUsername(), role.code(), "login",
                        "登录总部多单位授权管理后台（角色：" + role.label() + (mfaChecked ? "，MFA 已核验" : "") + "）"));

        Map<String, Object> userMap = buildUserPayload(freshUser, role);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("token", accessToken);
        resp.put("refresh_token", refreshToken);
        resp.put("expires_in", 7200);
        resp.put("user", userMap);
        return resp;
    }

    private void recordAuthFailure(HqAdminUser user, String usernameHash, String username, String action, String detailPrefix) {
        String now = auditChainService.nowIso();
        String lockUntil = ISO_MILLIS_UTC.format(Instant.now().plusSeconds(300));
        adminRepo.incrementLoginFailure(user.getUid(), lockUntil, now);
        int fails = DataSourceRoutingContext.executeOnPrimary(() -> adminRepo.findById(user.getUid()))
                .map(HqAdminUser::getFailedAttempts)
                .orElse(user.getFailedAttempts() + 1);
        redisMiddleware.recordLoginFailure(usernameHash);
        auditChainService.logAudit(null, "总部平台", username, user.getRole(), action, detailPrefix + "（第 " + fails + " 次）");
    }

    public Map<String, Object> refresh(RefreshTokenRequest body) {
        String rt = body.refreshToken().trim();
        CryptoService.TokenClaims claims = cryptoService.verifyRefreshToken(rt)
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "刷新令牌已过期或签名无效，请重新登录"));

        Map<String, String> sessionData = redisMiddleware.consumeRefreshToken(rt)
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "刷新令牌已失效或已被使用，请重新登录"));

        HqAdminUser user = DataSourceRoutingContext.executeOnPrimary(
                () -> TenantContext.runAsSystem(() -> adminRepo.findById(claims.uid()))
        )
                .filter(HqAdminUser::isActive)
                .orElseThrow(() -> new BusinessException(ErrorCode.UNAUTHORIZED, "账号已被停用，请重新登录"));

        String refreshTenantId = TenantScopeGuard.normalizeTenantId(user.getTenantId());
        if (!(user.isPlatformScope() && TenantContext.DEFAULT_TENANT_ID.equals(refreshTenantId)) && scopeGuard != null) {
            TenantContext.runAsSystem(() -> scopeGuard.assertTenantActive(refreshTenantId));
        }

        if (isTokenRevokedByVersionOrWatermark(claims, user)) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "刷新令牌已因安全变更失效，请重新登录");
        }

        HqRole role = HqRole.fromCode(user.getRole());
        String nextAccess = cryptoService.issueToken(
                user.getUid(), user.getUsername(), user.getDisplayName(), role.code(), user.getTokenVersion()
        );
        String nextRefresh = cryptoService.issueRefreshToken(
                user.getUid(), user.getUsername(), user.getDisplayName(), role.code(), user.getTokenVersion()
        );
        redisMiddleware.registerSessionPair(nextAccess, nextRefresh, user.getUid(), user.getUsername(), user.getDisplayName(), role.code());

        Map<String, Object> userMap = buildUserPayload(user, role);
        userMap.put("username", sessionData.getOrDefault("username", user.getUsername()));

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("token", nextAccess);
        resp.put("refresh_token", nextRefresh);
        resp.put("expires_in", 7200);
        resp.put("user", userMap);
        return resp;
    }

    public Map<String, Object> logout(CryptoService.TokenClaims c, String accessToken, String refreshToken) {
        // P3-12: Allow logout with an expired Access Token when a valid Refresh Token is supplied
        CryptoService.TokenClaims effective = c;
        if (effective == null && refreshToken != null && !refreshToken.isBlank()) {
            effective = cryptoService.verifyRefreshToken(refreshToken.trim()).orElse(null);
        }
        if (effective == null) {
            throw new BusinessException(ErrorCode.UNAUTHORIZED, "登录状态已失效或缺少有效凭证，无法执行安全退出");
        }
        redisMiddleware.revokeSession(accessToken, refreshToken, effective.uid());
        auditChainService.logAudit(null, "总部平台", effective.username(), effective.role(), "logout",
                "安全退出总部管理后台并即时注销 Redis 会话");
        return Map.of("ok", true, "message", "已安全退出登录");
    }

    @Transactional
    public Map<String, Object> logoutAll(CryptoService.TokenClaims c) {
        HqAdminUser user = adminRepo.findByUidForUpdate(c.uid())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "账号不存在"));
        String now = auditChainService.nowIso();
        user.setTokenVersion(user.getTokenVersion() + 1L);
        user.setTokensInvalidBefore(now);
        user.setUpdatedAt(now);
        adminRepo.save(user);
        redisMiddleware.revokeAllUserSessions(user.getUid());
        auditChainService.logAudit(null, "总部平台", user.getUsername(), user.getRole(),
                "logout_all", "主动注销当前账号全部在线终端会话并推进令牌版本水位");
        return Map.of("ok", true, "message", "已注销当前账号的全部在线会话，请重新登录");
    }

    public Map<String, Object> me(CryptoService.TokenClaims c) {
        HqRole role = HqRole.fromCode(c.role());
        Optional<HqAdminUser> optUser = DataSourceRoutingContext.executeOnPrimary(
                () -> TenantContext.runAsSystem(() -> adminRepo.findById(c.uid()))
        );
        Map<String, Object> userMap;
        if (optUser.isPresent()) {
            userMap = buildUserPayload(optUser.get(), role);
        } else {
            userMap = new LinkedHashMap<>();
            userMap.put("uid", c.uid());
            userMap.put("username", c.username());
            userMap.put("display_name", c.displayName());
            userMap.put("role", role.code());
            userMap.put("role_label", role.label());
            userMap.put("tenant_id", TenantContext.currentHomeTenantId());
            userMap.put("platform_scope", TenantContext.isPlatformScope());
            userMap.put("mfa_enabled", false);
            userMap.put("must_change_password", false);
        }
        return Map.of("ok", true, "user", userMap, "version", version);
    }

    private Map<String, Object> buildUserPayload(HqAdminUser user, HqRole role) {
        String tid = TenantScopeGuard.normalizeTenantId(user.getTenantId());
        boolean platformScope = user.isPlatformScope() && TenantContext.DEFAULT_TENANT_ID.equals(tid);
        Map<String, Object> userMap = new LinkedHashMap<>();
        userMap.put("uid", user.getUid());
        userMap.put("username", user.getUsername());
        userMap.put("display_name", user.getDisplayName());
        userMap.put("role", role.code());
        userMap.put("role_label", role.label());
        userMap.put("tenant_id", tid);
        userMap.put("platform_scope", platformScope);
        userMap.put("mfa_enabled", user.isMfaEnabled());
        userMap.put("must_change_password", user.isMustChangePassword());
        if (tenantRepo != null) {
            DataSourceRoutingContext.executeOnPrimary(
                    () -> TenantContext.runAsSystem(() -> tenantRepo.findById(tid))
            ).ifPresent(t -> {
                Map<String, Object> tm = new LinkedHashMap<>();
                tm.put("tenant_id", t.getTenantId());
                tm.put("tenant_code", t.getTenantCode());
                tm.put("tenant_name", t.getTenantName());
                tm.put("tenant_type", t.getTenantType());
                tm.put("brand_name", t.getBrandName());
                tm.put("brand_subtitle", t.getBrandSubtitle());
                tm.put("brand_primary_color", t.getBrandPrimaryColor());
                userMap.put("tenant", tm);
            });
        }
        return userMap;
    }

    public Map<String, Object> setupMfa(CryptoService.TokenClaims c) {
        HqAdminUser user = DataSourceRoutingContext.executeOnPrimary(() -> adminRepo.findById(c.uid()))
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "账号不存在"));
        String secret = totpService.generateSecret();
        if (!user.isMfaEnabled()) {
            redisMiddleware.storePendingMfaSecret(user.getUid(), secret);
        }
        String uri = totpService.buildOtpAuthUri(user.getUsername(), secret);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("mfa_enabled", user.isMfaEnabled());
        out.put("secret", secret);
        out.put("otpauth_uri", uri);
        out.put("issuer", "YQ Arena");
        out.put("period_seconds", 30);
        out.put("digits", 6);
        return out;
    }

    @Transactional
    public Map<String, Object> enableMfa(CryptoService.TokenClaims c, MfaEnableRequest body) {
        HqAdminUser user = adminRepo.findByUidForUpdate(c.uid())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "账号不存在"));
        if (user.isMfaEnabled()) {
            throw new BusinessException(ErrorCode.CONFLICT, "当前账号已启用双因素认证，如需更换密钥请先关闭现有 MFA");
        }
        Optional<String> pendingSecretOpt = redisMiddleware.getPendingMfaSecret(user.getUid());
        String providedSecret = body.secret() != null ? body.secret().trim().replace(" ", "").toUpperCase() : "";
        String secret;
        if (pendingSecretOpt.isPresent()) {
            secret = pendingSecretOpt.get().trim().toUpperCase();
            if (!providedSecret.isEmpty() && !MessageDigest.isEqual(
                    secret.getBytes(StandardCharsets.UTF_8),
                    providedSecret.getBytes(StandardCharsets.UTF_8))) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "MFA 密钥与服务端初始化会话不匹配，请重新获取绑定二维码");
            }
        } else {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "MFA 初始化会话不存在或已过期，请重新点击初始化绑定");
        }
        String cleanBase32 = secret.replace("=", "");
        if (cleanBase32.length() < 16 || !cleanBase32.matches("[A-Z2-7]+")) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "MFA 密钥格式无效或熵值不足（至少 16 位 Base32）");
        }
        OptionalLong matchedStep = totpService.verifyCodeAndReturnStep(secret, body.code());
        if (matchedStep.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "6 位动态口令校验失败，请确认认证器时间已同步");
        }
        if (!redisMiddleware.consumeTotpStep(user.getUid(), matchedStep.getAsLong())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "该动态口令已被使用，请等待认证器刷新下一个 6 位口令");
        }
        String now = auditChainService.nowIso();
        user.setMfaSecret(secret);
        user.setMfaEnabled(true);
        user.setMfaVerifiedAt(now);
        user.setUpdatedAt(now);
        adminRepo.save(user);
        redisMiddleware.clearPendingMfaSecret(user.getUid());
        auditChainService.logAudit(null, "总部平台", user.getUsername(), user.getRole(),
                "enable_mfa", "当前管理员账号已启用 TOTP 双因素认证（密钥密文存储）");
        return Map.of("ok", true, "mfa_enabled", true, "message", "双因素认证已开启，下次登录需输入 6 位动态口令");
    }

    @Transactional
    public Map<String, Object> disableMfa(CryptoService.TokenClaims c, MfaDisableRequest body) {
        HqAdminUser user = adminRepo.findByUidForUpdate(c.uid())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "账号不存在"));
        if (!cryptoService.verifyPassword(body.password(), user.getPasswordHash())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "当前登录密码不正确");
        }
        if (user.isMfaEnabled()) {
            OptionalLong matchedStep = totpService.verifyCodeAndReturnStep(user.getMfaSecret(), body.code());
            if (matchedStep.isEmpty()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "6 位动态口令校验失败");
            }
            if (!redisMiddleware.consumeTotpStep(user.getUid(), matchedStep.getAsLong())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "该动态口令已被使用，请等待认证器刷新下一个 6 位口令");
            }
        }
        user.setMfaEnabled(false);
        user.setMfaSecret(null);
        user.setMfaVerifiedAt(null);
        user.setUpdatedAt(auditChainService.nowIso());
        adminRepo.save(user);
        redisMiddleware.clearPendingMfaSecret(user.getUid());
        auditChainService.logAudit(null, "总部平台", user.getUsername(), user.getRole(),
                "disable_mfa", "当前管理员账号已关闭 TOTP 双因素认证");
        return Map.of("ok", true, "mfa_enabled", false, "message", "已关闭双因素认证");
    }

    @Transactional
    public Map<String, Object> changePassword(CryptoService.TokenClaims c, ChangePasswordRequest body) {
        if (body.newPassword().equals(body.oldPassword())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "新密码不能与当前密码相同");
        }
        enforcePasswordMinLength(body.newPassword(), "新密码");

        HqAdminUser user = adminRepo.findByUidForUpdate(c.uid())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "账号不存在"));
        if (!cryptoService.verifyPassword(body.oldPassword(), user.getPasswordHash())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "当前密码不正确");
        }
        String now = auditChainService.nowIso();
        user.setPasswordHash(cryptoService.hashPassword(body.newPassword()));
        user.setMustChangePassword(false);
        user.setTokenVersion(user.getTokenVersion() + 1L);
        user.setTokensInvalidBefore(now);
        user.setUpdatedAt(now);
        adminRepo.save(user);
        redisMiddleware.revokeAllUserSessions(user.getUid());
        auditChainService.logAudit(null, "总部平台", user.getUsername(), user.getRole(), "change_password", "修改总部管理员登录密码并注销全部在线会话");
        return Map.of("ok", true, "message", "密码修改成功，请重新登录");
    }

    public Map<String, Object> listAdminUsers() {
        List<Map<String, Object>> users = DataSourceRoutingContext.executeOnPrimary(adminRepo::findAll).stream()
                .filter(u -> TenantContext.matchesCurrentTenant(u.getTenantId()))
                .sorted(Comparator.comparing(HqAdminUser::getCreatedAt))
                .map(u -> {
                    HqRole r = HqRole.fromCode(u.getRole());
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("uid", u.getUid());
                    m.put("tenant_id", TenantScopeGuard.normalizeTenantId(u.getTenantId()));
                    m.put("platform_scope", u.isPlatformScope());
                    m.put("username", u.getUsername());
                    m.put("display_name", u.getDisplayName());
                    m.put("role", r.code());
                    m.put("role_label", r.label());
                    m.put("active", u.isActive());
                    m.put("mfa_enabled", u.isMfaEnabled());
                    m.put("created_at", u.getCreatedAt());
                    m.put("updated_at", u.getUpdatedAt());
                    return m;
                }).toList();
        return Map.of("ok", true, "users", users);
    }

    @Transactional
    public Map<String, Object> createAdminUser(CreateAdminUserRequest body, CryptoService.TokenClaims actor) {
        if (!HqRole.isValidCode(body.role())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "无效角色，仅支持 super_admin / license_manager / ops_operator / auditor");
        }
        enforcePasswordMinLength(body.password(), "初始密码");
        String targetTenantId = TenantContext.currentWriteTenantId();
        if (scopeGuard != null) {
            scopeGuard.assertQuotaForNewAdmin(targetTenantId);
        }
        String username = body.username().trim();
        if (TenantContext.runAsSystem(() -> adminRepo.findFirstByUsernameHashIn(cryptoService.blindIndexCandidates("admin_user", username))).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "管理员账号已存在：" + username);
        }
        HqRole role = HqRole.fromCode(body.role());
        String now = auditChainService.nowIso();
        HqAdminUser u = new HqAdminUser();
        u.setUid("hq_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        u.setTenantId(targetTenantId);
        u.setPlatformScope(TenantContext.DEFAULT_TENANT_ID.equals(targetTenantId)
                && HqRole.SUPER_ADMIN == role && TenantContext.isPlatformScope());
        u.setUsername(username);
        u.setDisplayName(body.displayName().trim());
        u.setRole(role.code());
        u.setPasswordHash(cryptoService.hashPassword(body.password()));
        u.setActive(true);
        u.setCreatedAt(now);
        u.setUpdatedAt(now);
        adminRepo.save(u);

        auditChainService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "create_admin_user", "新增总部管理员账号 " + username + "（角色：" + role.label() + "）");
        return Map.of("ok", true, "uid", u.getUid(), "tenant_id", targetTenantId, "role", role.code(), "role_label", role.label());
    }

    @Transactional
    public Map<String, Object> updateAdminUser(String uid, UpdateAdminUserRequest body, CryptoService.TokenClaims actor) {
        if (actor.uid().equals(uid) && Boolean.FALSE.equals(body.active())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不可停用当前登录的超级管理员账号");
        }
        String requestedNextRole = null;
        if (body.role() != null && !body.role().isBlank()) {
            if (!HqRole.isValidCode(body.role())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "无效角色类型");
            }
            requestedNextRole = HqRole.normalizeCode(body.role());
            if (actor.uid().equals(uid) && !HqRole.SUPER_ADMIN.code().equals(requestedNextRole)) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "不可降级当前登录的超级管理员自身角色");
            }
        }
        if (body.resetPassword() != null && !body.resetPassword().isBlank()) {
            enforcePasswordMinLength(body.resetPassword(), "重置密码");
        }

        // Acquire locks in deterministic uid ASC order BEFORE hydrating target into Hibernate L1 cache
        // so concurrent super_admin demotions/deactivations can never deadlock or overwrite stale fields.
        boolean mayReduceSuperAdmins = Boolean.FALSE.equals(body.active())
                || (requestedNextRole != null && !HqRole.SUPER_ADMIN.code().equals(requestedNextRole));
        List<HqAdminUser> activeSupers = mayReduceSuperAdmins
                ? adminRepo.findActiveByRoleForUpdate(HqRole.SUPER_ADMIN.code())
                : List.of();

        HqAdminUser u = activeSupers.stream()
                .filter(candidate -> uid.equals(candidate.getUid()))
                .findFirst()
                .orElseGet(() -> adminRepo.findByUidForUpdate(uid)
                        .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "管理员账号不存在")));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(u, "管理员账号");
        }

        String currentRole = HqRole.normalizeCode(u.getRole());
        String nextRole = requestedNextRole != null ? requestedNextRole : currentRole;
        boolean nextActive = body.active() != null ? body.active() : u.isActive();
        boolean losingSuperAdmin = u.isActive()
                && HqRole.SUPER_ADMIN.code().equals(currentRole)
                && (!nextActive || !HqRole.SUPER_ADMIN.code().equals(nextRole));
        if (losingSuperAdmin && activeSupers.size() <= 1) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "系统至少需要保留一名启用状态的超级管理员，禁止停用或降级最后一位超级管理员");
        }

        boolean shouldRevokeSessions = false;
        if (body.displayName() != null && !body.displayName().isBlank()) {
            u.setDisplayName(body.displayName().trim());
        }
        if (!nextRole.equals(currentRole)) {
            u.setRole(nextRole);
            shouldRevokeSessions = true;
        }
        if (body.active() != null && body.active() != u.isActive()) {
            u.setActive(body.active());
            if (!body.active()) {
                shouldRevokeSessions = true;
            }
        }
        boolean passwordReset = false;
        if (body.resetPassword() != null && !body.resetPassword().isBlank()) {
            u.setPasswordHash(cryptoService.hashPassword(body.resetPassword()));
            u.setFailedAttempts(0);
            u.setLockedUntil(null);
            shouldRevokeSessions = true;
            passwordReset = true;
        }
        String now = auditChainService.nowIso();
        if (shouldRevokeSessions) {
            u.setTokenVersion(u.getTokenVersion() + 1L);
            u.setTokensInvalidBefore(now);
        }
        u.setUpdatedAt(now);
        adminRepo.save(u);
        if (shouldRevokeSessions) {
            redisMiddleware.revokeAllUserSessions(u.getUid());
        }
        if (passwordReset && u.getUsername() != null && !u.getUsername().isBlank()) {
            String userHash = cryptoService.blindIndex("admin_user", u.getUsername());
            if (userHash != null && !userHash.isBlank()) {
                redisMiddleware.clearLoginFailures(userHash);
            }
        }
        auditChainService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "update_admin_user", "更新总部管理员 " + u.getUsername() + "（角色：" + u.getRole() + "，状态：" + (u.isActive() ? "启用" : "停用") + "）");
        return Map.of("ok", true);
    }

    private void enforcePasswordMinLength(String password, String fieldLabel) {
        int minLen = seedDemo ? 6 : 12;
        if (password == null || password.length() < minLen || password.length() > 128) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    fieldLabel + "长度须为 " + minLen + "-128 位" + (seedDemo ? "" : "（生产环境强口令要求）"));
        }
    }

    private static boolean isTokenRevokedByVersionOrWatermark(CryptoService.TokenClaims claims, HqAdminUser user) {
        if (claims.tokenVersion() != null) {
            return claims.tokenVersion().longValue() != user.getTokenVersion();
        }
        if (user.getTokenVersion() > 0L) {
            return true;
        }
        String cutoffRaw = user.getTokensInvalidBefore();
        if (cutoffRaw == null || cutoffRaw.isBlank()) {
            return false;
        }
        try {
            Instant cutoff = Instant.parse(cutoffRaw);
            Instant iat = claims.issuedAt();
            return iat == null || iat.isBefore(cutoff);
        } catch (Exception e) {
            return true;
        }
    }
}
