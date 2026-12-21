package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.security.RateLimitService;
import cn.yuanqee.arena.hq.service.AlertDispatchService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.service.SystemMonitoringService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/monitor")
@Tag(name = "系统与服务监控大屏", description = "实时聚合 JVM、PostgreSQL 16、Redis 7、限流/幂等防护、告警推送与全国校端心跳状态")
public class MonitoringController {

    private final SystemMonitoringService monitoringService;
    private final AlertDispatchService alertDispatchService;
    private final RateLimitService rateLimitService;
    private final RedisMiddlewareService redisMiddleware;

    public MonitoringController(
            SystemMonitoringService monitoringService,
            AlertDispatchService alertDispatchService,
            RateLimitService rateLimitService,
            RedisMiddlewareService redisMiddleware
    ) {
        this.monitoringService = monitoringService;
        this.alertDispatchService = alertDispatchService;
        this.rateLimitService = rateLimitService;
        this.redisMiddleware = redisMiddleware;
    }

    @GetMapping("/snapshot")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取全系统与服务实时监控大屏快照（含历史时序曲线、限流/幂等遥测与告警状态）")
    public Map<String, Object> snapshot() {
        Map<String, Object> out = new LinkedHashMap<>(monitoringService.buildSnapshot());
        out.put("rate_limit", rateLimitService.getTelemetry());
        out.put("idempotency", Map.of("blocked_total", redisMiddleware.getIdempotencyBlockedCount()));
        out.put("alert_dispatch", alertDispatchService.getStatus());
        return out;
    }

    @PostMapping("/alerts/test")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Idempotent(prefix = "test_alert", ttlSeconds = 5, message = "告警测试刚已触发，请稍后再试")
    @AuditAction(action = "test_alert_dispatch", summary = "触发监控告警推送通道测试", persistToDb = true)
    @Operation(summary = "测试异步告警推送通道（Webhook / 邮件，未配置外部通道时自动演练记录）")
    public Map<String, Object> testAlertChannel(HttpServletRequest req) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Map<String, Object> record = alertDispatchService.dispatchManualTest(actor.username());
        return Map.of(
                "ok", true,
                "dispatch", record,
                "status", alertDispatchService.getStatus()
        );
    }
}
