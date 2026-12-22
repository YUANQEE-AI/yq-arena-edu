package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.config.ResilienceConfig;
import cn.yuanqee.arena.hq.config.ShedLockConfig;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.security.RateLimitService;
import cn.yuanqee.arena.hq.security.TraceIdFilter;
import cn.yuanqee.arena.hq.service.AlertDispatchService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.LocalL1CacheService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.service.SystemMonitoringService;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/monitor")
@Tag(name = "系统与服务监控大屏", description = "实时聚合 JVM、PostgreSQL 16、Redis 7、限流/幂等防护、ShedLock/Outbox 告警队列与全国校端心跳状态")
public class MonitoringController {

    private final SystemMonitoringService monitoringService;
    private final AlertDispatchService alertDispatchService;
    private final RateLimitService rateLimitService;
    private final RedisMiddlewareService redisMiddleware;
    private final ShedLockConfig shedLockConfig;
    private final ResilienceConfig resilienceConfig;
    private final CircuitBreakerRegistry circuitBreakerRegistry;
    private final BulkheadRegistry bulkheadRegistry;
    private final LocalL1CacheService localL1Cache;
    private final TraceIdFilter traceIdFilter;
    private final EncryptedFileVaultService fileVault;

    public MonitoringController(
            SystemMonitoringService monitoringService,
            AlertDispatchService alertDispatchService,
            RateLimitService rateLimitService,
            RedisMiddlewareService redisMiddleware,
            ShedLockConfig shedLockConfig,
            ResilienceConfig resilienceConfig,
            CircuitBreakerRegistry circuitBreakerRegistry,
            BulkheadRegistry bulkheadRegistry,
            LocalL1CacheService localL1Cache,
            TraceIdFilter traceIdFilter,
            EncryptedFileVaultService fileVault
    ) {
        this.monitoringService = monitoringService;
        this.alertDispatchService = alertDispatchService;
        this.rateLimitService = rateLimitService;
        this.redisMiddleware = redisMiddleware;
        this.shedLockConfig = shedLockConfig;
        this.resilienceConfig = resilienceConfig;
        this.circuitBreakerRegistry = circuitBreakerRegistry;
        this.bulkheadRegistry = bulkheadRegistry;
        this.localL1Cache = localL1Cache;
        this.traceIdFilter = traceIdFilter;
        this.fileVault = fileVault;
    }

    @GetMapping("/snapshot")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取全系统与服务实时监控大屏快照（含历史时序曲线、限流/幂等、ShedLock 与 Outbox 告警队列）")
    public Map<String, Object> snapshot() {
        Map<String, Object> out = new LinkedHashMap<>(monitoringService.buildSnapshot());
        out.put("rate_limit", rateLimitService.getTelemetry());
        out.put("idempotency", Map.of("blocked_total", redisMiddleware.getIdempotencyBlockedCount()));
        out.put("scheduler_lock", shedLockConfig.getTelemetry());
        out.put("alert_dispatch", alertDispatchService.getStatus());
        out.put("resilience", resilienceConfig.getTelemetry(circuitBreakerRegistry, bulkheadRegistry));
        out.put("l1_cache", localL1Cache.getTelemetry());
        out.put("tracing", traceIdFilter.getTracingTelemetry());
        out.put("vault_storage", fileVault.getStorageTelemetry());
        return out;
    }

    @PostMapping("/alerts/test")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Idempotent(prefix = "test_alert", ttlSeconds = 5, message = "告警测试刚已触发，请稍后再试")
    @AuditAction(action = "test_alert_dispatch", summary = "触发监控告警推送通道测试", persistToDb = true)
    @Operation(summary = "测试异步告警推送通道（写入持久化 Outbox 队列并执行投递或演练）")
    public Map<String, Object> testAlertChannel(HttpServletRequest req) {
        CryptoService.TokenClaims actor = AuthRequestContext.currentClaims(req);
        Map<String, Object> record = alertDispatchService.dispatchManualTest(actor.username());
        return Map.of(
                "ok", true,
                "dispatch", record,
                "status", alertDispatchService.getStatus()
        );
    }

    @PostMapping("/outbox/{eventId}/retry")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Idempotent(prefix = "retry_outbox", ttlSeconds = 5, message = "重试请求已提交，请稍候")
    @AuditAction(action = "retry_outbox_event", summary = "手动重试持久化 Outbox 异步告警事件", persistToDb = true)
    @Operation(summary = "手动重放/重试指定 Outbox 告警事件（含死信恢复）")
    public Map<String, Object> retryOutbox(@PathVariable String eventId) {
        Map<String, Object> record = alertDispatchService.retryOutboxEvent(eventId);
        return Map.of("ok", true, "dispatch", record, "status", alertDispatchService.getStatus());
    }
}
