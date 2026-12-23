package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.analytics.AnalyticsDtos.AnalyticsFilterRequest;
import cn.yuanqee.arena.hq.analytics.AnalyticsDtos.OrgDynamicQueryRequest;
import cn.yuanqee.arena.hq.analytics.AnalyticsExportService;
import cn.yuanqee.arena.hq.analytics.AnalyticsReportService;
import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.util.StringSupport;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/analytics")
@Tag(name = "多维统计与动态报表", description = "基于 JPA Specification + NamedParameterJdbcTemplate 的多维组合统计、动态检索与 EasyExcel/CSV 导出")
public class AnalyticsController {

    private static final String XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private final AnalyticsReportService analyticsService;
    private final AnalyticsExportService analyticsExportService;

    public AnalyticsController(
            AnalyticsReportService analyticsService,
            AnalyticsExportService analyticsExportService
    ) {
        this.analyticsService = analyticsService;
        this.analyticsExportService = analyticsExportService;
    }

    @PostMapping("/summary")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "多维运营统计总览（KPI、单位类型/SKU/认证模式/区域/指令/审计分布、日/月趋势、续期预警漏斗与排行）")
    public Map<String, Object> summary(@Valid @RequestBody(required = false) AnalyticsFilterRequest filter) {
        return analyticsService.buildSummaryReport(filter);
    }

    @PostMapping("/orgs/query")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "多条件动态组合检索合作单位与授权明细（支持分页、动态小计与排序）")
    public Map<String, Object> queryOrganizations(@Valid @RequestBody(required = false) OrgDynamicQueryRequest query) {
        return analyticsService.queryOrganizationsDynamic(query);
    }

    @GetMapping("/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @AuditAction(action = "export_analytics_csv", summary = "导出多维运营统计 CSV 报表")
    @Operation(summary = "按组合筛选条件流式导出运营统计 CSV 报表（受 HEAVY 档分布式限流保护）")
    public void exportCsv(
            @RequestParam(required = false) String dateFrom,
            @RequestParam(required = false) String dateTo,
            @RequestParam(required = false) String granularity,
            @RequestParam(required = false) String orgTypes,
            @RequestParam(required = false) String statuses,
            @RequestParam(required = false) String networkStatus,
            @RequestParam(required = false) String deviceAuthMode,
            @RequestParam(required = false) String licenseTypes,
            @RequestParam(required = false) String skus,
            @RequestParam(required = false) String regionKeyword,
            @RequestParam(required = false) String keyword,
            HttpServletResponse response
    ) throws IOException {
        AnalyticsFilterRequest filter = fromQueryParams(dateFrom, dateTo, granularity, orgTypes, statuses,
                networkStatus, deviceAuthMode, licenseTypes, skus, regionKeyword, keyword);
        String filename = "yq_arena_analytics_" + LocalDate.now() + ".csv";
        response.setStatus(HttpServletResponse.SC_OK);
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename));
        response.setHeader(HttpHeaders.CONTENT_TYPE, "text/csv; charset=utf-8");
        analyticsExportService.writeAnalyticsCsv(filter, response.getOutputStream());
    }

    @GetMapping("/export-xlsx")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @AuditAction(action = "export_analytics_xlsx", summary = "导出多 Sheet 运营统计 Excel 报表")
    @Operation(summary = "按组合筛选条件零缓冲流式导出多 Sheet Excel (.xlsx) 运营统计报表（EasyExcel，受 HEAVY 档限流保护）")
    public void exportXlsx(
            @RequestParam(required = false) String dateFrom,
            @RequestParam(required = false) String dateTo,
            @RequestParam(required = false) String granularity,
            @RequestParam(required = false) String orgTypes,
            @RequestParam(required = false) String statuses,
            @RequestParam(required = false) String networkStatus,
            @RequestParam(required = false) String deviceAuthMode,
            @RequestParam(required = false) String licenseTypes,
            @RequestParam(required = false) String skus,
            @RequestParam(required = false) String regionKeyword,
            @RequestParam(required = false) String keyword,
            HttpServletResponse response
    ) throws IOException {
        AnalyticsFilterRequest filter = fromQueryParams(dateFrom, dateTo, granularity, orgTypes, statuses,
                networkStatus, deviceAuthMode, licenseTypes, skus, regionKeyword, keyword);
        String filename = "yq_arena_analytics_" + LocalDate.now() + ".xlsx";
        response.setStatus(HttpServletResponse.SC_OK);
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename));
        response.setHeader(HttpHeaders.CONTENT_TYPE, XLSX_MEDIA_TYPE);
        analyticsExportService.writeAnalyticsExcel(filter, response.getOutputStream());
    }

    private static AnalyticsFilterRequest fromQueryParams(
            String dateFrom, String dateTo, String granularity, String orgTypes, String statuses,
            String networkStatus, String deviceAuthMode, String licenseTypes, String skus,
            String regionKeyword, String keyword
    ) {
        return new AnalyticsFilterRequest(
                dateFrom, dateTo, granularity,
                splitCsv(orgTypes), splitCsv(statuses),
                networkStatus, deviceAuthMode,
                splitCsv(licenseTypes), splitCsv(skus),
                null, null, regionKeyword, keyword,
                null, null, null
        );
    }

    private static List<String> splitCsv(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        return Arrays.stream(raw.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty() && !"all".equalsIgnoreCase(s))
                .toList();
    }
}
