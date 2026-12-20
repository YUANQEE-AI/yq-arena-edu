package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.service.SystemMonitoringService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/monitor")
@Tag(name = "系统与服务监控大屏", description = "实时聚合 Spring Boot/JVM、PostgreSQL 16、Redis 7、API 流量与全国校端心跳状态")
public class MonitoringController {

    private final SystemMonitoringService monitoringService;

    public MonitoringController(SystemMonitoringService monitoringService) {
        this.monitoringService = monitoringService;
    }

    @GetMapping("/snapshot")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取全系统与服务实时监控大屏快照（含历史时序曲线与智能告警）")
    public Map<String, Object> snapshot() {
        return monitoringService.buildSnapshot();
    }
}
