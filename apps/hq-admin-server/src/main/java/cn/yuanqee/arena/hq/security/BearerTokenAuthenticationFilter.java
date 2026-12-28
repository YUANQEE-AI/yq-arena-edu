package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Stateless Spring Security 6 Bearer token authentication filter backed by:
 *  - HMAC token signature & expiry verification
 *  - Redis session store check
 *  - Primary DB user status, cryptographic tokensInvalidBefore watermark, and must_change_password gate
 */
public class BearerTokenAuthenticationFilter extends OncePerRequestFilter {

    private static final Set<String> ALLOWED_WHEN_PASSWORD_CHANGE_REQUIRED = Set.of(
            "/api/v1/auth/me",
            "/api/v1/auth/logout",
            "/api/v1/auth/logout-all",
            "/api/v1/auth/change-password",
            "/api/v1/auth/login",
            "/api/v1/auth/refresh",
            "/api/v1/health",
            "/api/v1/public-key"
    );

    private final CryptoService cryptoService;
    private final RedisMiddlewareService redisMiddleware;
    private final HqAdminUserRepository adminUserRepository;
    private final TenantRepository tenantRepository;
    private final ObjectMapper objectMapper;

    public BearerTokenAuthenticationFilter(
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            HqAdminUserRepository adminUserRepository,
            TenantRepository tenantRepository,
            ObjectMapper objectMapper
    ) {
        this.cryptoService = cryptoService;
        this.redisMiddleware = redisMiddleware;
        this.adminUserRepository = adminUserRepository;
        this.tenantRepository = tenantRepository;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        try {
            String token = extractToken(request);
            if (token != null && SecurityContextHolder.getContext().getAuthentication() == null) {
                Optional<CryptoService.TokenClaims> claimsOpt = cryptoService.verifyToken(token);
                if (claimsOpt.isPresent() && redisMiddleware.isSessionActive(token)) {
                    CryptoService.TokenClaims claims = claimsOpt.get();
                    Optional<HqAdminUser> userOpt = DataSourceRoutingContext.executeOnPrimary(
                            () -> TenantContext.runAsSystem(() -> adminUserRepository.findById(claims.uid()))
                    );
                    if (userOpt.isPresent()) {
                        HqAdminUser user = userOpt.get();
                        if (user.isActive() && !isRevokedByTokenVersionOrWatermark(claims, user)) {
                            String homeTenantId = TenantScopeGuard.normalizeTenantId(user.getTenantId());
                            boolean platformScope = user.isPlatformScope() && TenantContext.DEFAULT_TENANT_ID.equals(homeTenantId);

                            // Enforce tenant active check for non-platform users
                            if (!platformScope && tenantRepository != null) {
                                Optional<Tenant> homeTenantOpt = DataSourceRoutingContext.executeOnPrimary(
                                        () -> TenantContext.runAsSystem(() -> tenantRepository.findById(homeTenantId))
                                );
                                if (homeTenantOpt.isPresent() && !"active".equalsIgnoreCase(homeTenantOpt.get().getStatus())) {
                                    writeJsonError(request, response, HttpServletResponse.SC_FORBIDDEN,
                                            "TENANT_SUSPENDED", "所属租户已被暂停服务，请联系平台管理员");
                                    return;
                                }
                            }

                            // Resolve active tenant context from optional X-Tenant-Id header
                            String requestedTenant = request.getHeader(TenantContext.HEADER_TENANT_ID);
                            String activeTenantId = homeTenantId;
                            if (requestedTenant != null && !requestedTenant.isBlank()) {
                                String trimmedReq = requestedTenant.trim();
                                if (platformScope) {
                                    if ("all".equalsIgnoreCase(trimmedReq) || "*".equals(trimmedReq)
                                            || TenantContext.GLOBAL_ALL_TENANTS.equals(trimmedReq)) {
                                        activeTenantId = TenantContext.GLOBAL_ALL_TENANTS;
                                    } else {
                                        if (tenantRepository != null && !TenantContext.DEFAULT_TENANT_ID.equals(trimmedReq)) {
                                            boolean exists = DataSourceRoutingContext.executeOnPrimary(
                                                    () -> TenantContext.runAsSystem(() -> tenantRepository.existsById(trimmedReq))
                                            );
                                            if (!exists) {
                                                writeJsonError(request, response, HttpServletResponse.SC_NOT_FOUND,
                                                        "TENANT_NOT_FOUND", "目标切换租户不存在：" + trimmedReq);
                                                return;
                                            }
                                        }
                                        activeTenantId = trimmedReq;
                                    }
                                } else if (!homeTenantId.equals(trimmedReq)) {
                                    writeJsonError(request, response, HttpServletResponse.SC_FORBIDDEN,
                                            "CROSS_TENANT_FORBIDDEN", "跨租户越权拦截：当前账号仅限访问所属租户数据");
                                    return;
                                }
                            }

                            TenantContext.set(activeTenantId, homeTenantId, platformScope);

                            String effectiveRole = HqRole.normalizeCode(user.getRole());
                            CryptoService.TokenClaims effectiveClaims = new CryptoService.TokenClaims(
                                    claims.uid(), claims.username(), claims.displayName(), effectiveRole,
                                    claims.issuedAt(), claims.tokenVersion()
                            );
                            String authority = HqRole.authorityOf(effectiveRole);
                            UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                                    effectiveClaims,
                                    token,
                                    List.of(new SimpleGrantedAuthority(authority))
                            );
                            SecurityContextHolder.getContext().setAuthentication(auth);
                            request.setAttribute(AuthRequestContext.ATTR_CLAIMS, effectiveClaims);
                            request.setAttribute(AuthRequestContext.ATTR_TOKEN, token);

                            if (user.isMustChangePassword() && isBlockedWhilePasswordChangeRequired(request)) {
                                writePasswordChangeRequired(request, response);
                                return;
                            }
                        }
                    }
                }
            }
            filterChain.doFilter(request, response);
        } finally {
            TenantContext.clear();
        }
    }

    private boolean isRevokedByTokenVersionOrWatermark(CryptoService.TokenClaims claims, HqAdminUser user) {
        if (claims.tokenVersion() != null) {
            return claims.tokenVersion().longValue() != user.getTokenVersion();
        }
        // Pre-V9 legacy versionless token (tv == null): reject unconditionally once token_version > 0
        // regardless of wall-clock tokensInvalidBefore NTP skew.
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

    private boolean isBlockedWhilePasswordChangeRequired(HttpServletRequest req) {
        String path = RequestPathSupport.normalizeApplicationPath(req);
        if (path.isEmpty()) return false;
        if (ALLOWED_WHEN_PASSWORD_CHANGE_REQUIRED.contains(path)) {
            return false;
        }
        if (path.startsWith("/api/v1/online/") || path.equals("/actuator/health") || path.startsWith("/actuator/health/")) {
            return false;
        }
        return path.startsWith("/api/v1/")
                || path.startsWith("/actuator/")
                || path.startsWith("/v3/api-docs")
                || path.startsWith("/swagger-ui");
    }

    private void writePasswordChangeRequired(HttpServletRequest req, HttpServletResponse res) throws IOException {
        writeJsonError(req, res, ErrorCode.PASSWORD_CHANGE_REQUIRED.status().value(),
                ErrorCode.PASSWORD_CHANGE_REQUIRED.code(),
                "当前账号需先修改初始密码后方可继续操作，请调用 /api/v1/auth/change-password");
    }

    private void writeJsonError(
            HttpServletRequest req,
            HttpServletResponse res,
            int status,
            String code,
            String message
    ) throws IOException {
        res.setStatus(status);
        res.setContentType(MediaType.APPLICATION_JSON_VALUE + ";charset=UTF-8");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", false);
        body.put("code", code);
        body.put("message", message);
        body.put("trace_id", TraceIdFilter.currentTraceId(req));
        body.put("timestamp", Instant.now().toString());
        res.getWriter().write(objectMapper.writeValueAsString(body));
    }

    private String extractToken(HttpServletRequest request) {
        String auth = request.getHeader("Authorization");
        if (auth != null && auth.startsWith("Bearer ")) {
            String token = auth.substring(7).trim();
            return token.isEmpty() ? null : token;
        }
        return null;
    }
}
