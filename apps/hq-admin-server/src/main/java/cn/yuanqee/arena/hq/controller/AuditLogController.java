package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.util.StringSupport;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.util.Map;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "安全审计与哈希链校验", description = "分页安全审计日志检索、SHA-256 防篡改链游标流式核验与流式 CSV 导出")
public class AuditLogController {

    private final AuditChainService auditChainService;

    public AuditLogController(AuditChainService auditChainService) {
        this.auditChainService = auditChainService;
    }

    @GetMapping("/audit-logs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页检索全局安全审计日志")
    public Map<String, Object> listAuditLogs(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "100") int size
    ) {
        return auditChainService.listAuditLogs(orgId, q, page, size);
    }

    @GetMapping("/audit-logs/verify-chain")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "游标分段流式校验安全审计日志 SHA-256 防篡改哈希链完整性")
    public Map<String, Object> verifyAuditChain() {
        return auditChainService.verifyAuditChain();
    }

    @GetMapping("/audit-logs/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "流式分页导出全平台安全审计日志 CSV（最高 50,000 行）")
    public void exportAuditLogsCsv(
            @RequestParam(required = false, defaultValue = "50000") int limit,
            HttpServletResponse response
    ) throws IOException {
        response.setStatus(HttpServletResponse.SC_OK);
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition("yq_hq_audit_logs.csv"));
        response.setHeader(HttpHeaders.CONTENT_TYPE, "text/csv; charset=utf-8");
        auditChainService.writeAuditLogsCsv(response.getOutputStream(), limit);
    }
}
