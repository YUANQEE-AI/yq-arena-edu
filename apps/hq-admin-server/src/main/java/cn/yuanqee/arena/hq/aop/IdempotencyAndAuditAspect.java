package cn.yuanqee.arena.hq.aop;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.security.TraceIdFilter;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * Enterprise Spring AOP aspect providing:
 *  1. Distributed Redis-backed idempotency protection (@Idempotent)
 *  2. Declarative structured audit logging with latency & TraceId (@AuditAction)
 */
@Aspect
@Component
@Order(10)
public class IdempotencyAndAuditAspect {

    private static final Logger log = LoggerFactory.getLogger(IdempotencyAndAuditAspect.class);
    public static final String HEADER_IDEMPOTENCY_KEY = "Idempotency-Key";

    private final RedisMiddlewareService redisMiddleware;
    private final HqPlatformService platformService;
    private final ObjectMapper objectMapper;

    public IdempotencyAndAuditAspect(
            RedisMiddlewareService redisMiddleware,
            HqPlatformService platformService,
            ObjectMapper objectMapper
    ) {
        this.redisMiddleware = redisMiddleware;
        this.platformService = platformService;
        this.objectMapper = objectMapper;
    }

    @Around("@annotation(idempotent)")
    public Object guardIdempotency(ProceedingJoinPoint pjp, Idempotent idempotent) throws Throwable {
        HttpServletRequest req = currentRequest();
        if (req == null) {
            return pjp.proceed();
        }

        CryptoService.TokenClaims claims = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String actorKey = claims != null ? claims.uid() : resolveClientIp(req);
        String explicitKey = req.getHeader(HEADER_IDEMPOTENCY_KEY);

        String lockKey;
        if (explicitKey != null && !explicitKey.isBlank()) {
            String sanitized = explicitKey.trim();
            if (sanitized.length() > 128) sanitized = sanitized.substring(0, 128);
            lockKey = idempotent.prefix() + ":" + actorKey + ":hdr:" + sanitized;
        } else {
            String argsDigest = digestPayloadArgs(pjp.getArgs());
            lockKey = idempotent.prefix() + ":" + actorKey + ":fp:" + req.getMethod() + ":" + req.getRequestURI() + ":" + argsDigest;
        }

        boolean acquired = redisMiddleware.acquireIdempotencyLock(lockKey, Duration.ofSeconds(Math.max(1, idempotent.ttlSeconds())));
        if (!acquired) {
            log.warn("Idempotency blocked duplicate request [prefix={}, actor={}, uri={}, traceId={}]",
                    idempotent.prefix(), actorKey, req.getRequestURI(), TraceIdFilter.currentTraceId(req));
            throw new BusinessException(ErrorCode.DUPLICATE_REQUEST, idempotent.message());
        }

        try {
            return pjp.proceed();
        } catch (Throwable ex) {
            // Release lock on failure so legitimate retries after errors are not blocked
            redisMiddleware.releaseIdempotencyLock(lockKey);
            throw ex;
        }
    }

    @Around("@annotation(auditAction)")
    public Object auditOperation(ProceedingJoinPoint pjp, AuditAction auditAction) throws Throwable {
        HttpServletRequest req = currentRequest();
        CryptoService.TokenClaims claims = req != null
                ? (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS)
                : null;
        String actor = claims != null ? claims.username() : "anonymous";
        String role = claims != null ? claims.role() : "unknown";
        String uri = req != null ? req.getRequestURI() : pjp.getSignature().toShortString();
        String traceId = TraceIdFilter.currentTraceId(req);

        long startMs = System.currentTimeMillis();
        String outcome = "SUCCESS";
        String errMsg = null;
        try {
            return pjp.proceed();
        } catch (Throwable ex) {
            outcome = "FAILED";
            errMsg = ex.getMessage();
            throw ex;
        } finally {
            long costMs = Math.max(0, System.currentTimeMillis() - startMs);
            log.info("AUDIT action={} actor={} role={} uri={} outcome={} costMs={} traceId={}{}",
                    auditAction.action(), actor, role, uri, outcome, costMs, traceId,
                    errMsg != null ? " err=" + errMsg : "");

            if (auditAction.persistToDb() && "SUCCESS".equals(outcome)) {
                String detail = auditAction.summary().isBlank()
                        ? auditAction.action() + " (" + uri + ", " + costMs + "ms)"
                        : auditAction.summary() + "（耗时 " + costMs + "ms）";
                try {
                    platformService.logAudit(null, "总部平台", actor, role, auditAction.action(), detail);
                } catch (Exception ignored) {
                }
            }
        }
    }

    private String digestPayloadArgs(Object[] args) {
        if (args == null || args.length == 0) return "empty";
        List<Object> serializable = new ArrayList<>();
        for (Object arg : args) {
            if (arg == null) continue;
            if (arg instanceof HttpServletRequest || arg instanceof HttpServletResponse) continue;
            serializable.add(arg);
        }
        try {
            byte[] json = objectMapper.writeValueAsBytes(serializable);
            return DbEncryptionEngine.sha256Hex(json);
        } catch (Exception e) {
            return String.valueOf(serializable.hashCode());
        }
    }

    private static HttpServletRequest currentRequest() {
        var attrs = RequestContextHolder.getRequestAttributes();
        if (attrs instanceof ServletRequestAttributes sra) {
            return sra.getRequest();
        }
        return null;
    }

    private static String resolveClientIp(HttpServletRequest req) {
        String realIp = req.getHeader("X-Real-IP");
        if (realIp != null && !realIp.isBlank()) return realIp.trim();
        String fwd = req.getHeader("X-Forwarded-For");
        if (fwd != null && !fwd.isBlank()) return fwd.split(",")[0].trim();
        return req.getRemoteAddr() != null ? req.getRemoteAddr() : "unknown";
    }
}
