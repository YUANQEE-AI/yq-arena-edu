package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.exception.ErrorCode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Tiered Bucket4j HTTP rate-limit filter placed immediately after TraceIdFilter.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 5)
public class RateLimitFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(RateLimitFilter.class);

    private final RateLimitService rateLimitService;
    private final ClientIpResolver clientIpResolver;
    private final ObjectMapper objectMapper;

    public RateLimitFilter(
            RateLimitService rateLimitService,
            ClientIpResolver clientIpResolver,
            ObjectMapper objectMapper
    ) {
        this.rateLimitService = rateLimitService;
        this.clientIpResolver = clientIpResolver;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            filterChain.doFilter(request, response);
            return;
        }

        RateLimitService.Tier tier = classifyTier(request);
        if (tier == null) {
            filterChain.doFilter(request, response);
            return;
        }

        String clientIp = clientIpResolver.resolve(request);
        RateLimitService.RateLimitResult res = rateLimitService.tryConsume(tier, clientIp);

        response.setHeader("X-Rate-Limit-Remaining", String.valueOf(res.remainingTokens()));
        response.setHeader("X-Rate-Limit-Policy", tier.name().toLowerCase() + ";limit=" + rateLimitService.limitFor(tier) + ";w=60");

        if (!res.allowed()) {
            String traceId = TraceIdFilter.currentTraceId(request);
            log.warn("Rate limit triggered [tier={}, ip={}, uri={}, retryAfter={}s, traceId={}]",
                    tier, clientIp, request.getRequestURI(), res.retryAfterSeconds(), traceId);
            response.setStatus(ErrorCode.RATE_LIMITED.status().value());
            response.setHeader("Retry-After", String.valueOf(res.retryAfterSeconds()));
            response.setHeader("X-Rate-Limit-Retry-After-Seconds", String.valueOf(res.retryAfterSeconds()));
            response.setContentType(MediaType.APPLICATION_JSON_VALUE + ";charset=UTF-8");

            Map<String, Object> body = new LinkedHashMap<>();
            body.put("ok", false);
            body.put("code", ErrorCode.RATE_LIMITED.code());
            body.put("message", "请求过于频繁，请 " + res.retryAfterSeconds() + " 秒后再试");
            body.put("retry_after_seconds", res.retryAfterSeconds());
            body.put("trace_id", traceId);
            body.put("timestamp", Instant.now().toString());
            response.getWriter().write(objectMapper.writeValueAsString(body));
            return;
        }

        filterChain.doFilter(request, response);
    }

    public RateLimitService.Tier classifyTier(HttpServletRequest req) {
        String apiPath = RequestPathSupport.extractApiV1Path(req);
        if (apiPath == null) return null;

        // Apply tiered limits to public self-service license application & school online endpoints
        if (apiPath.equals("/api/v1/online/license-apply")) {
            return RateLimitService.Tier.AUTH;
        }
        if (apiPath.equals("/api/v1/online/license-apply/status")) {
            return RateLimitService.Tier.API_GENERAL;
        }
        if (apiPath.startsWith("/api/v1/online/")
                || apiPath.startsWith("/api/v1/payments/webhooks/")) {
            return RateLimitService.Tier.DEVICE_ONLINE;
        }
        // Exempt lightweight health probes & public key endpoint
        if (apiPath.equals("/api/v1/health")
                || apiPath.equals("/api/v1/public-key")) {
            return null;
        }
        if (apiPath.equals("/api/v1/auth/login")
                || apiPath.equals("/api/v1/auth/refresh")
                || apiPath.equals("/api/v1/auth/mfa/enable")
                || apiPath.equals("/api/v1/auth/mfa/disable")
                || apiPath.equals("/api/v1/auth/change-password")) {
            return RateLimitService.Tier.AUTH;
        }
        if (apiPath.endsWith("/export")
                || apiPath.endsWith("/export-xlsx")
                || apiPath.endsWith("/download")
                || apiPath.equals("/api/v1/audit-logs/verify-chain")
                || apiPath.equals("/api/v1/vault/rotate-encryption")
                || apiPath.equals("/api/v1/vault/migrate-storage")) {
            return RateLimitService.Tier.HEAVY;
        }
        return RateLimitService.Tier.API_GENERAL;
    }
}
