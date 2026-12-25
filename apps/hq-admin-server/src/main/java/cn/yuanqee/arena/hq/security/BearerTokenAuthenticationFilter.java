package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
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
    private final ObjectMapper objectMapper;

    public BearerTokenAuthenticationFilter(
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            HqAdminUserRepository adminUserRepository,
            ObjectMapper objectMapper
    ) {
        this.cryptoService = cryptoService;
        this.redisMiddleware = redisMiddleware;
        this.adminUserRepository = adminUserRepository;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String token = extractToken(request);
        if (token != null && SecurityContextHolder.getContext().getAuthentication() == null) {
            Optional<CryptoService.TokenClaims> claimsOpt = cryptoService.verifyToken(token);
            if (claimsOpt.isPresent() && redisMiddleware.isSessionActive(token)) {
                CryptoService.TokenClaims claims = claimsOpt.get();
                Optional<HqAdminUser> userOpt = DataSourceRoutingContext.executeOnPrimary(
                        () -> adminUserRepository.findById(claims.uid())
                );
                if (userOpt.isPresent()) {
                    HqAdminUser user = userOpt.get();
                    if (user.isActive() && !isRevokedByTokenVersionOrWatermark(claims, user)) {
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
        res.setStatus(ErrorCode.PASSWORD_CHANGE_REQUIRED.status().value());
        res.setContentType(MediaType.APPLICATION_JSON_VALUE + ";charset=UTF-8");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", false);
        body.put("code", ErrorCode.PASSWORD_CHANGE_REQUIRED.code());
        body.put("message", "当前账号需先修改初始密码后方可继续操作，请调用 /api/v1/auth/change-password");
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
