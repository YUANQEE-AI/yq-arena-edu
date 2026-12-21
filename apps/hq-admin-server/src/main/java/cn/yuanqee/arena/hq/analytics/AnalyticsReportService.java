package cn.yuanqee.arena.hq.analytics;

import cn.yuanqee.arena.hq.analytics.AnalyticsDtos.AnalyticsFilterRequest;
import cn.yuanqee.arena.hq.analytics.AnalyticsDtos.OrgDynamicQueryRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import com.alibaba.excel.EasyExcel;
import com.alibaba.excel.ExcelWriter;
import com.alibaba.excel.write.metadata.WriteSheet;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lightweight enterprise multi-dimensional analytics & dynamic reporting engine.
 * Combines:
 *  - Spring Data JPA Specification for dynamic multi-criteria filtering & transparent PII decryption
 *  - NamedParameterJdbcTemplate for parameterized ANSI SQL multi-table JOINs, GROUP BY rollups, and time-series trends
 *  - EasyExcel streaming multi-sheet .xlsx export & UTF-8 BOM CSV export
 */
@Service
public class AnalyticsReportService {

    private static final Pattern REGION_GROUP_PATTERN = Pattern.compile("^([^省市自治区特别行政区]{2,8}(?:省|市|自治区|特别行政区))([^市区县州盟]{1,8}(?:市|区|州|盟))?");

    private static final Map<String, String> ORG_TYPE_LABELS = Map.of(
            "primary_school", "小学",
            "secondary_school", "初高中",
            "vocational", "职教 / 技校",
            "study_center", "研学 / 科创中心",
            "bureau", "区县教育局"
    );

    private static final Map<String, String> LICENSE_TYPE_LABELS = Map.of(
            "perpetual", "买断版 (EDU-H1)",
            "subscription", "年度订阅 (EDU-S1)",
            "metered", "点卡计次 (EDU-Y1)",
            "demo", "试点演示 (DEMO-KIT)"
    );

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final NamedParameterJdbcTemplate namedJdbc;
    private final HqPlatformService platformService;

    public AnalyticsReportService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            NamedParameterJdbcTemplate namedJdbc,
            HqPlatformService platformService
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.namedJdbc = namedJdbc;
        this.platformService = platformService;
    }

    private record ScopedContext(
            List<Organization> orgs,
            Map<String, LicenseRecord> currentLicenseByOrg,
            List<String> orgIds,
            boolean orgFilterApplied
    ) {}

    private ScopedContext resolveScope(
            Collection<String> orgTypes,
            Collection<String> statuses,
            String networkStatus,
            String deviceAuthMode,
            Collection<String> licenseTypes,
            Collection<String> skus,
            String countryCode,
            Boolean cloudLocked,
            String regionKeyword,
            String keyword,
            Integer minSeats,
            Integer maxSeats,
            Integer minPointBalance,
            String createdFrom,
            String createdTo
    ) {
        Specification<Organization> orgSpec = HqSpecifications.organizations(
                orgTypes, statuses, networkStatus, deviceAuthMode, countryCode, cloudLocked, minPointBalance, createdFrom, createdTo
        );
        List<Organization> candidates = orgRepo.findAll(orgSpec);

        String rk = HqSpecifications.hasText(regionKeyword) ? regionKeyword.trim().toLowerCase() : "";
        String kw = HqSpecifications.hasText(keyword) ? keyword.trim().toLowerCase() : "";
        if (!rk.isEmpty() || !kw.isEmpty()) {
            candidates = candidates.stream().filter(o -> {
                if (!rk.isEmpty() && !safeLower(o.getRegion()).contains(rk)) {
                    return false;
                }
                if (!kw.isEmpty()) {
                    return safeLower(o.getSchoolName()).contains(kw)
                            || safeLower(o.getOrgCode()).contains(kw)
                            || safeLower(o.getServerSerial()).contains(kw)
                            || safeLower(o.getVenueName()).contains(kw)
                            || safeLower(o.getRegion()).contains(kw);
                }
                return true;
            }).toList();
        }

        List<String> candidateIds = candidates.stream().map(Organization::getOrgId).toList();
        Map<String, LicenseRecord> licByOrg = new LinkedHashMap<>();
        boolean hasLicenseFilter = !HqSpecifications.cleanList(licenseTypes).isEmpty()
                || !HqSpecifications.cleanList(skus).isEmpty()
                || (minSeats != null && minSeats > 0)
                || (maxSeats != null && maxSeats > 0);

        if (!candidateIds.isEmpty()) {
            Specification<LicenseRecord> licSpec = HqSpecifications.licenses(
                    candidateIds, licenseTypes, skus, null, true, minSeats, maxSeats, null, null
            );
            List<LicenseRecord> matchedLicenses = licenseRepo.findAll(licSpec);
            matchedLicenses.sort(Comparator.comparing(LicenseRecord::getIssuedAt, Comparator.nullsLast(Comparator.reverseOrder())));
            for (LicenseRecord l : matchedLicenses) {
                licByOrg.putIfAbsent(l.getOrgId(), l);
            }
        }

        List<Organization> finalOrgs = hasLicenseFilter
                ? candidates.stream().filter(o -> licByOrg.containsKey(o.getOrgId())).toList()
                : candidates;
        List<String> finalIds = finalOrgs.stream().map(Organization::getOrgId).toList();

        boolean orgFilterApplied = !HqSpecifications.cleanList(orgTypes).isEmpty()
                || !HqSpecifications.cleanList(statuses).isEmpty()
                || (HqSpecifications.hasText(networkStatus) && !"all".equalsIgnoreCase(networkStatus.trim()))
                || (HqSpecifications.hasText(deviceAuthMode) && !"all".equalsIgnoreCase(deviceAuthMode.trim()))
                || !rk.isEmpty() || !kw.isEmpty()
                || hasLicenseFilter
                || cloudLocked != null
                || (minPointBalance != null && minPointBalance > 0)
                || HqSpecifications.hasText(countryCode);

        return new ScopedContext(finalOrgs, licByOrg, finalIds, orgFilterApplied);
    }

    public Map<String, Object> buildSummaryReport(AnalyticsFilterRequest req) {
        AnalyticsFilterRequest f = req != null ? req : new AnalyticsFilterRequest(
                null, null, "day", null, null, null, null, null, null, null, null, null, null, null, null, null
        );
        String granularity = "month".equalsIgnoreCase(f.granularity()) ? "month" : "day";
        int bucketLen = "month".equals(granularity) ? 7 : 10;

        ScopedContext scope = resolveScope(
                f.orgTypes(), f.statuses(), f.networkStatus(), f.deviceAuthMode(),
                f.licenseTypes(), f.skus(), f.countryCode(), f.cloudLocked(),
                f.regionKeyword(), f.keyword(), f.minSeats(), f.maxSeats(), f.minPointBalance(),
                null, null
        );

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("generated_at", Instant.now().toString());
        resp.put("granularity", granularity);
        resp.put("date_from", f.dateFrom());
        resp.put("date_to", f.dateTo());
        resp.put("matched_org_count", scope.orgIds().size());

        if (scope.orgIds().isEmpty()) {
            resp.put("kpis", emptyKpis());
            resp.put("by_org_type", List.of());
            resp.put("by_sku", List.of());
            resp.put("by_auth_mode", List.of());
            resp.put("by_region", List.of());
            resp.put("by_command_type", List.of());
            resp.put("by_audit_action", List.of());
            resp.put("trends", Map.of("licenses", List.of(), "points", List.of(), "activity", List.of()));
            resp.put("renewal_pipeline", Map.of("buckets", List.of(), "watchlist", List.of()));
            resp.put("school_rankings", List.of());
            return resp;
        }

        MapSqlParameterSource baseParams = new MapSqlParameterSource("orgIds", scope.orgIds());
        String dateFromIso = HqSpecifications.hasText(f.dateFrom()) ? HqSpecifications.normalizeStartIso(f.dateFrom()) : null;
        String dateToIso = HqSpecifications.hasText(f.dateTo()) ? HqSpecifications.normalizeEndIso(f.dateTo()) : null;

        // 1. Executive KPIs via NamedParameterJdbcTemplate multi-table LEFT JOIN
        Map<String, Object> kpiRow = namedJdbc.queryForMap("""
                SELECT
                    COUNT(DISTINCT o.org_id) AS total_orgs,
                    SUM(CASE WHEN o.status = 'active' THEN 1 ELSE 0 END) AS active_orgs,
                    SUM(CASE WHEN o.network_status = 'online' THEN 1 ELSE 0 END) AS online_orgs,
                    SUM(CASE WHEN o.device_auth_mode = 'strict_hmac' THEN 1 ELSE 0 END) AS strict_hmac_orgs,
                    SUM(CASE WHEN o.cloud_locked = TRUE THEN 1 ELSE 0 END) AS locked_orgs,
                    COALESCE(SUM(o.online_seats), 0) AS total_online_seats,
                    COALESCE(SUM(o.point_balance), 0) AS total_point_balance,
                    COALESCE(SUM(o.total_recharged_points), 0) AS total_recharged_points,
                    COALESCE(SUM(o.total_consumed_points), 0) AS total_consumed_points,
                    COALESCE(SUM(l.student_seats), 0) AS total_authorized_seats,
                    COALESCE(SUM(l.teacher_accounts), 0) AS total_teacher_quota
                FROM hq_organizations o
                LEFT JOIN hq_licenses l ON l.org_id = o.org_id AND l.is_current = TRUE
                WHERE o.org_id IN (:orgIds)
                """, baseParams);

        long activeTeachers = numLong(namedJdbc.queryForObject(
                "SELECT COUNT(*) FROM hq_school_teachers WHERE org_id IN (:orgIds) AND active = TRUE",
                baseParams, Number.class));

        long totalAuthSeats = numLong(kpiRow.get("total_authorized_seats"));
        long totalOnlineSeats = numLong(kpiRow.get("total_online_seats"));
        long totalTeacherQuota = numLong(kpiRow.get("total_teacher_quota"));
        long totalRecharged = numLong(kpiRow.get("total_recharged_points"));
        long totalConsumed = numLong(kpiRow.get("total_consumed_points"));

        // Renewal pipeline & expiry counts from current licenses
        Map<String, Object> renewalPipeline = buildRenewalPipeline(scope.orgs(), scope.currentLicenseByOrg());
        @SuppressWarnings("unchecked")
        Map<String, Long> renewalCounts = (Map<String, Long>) renewalPipeline.get("counts");

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("total_orgs", numLong(kpiRow.get("total_orgs")));
        kpis.put("active_orgs", numLong(kpiRow.get("active_orgs")));
        kpis.put("online_orgs", numLong(kpiRow.get("online_orgs")));
        kpis.put("strict_hmac_orgs", numLong(kpiRow.get("strict_hmac_orgs")));
        kpis.put("locked_orgs", numLong(kpiRow.get("locked_orgs")));
        kpis.put("total_authorized_seats", totalAuthSeats);
        kpis.put("total_online_seats", totalOnlineSeats);
        kpis.put("seat_utilization_pct", pct(totalOnlineSeats, totalAuthSeats));
        kpis.put("total_teacher_quota", totalTeacherQuota);
        kpis.put("active_teachers", activeTeachers);
        kpis.put("teacher_utilization_pct", pct(activeTeachers, totalTeacherQuota));
        kpis.put("total_point_balance", numLong(kpiRow.get("total_point_balance")));
        kpis.put("total_recharged_points", totalRecharged);
        kpis.put("total_consumed_points", totalConsumed);
        kpis.put("point_consumption_rate_pct", pct(totalConsumed, totalRecharged));
        kpis.put("expiring_in_30d", renewalCounts.getOrDefault("d30", 0L));
        kpis.put("expiring_in_90d", renewalCounts.getOrDefault("d30", 0L) + renewalCounts.getOrDefault("d90", 0L));
        kpis.put("expired_or_revoked", renewalCounts.getOrDefault("expired", 0L));
        resp.put("kpis", kpis);

        // 2. Dimension Breakdown: By Org Type (SQL GROUP BY)
        List<Map<String, Object>> byOrgType = namedJdbc.queryForList("""
                SELECT
                    o.org_type,
                    COUNT(DISTINCT o.org_id) AS org_count,
                    SUM(CASE WHEN o.network_status = 'online' THEN 1 ELSE 0 END) AS online_count,
                    COALESCE(SUM(l.student_seats), 0) AS authorized_seats,
                    COALESCE(SUM(o.online_seats), 0) AS online_seats,
                    COALESCE(SUM(o.point_balance), 0) AS point_balance,
                    COALESCE(SUM(o.total_consumed_points), 0) AS consumed_points
                FROM hq_organizations o
                LEFT JOIN hq_licenses l ON l.org_id = o.org_id AND l.is_current = TRUE
                WHERE o.org_id IN (:orgIds)
                GROUP BY o.org_type
                ORDER BY org_count DESC, authorized_seats DESC
                """, baseParams).stream().map(r -> {
            String code = String.valueOf(r.get("org_type"));
            long authS = numLong(r.get("authorized_seats"));
            long onS = numLong(r.get("online_seats"));
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("org_type", code);
            m.put("label", ORG_TYPE_LABELS.getOrDefault(code, code));
            m.put("org_count", numLong(r.get("org_count")));
            m.put("online_count", numLong(r.get("online_count")));
            m.put("authorized_seats", authS);
            m.put("online_seats", onS);
            m.put("utilization_pct", pct(onS, authS));
            m.put("point_balance", numLong(r.get("point_balance")));
            m.put("consumed_points", numLong(r.get("consumed_points")));
            return m;
        }).toList();
        resp.put("by_org_type", byOrgType);

        // 3. Dimension Breakdown: By SKU & License Type (SQL GROUP BY)
        List<Map<String, Object>> bySku = namedJdbc.queryForList("""
                SELECT
                    l.sku,
                    l.license_type,
                    COUNT(*) AS license_count,
                    SUM(CASE WHEN l.status = 'active' THEN 1 ELSE 0 END) AS active_count,
                    SUM(CASE WHEN l.status = 'revoked' THEN 1 ELSE 0 END) AS revoked_count,
                    COALESCE(SUM(l.student_seats), 0) AS student_seats,
                    COALESCE(SUM(l.teacher_accounts), 0) AS teacher_accounts
                FROM hq_licenses l
                WHERE l.is_current = TRUE AND l.org_id IN (:orgIds)
                GROUP BY l.sku, l.license_type
                ORDER BY license_count DESC, student_seats DESC
                """, baseParams).stream().map(r -> {
            String lt = String.valueOf(r.get("license_type"));
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("sku", String.valueOf(r.get("sku")));
            m.put("license_type", lt);
            m.put("label", LICENSE_TYPE_LABELS.getOrDefault(lt, lt));
            m.put("license_count", numLong(r.get("license_count")));
            m.put("active_count", numLong(r.get("active_count")));
            m.put("revoked_count", numLong(r.get("revoked_count")));
            m.put("student_seats", numLong(r.get("student_seats")));
            m.put("teacher_accounts", numLong(r.get("teacher_accounts")));
            return m;
        }).toList();
        resp.put("by_sku", bySku);

        // 4. Dimension Breakdown: By Device Auth Mode (SQL GROUP BY)
        List<Map<String, Object>> byAuthMode = namedJdbc.queryForList("""
                SELECT
                    device_auth_mode,
                    COUNT(*) AS org_count,
                    SUM(CASE WHEN network_status = 'online' THEN 1 ELSE 0 END) AS online_count
                FROM hq_organizations
                WHERE org_id IN (:orgIds)
                GROUP BY device_auth_mode
                ORDER BY org_count DESC
                """, baseParams).stream().map(r -> {
            String mode = String.valueOf(r.get("device_auth_mode"));
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("device_auth_mode", mode);
            m.put("label", "strict_hmac".equalsIgnoreCase(mode) ? "严格双向 HMAC 验签" : "兼容混合模式");
            m.put("org_count", numLong(r.get("org_count")));
            m.put("online_count", numLong(r.get("online_count")));
            return m;
        }).toList();
        resp.put("by_auth_mode", byAuthMode);

        // 5. Dimension Breakdown: By Region (decrypted province/city facet aggregation)
        resp.put("by_region", buildRegionFacets(scope.orgs(), scope.currentLicenseByOrg()));

        // 6. Dimension Breakdown: Cloud Control Command Execution Rate (SQL GROUP BY)
        MapSqlParameterSource cmdParams = new MapSqlParameterSource("orgIds", scope.orgIds());
        StringBuilder cmdWhere = new StringBuilder(" WHERE org_id IN (:orgIds) ");
        if (dateFromIso != null) {
            cmdWhere.append(" AND issued_at >= :dateFrom ");
            cmdParams.addValue("dateFrom", dateFromIso);
        }
        if (dateToIso != null) {
            cmdWhere.append(" AND issued_at <= :dateTo ");
            cmdParams.addValue("dateTo", dateToIso);
        }
        List<Map<String, Object>> byCmdType = namedJdbc.queryForList("""
                SELECT
                    command_type,
                    COUNT(*) AS total_count,
                    SUM(CASE WHEN status = 'acked' THEN 1 ELSE 0 END) AS acked_count,
                    SUM(CASE WHEN status IN ('pending','delivered') THEN 1 ELSE 0 END) AS pending_count,
                    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
                FROM hq_control_commands
                """ + cmdWhere + """
                GROUP BY command_type
                ORDER BY total_count DESC
                """, cmdParams).stream().map(r -> {
            long tot = numLong(r.get("total_count"));
            long acked = numLong(r.get("acked_count"));
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("command_type", String.valueOf(r.get("command_type")));
            m.put("total_count", tot);
            m.put("acked_count", acked);
            m.put("pending_count", numLong(r.get("pending_count")));
            m.put("failed_count", numLong(r.get("failed_count")));
            m.put("ack_rate_pct", pct(acked, tot));
            return m;
        }).toList();
        resp.put("by_command_type", byCmdType);

        // 7. Dimension Breakdown: Top 12 Audit Actions (SQL GROUP BY)
        MapSqlParameterSource auditParams = new MapSqlParameterSource("orgIds", scope.orgIds());
        StringBuilder auditWhere = new StringBuilder(
                scope.orgFilterApplied() ? " WHERE org_id IN (:orgIds) " : " WHERE (org_id IN (:orgIds) OR org_id IS NULL) "
        );
        if (dateFromIso != null) {
            auditWhere.append(" AND created_at >= :dateFrom ");
            auditParams.addValue("dateFrom", dateFromIso);
        }
        if (dateToIso != null) {
            auditWhere.append(" AND created_at <= :dateTo ");
            auditParams.addValue("dateTo", dateToIso);
        }
        List<Map<String, Object>> byAuditAction = namedJdbc.queryForList("""
                SELECT action, role, COUNT(*) AS event_count
                FROM hq_audit_logs
                """ + auditWhere + """
                GROUP BY action, role
                ORDER BY event_count DESC
                LIMIT 12
                """, auditParams).stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("action", String.valueOf(r.get("action")));
            m.put("role", String.valueOf(r.get("role")));
            m.put("event_count", numLong(r.get("event_count")));
            return m;
        }).toList();
        resp.put("by_audit_action", byAuditAction);

        // 8. Time-Series Trends via ANSI SUBSTRING GROUP BY (PostgreSQL + H2 compatible)
        resp.put("trends", buildTrends(scope.orgIds(), scope.orgFilterApplied(), dateFromIso, dateToIso, bucketLen));

        // 9. Renewal Pipeline (public view without internal map)
        Map<String, Object> renewalPublic = new LinkedHashMap<>();
        renewalPublic.put("buckets", renewalPipeline.get("buckets"));
        renewalPublic.put("watchlist", renewalPipeline.get("watchlist"));
        resp.put("renewal_pipeline", renewalPublic);

        // 10. School Comprehensive Rankings (Top 25)
        List<Map<String, Object>> rankings = buildEnrichedSchoolRows(scope.orgs(), scope.currentLicenseByOrg(), scope.orgIds());
        rankings.sort(Comparator.comparingLong((Map<String, Object> m) -> numLong(m.get("student_seats"))).reversed()
                .thenComparing(Comparator.comparingLong((Map<String, Object> m) -> numLong(m.get("online_seats"))).reversed()));
        resp.put("school_rankings", rankings.size() > 25 ? rankings.subList(0, 25) : rankings);

        return resp;
    }

    public Map<String, Object> queryOrganizationsDynamic(OrgDynamicQueryRequest req) {
        OrgDynamicQueryRequest q = req != null ? req : new OrgDynamicQueryRequest(
                null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, "created_at", "desc", 0, 20
        );
        int safePage = q.page() != null ? Math.max(0, q.page()) : 0;
        int safeSize = q.size() != null ? Math.max(1, Math.min(200, q.size())) : 20;

        ScopedContext scope = resolveScope(
                q.orgTypes(), q.statuses(), q.networkStatus(), q.deviceAuthMode(),
                q.licenseTypes(), q.skus(), q.countryCode(), q.cloudLocked(),
                q.regionKeyword(), q.keyword(), q.minSeats(), q.maxSeats(), q.minPointBalance(),
                q.createdFrom(), q.createdTo()
        );

        List<Map<String, Object>> rows = scope.orgIds().isEmpty()
                ? new ArrayList<>()
                : buildEnrichedSchoolRows(scope.orgs(), scope.currentLicenseByOrg(), scope.orgIds());

        String sortBy = HqSpecifications.hasText(q.sortBy()) ? q.sortBy().trim().toLowerCase() : "created_at";
        boolean asc = "asc".equalsIgnoreCase(q.sortDir());
        Comparator<Map<String, Object>> cmp = switch (sortBy) {
            case "student_seats" -> Comparator.comparingLong(m -> numLong(m.get("student_seats")));
            case "online_seats" -> Comparator.comparingLong(m -> numLong(m.get("online_seats")));
            case "point_balance" -> Comparator.comparingLong(m -> numLong(m.get("point_balance")));
            case "total_consumed_points" -> Comparator.comparingLong(m -> numLong(m.get("total_consumed_points")));
            case "utilization_pct" -> Comparator.comparingDouble(m -> ((Number) m.getOrDefault("seat_utilization_pct", 0.0)).doubleValue());
            default -> Comparator.comparing(m -> String.valueOf(m.getOrDefault("created_at", "")));
        };
        rows.sort(asc ? cmp : cmp.reversed());

        long subAuthSeats = 0, subOnlineSeats = 0, subTeachers = 0, subPoints = 0, subConsumed = 0;
        for (Map<String, Object> r : rows) {
            subAuthSeats += numLong(r.get("student_seats"));
            subOnlineSeats += numLong(r.get("online_seats"));
            subTeachers += numLong(r.get("active_teachers"));
            subPoints += numLong(r.get("point_balance"));
            subConsumed += numLong(r.get("total_consumed_points"));
        }

        int from = Math.min(safePage * safeSize, rows.size());
        int to = Math.min(from + safeSize, rows.size());
        int totalPages = (int) Math.ceil((double) rows.size() / safeSize);

        Map<String, Object> subtotal = new LinkedHashMap<>();
        subtotal.put("matched_orgs", rows.size());
        subtotal.put("student_seats", subAuthSeats);
        subtotal.put("online_seats", subOnlineSeats);
        subtotal.put("seat_utilization_pct", pct(subOnlineSeats, subAuthSeats));
        subtotal.put("active_teachers", subTeachers);
        subtotal.put("point_balance", subPoints);
        subtotal.put("total_consumed_points", subConsumed);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("items", rows.subList(from, to));
        out.put("subtotal", subtotal);
        out.put("pagination", new PageMeta(safePage, safeSize, rows.size(), totalPages));
        return out;
    }

    public byte[] exportAnalyticsCsv(AnalyticsFilterRequest req) {
        Map<String, Object> report = buildSummaryReport(req);
        ScopedContext scope = resolveScope(
                req != null ? req.orgTypes() : null,
                req != null ? req.statuses() : null,
                req != null ? req.networkStatus() : null,
                req != null ? req.deviceAuthMode() : null,
                req != null ? req.licenseTypes() : null,
                req != null ? req.skus() : null,
                req != null ? req.countryCode() : null,
                req != null ? req.cloudLocked() : null,
                req != null ? req.regionKeyword() : null,
                req != null ? req.keyword() : null,
                req != null ? req.minSeats() : null,
                req != null ? req.maxSeats() : null,
                req != null ? req.minPointBalance() : null,
                null, null
        );
        List<Map<String, Object>> rows = scope.orgIds().isEmpty()
                ? List.of()
                : buildEnrichedSchoolRows(scope.orgs(), scope.currentLicenseByOrg(), scope.orgIds());

        StringBuilder sb = new StringBuilder("\uFEFF");
        sb.append("单位编号,学校名称,单位类型,所属地区,服务状态,联网状态,设备认证模式,授权SKU,授权模式,授权席位,在线席位,席位利用率(%),已启用教师,教师配额,点数余额,累计充值点数,累计消耗点数,到期日期,云控指令总数,指令回执率(%)\r\n");
        for (Map<String, Object> r : rows) {
            sb.append(csv(r.get("org_code"))).append(',')
              .append(csv(r.get("school_name"))).append(',')
              .append(csv(r.get("org_type_label"))).append(',')
              .append(csv(r.get("region"))).append(',')
              .append(csv(r.get("status"))).append(',')
              .append(csv(r.get("network_status"))).append(',')
              .append(csv(r.get("device_auth_mode"))).append(',')
              .append(csv(r.get("sku"))).append(',')
              .append(csv(r.get("license_type_label"))).append(',')
              .append(r.get("student_seats")).append(',')
              .append(r.get("online_seats")).append(',')
              .append(r.get("seat_utilization_pct")).append(',')
              .append(r.get("active_teachers")).append(',')
              .append(r.get("teacher_accounts")).append(',')
              .append(r.get("point_balance")).append(',')
              .append(r.get("total_recharged_points")).append(',')
              .append(r.get("total_consumed_points")).append(',')
              .append(csv(r.get("expire_at"))).append(',')
              .append(r.get("command_total")).append(',')
              .append(r.get("command_ack_rate_pct")).append("\r\n");
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * Generates a genuine multi-sheet Excel (.xlsx) workbook using Alibaba EasyExcel (streaming low-memory writer).
     */
    @SuppressWarnings("unchecked")
    public byte[] exportAnalyticsExcel(AnalyticsFilterRequest req) {
        Map<String, Object> report = buildSummaryReport(req);
        ScopedContext scope = resolveScope(
                req != null ? req.orgTypes() : null,
                req != null ? req.statuses() : null,
                req != null ? req.networkStatus() : null,
                req != null ? req.deviceAuthMode() : null,
                req != null ? req.licenseTypes() : null,
                req != null ? req.skus() : null,
                req != null ? req.countryCode() : null,
                req != null ? req.cloudLocked() : null,
                req != null ? req.regionKeyword() : null,
                req != null ? req.keyword() : null,
                req != null ? req.minSeats() : null,
                req != null ? req.maxSeats() : null,
                req != null ? req.minPointBalance() : null,
                null, null
        );
        List<Map<String, Object>> allRows = scope.orgIds().isEmpty()
                ? List.of()
                : buildEnrichedSchoolRows(scope.orgs(), scope.currentLicenseByOrg(), scope.orgIds());

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ExcelWriter writer = EasyExcel.write(baos).build()) {
            // Sheet 1: Executive KPIs & SKU / Region Breakdown
            Map<String, Object> kpis = (Map<String, Object>) report.get("kpis");
            List<List<String>> s1Head = List.of(List.of("统计板块"), List.of("维度 / 指标名称"), List.of("数值"), List.of("补充说明"));
            List<List<Object>> s1Data = new ArrayList<>();
            s1Data.add(List.of("核心指标", "纳管单位总数", kpis.get("total_orgs"), "活跃单位 " + kpis.get("active_orgs") + " 所 / 在线 " + kpis.get("online_orgs") + " 所"));
            s1Data.add(List.of("核心指标", "严格 HMAC 验签单位", kpis.get("strict_hmac_orgs"), "已锁机单位 " + kpis.get("locked_orgs") + " 所"));
            s1Data.add(List.of("核心指标", "授权学生总席位", kpis.get("total_authorized_seats"), "实时在线 " + kpis.get("total_online_seats") + " 席（利用率 " + kpis.get("seat_utilization_pct") + "%）"));
            s1Data.add(List.of("核心指标", "教师授权配额", kpis.get("total_teacher_quota"), "已启用 " + kpis.get("active_teachers") + " 人（使用率 " + kpis.get("teacher_utilization_pct") + "%）"));
            s1Data.add(List.of("核心指标", "计次点数总结余", kpis.get("total_point_balance"), "累计充值 " + kpis.get("total_recharged_points") + " / 消耗 " + kpis.get("total_consumed_points")));
            s1Data.add(List.of("核心指标", "90天内到期预警", kpis.get("expiring_in_90d"), "其中 30 天内紧急 " + kpis.get("expiring_in_30d") + " 所，已过期/吊销 " + kpis.get("expired_or_revoked") + " 所"));

            for (Map<String, Object> sku : (List<Map<String, Object>>) report.get("by_sku")) {
                s1Data.add(List.of("SKU分布", sku.get("sku") + " · " + sku.get("label"), sku.get("license_count") + " 所",
                        "席位 " + sku.get("student_seats") + " / 教师配额 " + sku.get("teacher_accounts")));
            }
            for (Map<String, Object> reg : (List<Map<String, Object>>) report.get("by_region")) {
                s1Data.add(List.of("区域分布", String.valueOf(reg.get("region_group")), reg.get("org_count") + " 所",
                        "在线 " + reg.get("online_count") + " 所 / 席位 " + reg.get("authorized_seats")));
            }
            WriteSheet sheet1 = EasyExcel.writerSheet(0, "运营总览与维度汇总").head(s1Head).build();
            writer.write(s1Data, sheet1);

            // Sheet 2: Detailed School Operations & License Table
            List<List<String>> s2Head = List.of(
                    List.of("单位编号"), List.of("学校/单位名称"), List.of("单位类型"), List.of("所属地区"),
                    List.of("服务状态"), List.of("联网状态"), List.of("设备认证"), List.of("授权SKU"),
                    List.of("授权席位"), List.of("在线席位"), List.of("利用率(%)"), List.of("启用教师/配额"),
                    List.of("点数余额"), List.of("累计消耗"), List.of("到期日期"), List.of("指令回执率(%)")
            );
            List<List<Object>> s2Data = new ArrayList<>();
            for (Map<String, Object> r : allRows) {
                s2Data.add(List.of(
                        strVal(r.get("org_code")), strVal(r.get("school_name")), strVal(r.get("org_type_label")), strVal(r.get("region")),
                        strVal(r.get("status")), strVal(r.get("network_status")), strVal(r.get("device_auth_mode")), strVal(r.get("sku")),
                        r.get("student_seats"), r.get("online_seats"), r.get("seat_utilization_pct"),
                        r.get("active_teachers") + "/" + r.get("teacher_accounts"),
                        r.get("point_balance"), r.get("total_consumed_points"), strVal(r.get("expire_at")), r.get("command_ack_rate_pct")
                ));
            }
            WriteSheet sheet2 = EasyExcel.writerSheet(1, "合作单位授权与点数明细").head(s2Head).build();
            writer.write(s2Data, sheet2);

            // Sheet 3: Renewal Watchlist & Point Flow Trend
            Map<String, Object> renewal = (Map<String, Object>) report.get("renewal_pipeline");
            Map<String, Object> trends = (Map<String, Object>) report.get("trends");
            List<List<String>> s3Head = List.of(List.of("分类"), List.of("对象 / 时间段"), List.of("核心指标1"), List.of("核心指标2"), List.of("状态说明"));
            List<List<Object>> s3Data = new ArrayList<>();
            for (Map<String, Object> w : (List<Map<String, Object>>) renewal.get("watchlist")) {
                s3Data.add(List.of("续期预警", strVal(w.get("school_name")), "SKU: " + w.get("sku"),
                        "到期日: " + strVal(w.get("expire_at")), "剩余 " + w.get("days_until_expiry") + " 天（" + w.get("bucket") + "）"));
            }
            for (Map<String, Object> pt : (List<Map<String, Object>>) trends.get("points")) {
                s3Data.add(List.of("点数趋势", strVal(pt.get("bucket")), "充值 +" + pt.get("recharged"),
                        "消耗 -" + pt.get("consumed"), "净变动 " + pt.get("net_delta")));
            }
            for (Map<String, Object> lt : (List<Map<String, Object>>) trends.get("licenses")) {
                s3Data.add(List.of("签发趋势", strVal(lt.get("bucket")), "签发 " + lt.get("issued_count") + " 份",
                        "新增席位 " + lt.get("seats_granted"), "有效统计窗口"));
            }
            WriteSheet sheet3 = EasyExcel.writerSheet(2, "续期预警与趋势统计").head(s3Head).build();
            writer.write(s3Data, sheet3);
        }
        return baos.toByteArray();
    }

    private Map<String, Object> buildTrends(
            List<String> orgIds,
            boolean orgFilterApplied,
            String dateFromIso,
            String dateToIso,
            int bucketLen
    ) {
        // 1. License issuance trend
        MapSqlParameterSource p1 = new MapSqlParameterSource("orgIds", orgIds);
        StringBuilder w1 = new StringBuilder(" WHERE org_id IN (:orgIds) ");
        if (dateFromIso != null) { w1.append(" AND issued_at >= :dateFrom "); p1.addValue("dateFrom", dateFromIso); }
        if (dateToIso != null) { w1.append(" AND issued_at <= :dateTo "); p1.addValue("dateTo", dateToIso); }
        List<Map<String, Object>> licTrend = namedJdbc.queryForList(
                "SELECT SUBSTRING(issued_at, 1, " + bucketLen + ") AS bucket, COUNT(*) AS issued_count, COALESCE(SUM(student_seats), 0) AS seats_granted " +
                "FROM hq_licenses " + w1 + " GROUP BY SUBSTRING(issued_at, 1, " + bucketLen + ") ORDER BY bucket ASC",
                p1
        ).stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("bucket", String.valueOf(r.get("bucket")));
            m.put("issued_count", numLong(r.get("issued_count")));
            m.put("seats_granted", numLong(r.get("seats_granted")));
            return m;
        }).toList();

        // 2. Point recharge vs consumption trend
        MapSqlParameterSource p2 = new MapSqlParameterSource("orgIds", orgIds);
        StringBuilder w2 = new StringBuilder(" WHERE org_id IN (:orgIds) ");
        if (dateFromIso != null) { w2.append(" AND created_at >= :dateFrom "); p2.addValue("dateFrom", dateFromIso); }
        if (dateToIso != null) { w2.append(" AND created_at <= :dateTo "); p2.addValue("dateTo", dateToIso); }
        List<Map<String, Object>> pointTrend = namedJdbc.queryForList(
                "SELECT SUBSTRING(created_at, 1, " + bucketLen + ") AS bucket, " +
                "COALESCE(SUM(CASE WHEN delta_points > 0 THEN delta_points ELSE 0 END), 0) AS recharged, " +
                "COALESCE(SUM(CASE WHEN delta_points < 0 THEN -delta_points ELSE 0 END), 0) AS consumed, " +
                "COALESCE(SUM(delta_points), 0) AS net_delta, COUNT(*) AS tx_count " +
                "FROM hq_meter_ledger " + w2 + " GROUP BY SUBSTRING(created_at, 1, " + bucketLen + ") ORDER BY bucket ASC",
                p2
        ).stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("bucket", String.valueOf(r.get("bucket")));
            m.put("recharged", numLong(r.get("recharged")));
            m.put("consumed", numLong(r.get("consumed")));
            m.put("net_delta", numLong(r.get("net_delta")));
            m.put("tx_count", numLong(r.get("tx_count")));
            return m;
        }).toList();

        // 3. Combined Audit & Cloud Command Activity Trend
        MapSqlParameterSource p3 = new MapSqlParameterSource("orgIds", orgIds);
        StringBuilder w3 = new StringBuilder(orgFilterApplied ? " WHERE org_id IN (:orgIds) " : " WHERE (org_id IN (:orgIds) OR org_id IS NULL) ");
        if (dateFromIso != null) { w3.append(" AND created_at >= :dateFrom "); p3.addValue("dateFrom", dateFromIso); }
        if (dateToIso != null) { w3.append(" AND created_at <= :dateTo "); p3.addValue("dateTo", dateToIso); }
        Map<String, long[]> merged = new TreeMap<>();
        for (Map<String, Object> r : namedJdbc.queryForList(
                "SELECT SUBSTRING(created_at, 1, " + bucketLen + ") AS bucket, COUNT(*) AS cnt FROM hq_audit_logs " + w3 +
                " GROUP BY SUBSTRING(created_at, 1, " + bucketLen + ")", p3)) {
            merged.computeIfAbsent(String.valueOf(r.get("bucket")), k -> new long[2])[0] = numLong(r.get("cnt"));
        }
        MapSqlParameterSource p4 = new MapSqlParameterSource("orgIds", orgIds);
        StringBuilder w4 = new StringBuilder(" WHERE org_id IN (:orgIds) ");
        if (dateFromIso != null) { w4.append(" AND issued_at >= :dateFrom "); p4.addValue("dateFrom", dateFromIso); }
        if (dateToIso != null) { w4.append(" AND issued_at <= :dateTo "); p4.addValue("dateTo", dateToIso); }
        for (Map<String, Object> r : namedJdbc.queryForList(
                "SELECT SUBSTRING(issued_at, 1, " + bucketLen + ") AS bucket, COUNT(*) AS cnt FROM hq_control_commands " + w4 +
                " GROUP BY SUBSTRING(issued_at, 1, " + bucketLen + ")", p4)) {
            merged.computeIfAbsent(String.valueOf(r.get("bucket")), k -> new long[2])[1] = numLong(r.get("cnt"));
        }
        List<Map<String, Object>> activityTrend = merged.entrySet().stream().map(e -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("bucket", e.getKey());
            m.put("audit_events", e.getValue()[0]);
            m.put("cloud_commands", e.getValue()[1]);
            return m;
        }).toList();

        Map<String, Object> trends = new LinkedHashMap<>();
        trends.put("licenses", licTrend);
        trends.put("points", pointTrend);
        trends.put("activity", activityTrend);
        return trends;
    }

    private List<Map<String, Object>> buildRegionFacets(List<Organization> orgs, Map<String, LicenseRecord> licByOrg) {
        Map<String, long[]> agg = new LinkedHashMap<>();
        // [0]=orgCount, [1]=onlineCount, [2]=authSeats, [3]=onlineSeats, [4]=pointBalance
        for (Organization o : orgs) {
            String key = extractRegionGroup(o.getRegion());
            long[] v = agg.computeIfAbsent(key, k -> new long[5]);
            v[0]++;
            if ("online".equalsIgnoreCase(o.getNetworkStatus())) v[1]++;
            LicenseRecord lic = licByOrg.get(o.getOrgId());
            if (lic != null) v[2] += lic.getStudentSeats();
            v[3] += o.getOnlineSeats();
            v[4] += o.getPointBalance();
        }
        return agg.entrySet().stream()
                .sorted((a, b) -> Long.compare(b.getValue()[0], a.getValue()[0]))
                .map(e -> {
                    long[] v = e.getValue();
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("region_group", e.getKey());
                    m.put("org_count", v[0]);
                    m.put("online_count", v[1]);
                    m.put("authorized_seats", v[2]);
                    m.put("online_seats", v[3]);
                    m.put("utilization_pct", pct(v[3], v[2]));
                    m.put("point_balance", v[4]);
                    return m;
                }).toList();
    }

    private Map<String, Object> buildRenewalPipeline(List<Organization> orgs, Map<String, LicenseRecord> licByOrg) {
        LocalDate today = LocalDate.now();
        long expiredCnt = 0, d30Cnt = 0, d90Cnt = 0, d180Cnt = 0, longTermCnt = 0;
        List<Map<String, Object>> watchlist = new ArrayList<>();

        for (Organization o : orgs) {
            LicenseRecord lic = licByOrg.get(o.getOrgId());
            if (lic == null) continue;
            if ("revoked".equalsIgnoreCase(lic.getStatus())) {
                expiredCnt++;
                continue;
            }
            if (!HqSpecifications.hasText(lic.getExpireAt())) {
                longTermCnt++;
                continue;
            }
            try {
                LocalDate exp = LocalDate.parse(lic.getExpireAt().trim().substring(0, 10));
                long days = ChronoUnit.DAYS.between(today, exp);
                if (days < 0) {
                    expiredCnt++;
                    watchlist.add(watchRow(o, lic, days, "已过期"));
                } else if (days <= 30) {
                    d30Cnt++;
                    watchlist.add(watchRow(o, lic, days, "30天内紧急"));
                } else if (days <= 90) {
                    d90Cnt++;
                    watchlist.add(watchRow(o, lic, days, "31-90天提醒"));
                } else if (days <= 180) {
                    d180Cnt++;
                    watchlist.add(watchRow(o, lic, days, "91-180天规划"));
                } else {
                    longTermCnt++;
                }
            } catch (Exception ignored) {
                longTermCnt++;
            }
        }

        watchlist.sort(Comparator.comparingLong(m -> numLong(m.get("days_until_expiry"))));
        List<Map<String, Object>> buckets = List.of(
                Map.of("key", "expired", "label", "已过期 / 已吊销", "count", expiredCnt, "tone", "danger"),
                Map.of("key", "d30", "label", "0-30天紧急续期", "count", d30Cnt, "tone", "danger"),
                Map.of("key", "d90", "label", "31-90天续期提醒", "count", d90Cnt, "tone", "warn"),
                Map.of("key", "d180", "label", "91-180天规划期", "count", d180Cnt, "tone", "info"),
                Map.of("key", "long_term", "label", "长期 / 买断永久有效", "count", longTermCnt, "tone", "ok")
        );

        Map<String, Long> counts = Map.of("expired", expiredCnt, "d30", d30Cnt, "d90", d90Cnt, "d180", d180Cnt, "long_term", longTermCnt);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("buckets", buckets);
        out.put("watchlist", watchlist.size() > 20 ? watchlist.subList(0, 20) : watchlist);
        out.put("counts", counts);
        return out;
    }

    private Map<String, Object> watchRow(Organization o, LicenseRecord lic, long days, String bucket) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("org_id", o.getOrgId());
        m.put("school_name", o.getSchoolName());
        m.put("region", o.getRegion());
        m.put("sku", lic.getSku());
        m.put("student_seats", lic.getStudentSeats());
        m.put("expire_at", lic.getExpireAt());
        m.put("days_until_expiry", days);
        m.put("bucket", bucket);
        return m;
    }

    private List<Map<String, Object>> buildEnrichedSchoolRows(
            List<Organization> orgs,
            Map<String, LicenseRecord> licByOrg,
            List<String> orgIds
    ) {
        MapSqlParameterSource params = new MapSqlParameterSource("orgIds", orgIds);
        Map<String, Long> teacherCountMap = new HashMap<>();
        for (Map<String, Object> r : namedJdbc.queryForList(
                "SELECT org_id, COUNT(*) AS cnt FROM hq_school_teachers WHERE org_id IN (:orgIds) AND active = TRUE GROUP BY org_id", params)) {
            teacherCountMap.put(String.valueOf(r.get("org_id")), numLong(r.get("cnt")));
        }

        Map<String, long[]> cmdCountMap = new HashMap<>();
        for (Map<String, Object> r : namedJdbc.queryForList(
                "SELECT org_id, COUNT(*) AS tot, SUM(CASE WHEN status = 'acked' THEN 1 ELSE 0 END) AS acked " +
                "FROM hq_control_commands WHERE org_id IN (:orgIds) GROUP BY org_id", params)) {
            cmdCountMap.put(String.valueOf(r.get("org_id")), new long[]{numLong(r.get("tot")), numLong(r.get("acked"))});
        }

        List<Map<String, Object>> rows = new ArrayList<>();
        for (Organization o : orgs) {
            LicenseRecord lic = licByOrg.get(o.getOrgId());
            int seats = lic != null ? lic.getStudentSeats() : 0;
            int teacherQuota = lic != null ? lic.getTeacherAccounts() : 0;
            long activeTeachers = teacherCountMap.getOrDefault(o.getOrgId(), 0L);
            long[] cmd = cmdCountMap.getOrDefault(o.getOrgId(), new long[]{0L, 0L});
            Map<String, Object> eval = platformService.evaluateLicense(lic);

            Map<String, Object> m = new LinkedHashMap<>();
            m.put("org_id", o.getOrgId());
            m.put("org_code", o.getOrgCode());
            m.put("school_name", o.getSchoolName());
            m.put("org_type", o.getOrgType());
            m.put("org_type_label", ORG_TYPE_LABELS.getOrDefault(o.getOrgType(), o.getOrgType()));
            m.put("region", o.getRegion());
            m.put("region_group", extractRegionGroup(o.getRegion()));
            m.put("status", o.getStatus());
            m.put("network_status", o.getNetworkStatus());
            m.put("device_auth_mode", o.getDeviceAuthMode());
            m.put("cloud_locked", o.isCloudLocked());
            m.put("sku", lic != null ? lic.getSku() : "未授权");
            m.put("license_type", lic != null ? lic.getLicenseType() : "none");
            m.put("license_type_label", lic != null ? LICENSE_TYPE_LABELS.getOrDefault(lic.getLicenseType(), lic.getLicenseType()) : "未授权");
            m.put("license_status", eval.get("effective_status"));
            m.put("student_seats", seats);
            m.put("online_seats", o.getOnlineSeats());
            m.put("seat_utilization_pct", pct(o.getOnlineSeats(), seats));
            m.put("active_teachers", activeTeachers);
            m.put("teacher_accounts", teacherQuota);
            m.put("point_balance", o.getPointBalance());
            m.put("total_recharged_points", o.getTotalRechargedPoints());
            m.put("total_consumed_points", o.getTotalConsumedPoints());
            m.put("expire_at", lic != null && lic.getExpireAt() != null ? lic.getExpireAt() : "永久有效");
            m.put("days_until_expiry", eval.get("days_until_expiry"));
            m.put("command_total", cmd[0]);
            m.put("command_acked", cmd[1]);
            m.put("command_ack_rate_pct", pct(cmd[1], cmd[0]));
            m.put("created_at", o.getCreatedAt());
            rows.add(m);
        }
        return rows;
    }

    private static Map<String, Object> emptyKpis() {
        Map<String, Object> k = new LinkedHashMap<>();
        for (String key : List.of(
                "total_orgs", "active_orgs", "online_orgs", "strict_hmac_orgs", "locked_orgs",
                "total_authorized_seats", "total_online_seats", "total_teacher_quota", "active_teachers",
                "total_point_balance", "total_recharged_points", "total_consumed_points",
                "expiring_in_30d", "expiring_in_90d", "expired_or_revoked"
        )) {
            k.put(key, 0L);
        }
        k.put("seat_utilization_pct", 0.0);
        k.put("teacher_utilization_pct", 0.0);
        k.put("point_consumption_rate_pct", 0.0);
        return k;
    }

    static String extractRegionGroup(String region) {
        if (region == null || region.isBlank()) return "未标注地区";
        String s = region.trim();
        Matcher m = REGION_GROUP_PATTERN.matcher(s);
        if (m.find()) {
            String p1 = m.group(1) != null ? m.group(1) : "";
            String p2 = m.group(2) != null ? m.group(2) : "";
            return (p1 + p2).trim();
        }
        return s.length() > 10 ? s.substring(0, 10) : s;
    }

    private static double pct(long part, long total) {
        if (total <= 0) return 0.0;
        return Math.round((part * 1000.0) / total) / 10.0;
    }

    private static long numLong(Object o) {
        if (o == null) return 0L;
        if (o instanceof Number n) return n.longValue();
        try { return Long.parseLong(o.toString()); } catch (Exception e) { return 0L; }
    }

    private static String safeLower(String s) {
        return s == null ? "" : s.toLowerCase();
    }

    private static String strVal(Object o) {
        return o == null ? "" : String.valueOf(o);
    }

    private static String csv(Object o) {
        if (o == null) return "";
        return "\"" + String.valueOf(o).replace("\"", "\"\"") + "\"";
    }
}
