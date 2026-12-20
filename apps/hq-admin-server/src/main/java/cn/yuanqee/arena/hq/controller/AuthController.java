package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/v1")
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
            @Value("${yq.hq.version:2.2.0}") String version,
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
    public Map<String, Object> health() {
        Map<String, Object> redisTel = redisMiddleware.getTelemetry();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ok", true);
        m.put("service", "yq-hq-admin-server");
        m.put("framework", "Spring Boot 3.4 / Java 21 / Gradle / Encrypted PostgreSQL / Redis 7");
        m.put("version", version);
        m.put("demo_mode", seedDemo);
        m.put("redis_connected", redisTel.get("connected"));
        m.put("redis_version", redisTel.get("redis_version"));
        m.put("timestamp", Instant.now().toString());
        return m;
    }

    @GetMapping("/public-key")
    public Map<String, Object> publicKey() {
        return Map.of("ok", true, "algorithm", "Ed25519", "public_key_pem", cryptoService.getPublicKeyPem());
    }

    @PostMapping("/auth/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody Map<String, String> body) {
        String username = body.getOrDefault("username", "").trim();
        String password = body.getOrDefault("password", "");
        if (username.isEmpty() || password.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "请输入管理员账号与密码"));
        }

        String usernameHash = cryptoService.blindIndex("admin_user", username);
        long redisLockSec = redisMiddleware.getLoginLockRemainingSeconds(usernameHash);
        if (redisLockSec > 0) {
            return ResponseEntity.status(423).body(Map.of(
                    "ok", false,
                    "message", "密码连续输错次数过多，请 " + redisLockSec + " 秒后再试"
            ));
        }

        Optional<HqAdminUser> opt = adminRepo.findByUsernameHash(usernameHash);
        if (opt.isEmpty() || !opt.get().isActive()) {
            redisMiddleware.recordLoginFailure(usernameHash);
            return ResponseEntity.status(401).body(Map.of("ok", false, "message", "账号不存在或已停用"));
        }
        HqAdminUser user = opt.get();

        if (user.getLockedUntil() != null) {
            try {
                if (Instant.parse(user.getLockedUntil()).isAfter(Instant.now())) {
                    return ResponseEntity.status(423).body(Map.of("ok", false, "message", "密码连续输错次数过多，请 5 分钟后再试"));
                }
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
            platformService.logAudit(null, "总部平台", username, "hq_admin", "login_failed", "登录失败（第 " + fails + " 次）");
            return ResponseEntity.status(401).body(Map.of("ok", false, "message", "账号或密码错误"));
        }

        user.setFailedAttempts(0);
        user.setLockedUntil(null);
        user.setUpdatedAt(platformService.nowIso());
        adminRepo.save(user);
        redisMiddleware.clearLoginFailures(usernameHash);

        String token = cryptoService.issueToken(user.getUid(), user.getUsername(), user.getDisplayName(), user.getRole());
        redisMiddleware.registerSession(token, user.getUid(), user.getUsername());
        platformService.logAudit(null, "总部平台", user.getUsername(), user.getRole(), "login", "登录总部多单位授权管理后台");

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("token", token);
        resp.put("user", Map.of(
                "uid", user.getUid(),
                "username", user.getUsername(),
                "display_name", user.getDisplayName(),
                "role", user.getRole()
        ));
        return ResponseEntity.ok(resp);
    }

    @PostMapping("/auth/logout")
    public Map<String, Object> logout(HttpServletRequest req) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String token = (String) req.getAttribute(AuthInterceptor.ATTR_TOKEN);
        redisMiddleware.revokeSession(token, c.uid());
        platformService.logAudit(null, "总部平台", c.username(), c.role(), "logout", "安全退出总部管理后台并即时注销 Redis 会话");
        return Map.of("ok", true, "message", "已安全退出登录");
    }

    @GetMapping("/auth/me")
    public Map<String, Object> me(HttpServletRequest req) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        return Map.of(
                "ok", true,
                "user", Map.of(
                        "uid", c.uid(),
                        "username", c.username(),
                        "display_name", c.displayName(),
                        "role", c.role()
                ),
                "version", version
        );
    }

    @PostMapping("/auth/change-password")
    public ResponseEntity<Map<String, Object>> changePassword(
            HttpServletRequest req,
            @RequestBody Map<String, String> body
    ) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String oldPwd = body.getOrDefault("old_password", "");
        String newPwd = body.getOrDefault("new_password", "");
        if (newPwd.length() < 6) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "新密码至少需要 6 位"));
        }
        HqAdminUser user = adminRepo.findByUsernameHash(cryptoService.blindIndex("admin_user", c.username())).orElse(null);
        if (user == null || !cryptoService.verifyPassword(oldPwd, user.getPasswordHash())) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "当前密码不正确"));
        }
        user.setPasswordHash(cryptoService.hashPassword(newPwd));
        user.setUpdatedAt(platformService.nowIso());
        adminRepo.save(user);
        redisMiddleware.revokeAllUserSessions(user.getUid());
        platformService.logAudit(null, "总部平台", user.getUsername(), user.getRole(), "change_password", "修改总部管理员登录密码并注销全部在线会话");
        return ResponseEntity.ok(Map.of("ok", true, "message", "密码修改成功，请重新登录"));
    }
}
