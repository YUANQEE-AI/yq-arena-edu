package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/v1")
public class DashboardOrgController {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final AuditLogRepository auditRepo;
    private final CryptoService cryptoService;
    private final HqPlatformService platformService;
    private final RedisMiddlewareService redisMiddleware;

    public DashboardOrgController(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            AuditLogRepository auditRepo,
            CryptoService cryptoService,
            HqPlatformService platformService,
            RedisMiddlewareService redisMiddleware
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.auditRepo = auditRepo;
        this.cryptoService = cryptoService;
        this.platformService = platformService;
        this.redisMiddleware = redisMiddleware;
    }

    @GetMapping("/dashboard/overview")
    public Map<String, Object> overview(@RequestParam(required = false, defaultValue = "false") boolean refresh) {
        if (!refresh) {
            Optional<Map<String, Object>> cached = redisMiddleware.getCachedOverview();
            if (cached.isPresent()) {
                return cached.get();
            }
        }
        Set<String> redisOnlineIds = redisMiddleware.getLiveOnlineOrgIds();
        List<Organization> orgs = orgRepo.findAllByOrderByCreatedAtDesc();
        List<LicenseRecord> allLicenses = licenseRepo.findAllByOrderByIssuedAtDesc();
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : allLicenses) {
            if (lic.isCurrent() && !currentByOrg.containsKey(lic.getOrgId())) {
                currentByOrg.put(lic.getOrgId(), lic);
            }
        }

        int totalOrgs = orgs.size();
        int activeOrgs = 0;
        int onlineOrgs = 0;
        int totalAuthorizedSeats = 0;
        int totalOnlineSeats = 0;
        int totalPointBalance = 0;
        int expiringCount = 0;
        int expiredOrRevokedCount = 0;
        Map<String, Integer> skuCounts = new LinkedHashMap<>();
        skuCounts.put("EDU-H1", 0);
        skuCounts.put("EDU-S1", 0);
        skuCounts.put("EDU-Y1", 0);
        skuCounts.put("DEMO-KIT", 0);

        List<Map<String, Object>> alerts = new ArrayList<>();
        List<Map<String, Object>> orgSummaries = new ArrayList<>();

        for (Organization org : orgs) {
            if ("active".equalsIgnoreCase(org.getStatus())) activeOrgs++;
            if ("online".equalsIgnoreCase(org.getNetworkStatus()) || redisOnlineIds.contains(org.getOrgId())) onlineOrgs++;
            totalOnlineSeats += org.getOnlineSeats();
            totalPointBalance += org.getPointBalance();

            LicenseRecord lic = currentByOrg.get(org.getOrgId());
            Map<String, Object> eval = platformService.evaluateLicense(lic);
            String effStatus = String.valueOf(eval.get("effective_status"));

            if (lic != null) {
                totalAuthorizedSeats += lic.getStudentSeats();
                skuCounts.computeIfPresent(lic.getSku(), (k, v) -> v + 1);
                if ("expiring".equals(effStatus)) {
                    expiringCount++;
                    alerts.add(Map.of(
                            "level", "warn",
                            "org_id", org.getOrgId(),
                            "school_name", org.getSchoolName(),
                            "sku", lic.getSku(),
                            "message", "授权将于 " + lic.getExpireAt() + " 到期（剩余 " + eval.get("days_until_expiry") + " 天）"
                    ));
                } else if ("expired".equals(effStatus) || "revoked".equals(effStatus)) {
                    expiredOrRevokedCount++;
                    alerts.add(Map.of(
                            "level", "danger",
                            "org_id", org.getOrgId(),
                            "school_name", org.getSchoolName(),
                            "sku", lic.getSku(),
                            "message", "revoked".equals(effStatus) ? "授权已被吊销" : "授权已到期（" + lic.getExpireAt() + "）"
                    ));
                }
            } else {
                alerts.add(Map.of(
                        "level", "warn",
                        "org_id", org.getOrgId(),
                        "school_name", org.getSchoolName(),
                        "sku", "—",
                        "message", "尚未签发正式授权"
                ));
            }
            if ("suspended".equalsIgnoreCase(org.getStatus())) {
                alerts.add(Map.of(
                        "level", "danger",
                        "org_id", org.getOrgId(),
                        "school_name", org.getSchoolName(),
                        "sku", lic != null ? lic.getSku() : "—",
                        "message", "单位服务已被总部暂停"
                ));
            }

            orgSummaries.add(serializeOrg(org, lic));
        }

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("total_orgs", totalOrgs);
        kpis.put("active_orgs", activeOrgs);
        kpis.put("online_orgs", onlineOrgs);
        kpis.put("total_authorized_seats", totalAuthorizedSeats);
        kpis.put("total_online_seats", totalOnlineSeats);
        kpis.put("total_teachers", teacherRepo.count());
        kpis.put("total_packs", packRepo.count());
        kpis.put("total_point_balance", totalPointBalance);
        kpis.put("expiring_licenses", expiringCount);
        kpis.put("expired_or_revoked_licenses", expiredOrRevokedCount);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("kpis", kpis);
        resp.put("sku_breakdown", skuCounts);
        resp.put("alerts", alerts);
        resp.put("organizations", orgSummaries);
        resp.put("recent_logs", auditRepo.findTop300ByOrderByCreatedAtDesc().stream().limit(12).toList());
        redisMiddleware.putCachedOverview(resp);
        return resp;
    }

    @GetMapping("/orgs")
    public Map<String, Object> listOrgs(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String status
    ) {
        List<Organization> orgs = orgRepo.findAllByOrderByCreatedAtDesc();
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findAllByOrderByIssuedAtDesc()) {
            if (lic.isCurrent() && !currentByOrg.containsKey(lic.getOrgId())) {
                currentByOrg.put(lic.getOrgId(), lic);
            }
        }
        String kw = q != null ? q.trim().toLowerCase() : "";
        List<Map<String, Object>> list = orgs.stream()
                .filter(o -> status == null || status.isBlank() || "all".equals(status) || status.equalsIgnoreCase(o.getStatus()))
                .filter(o -> kw.isEmpty()
                        || o.getSchoolName().toLowerCase().contains(kw)
                        || o.getOrgCode().toLowerCase().contains(kw)
                        || o.getServerSerial().toLowerCase().contains(kw)
                        || o.getRegion().toLowerCase().contains(kw))
                .map(o -> serializeOrg(o, currentByOrg.get(o.getOrgId())))
                .toList();
        return Map.of("ok", true, "organizations", list);
    }

    @PostMapping("/orgs")
    public ResponseEntity<Map<String, Object>> createOrg(
            HttpServletRequest req,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String schoolName = str(body.get("school_name"));
        String region = str(body.get("region"));
        String venueName = str(body.get("venue_name"));
        String serverSerial = str(body.get("server_serial")).toUpperCase();
        String orgCode = str(body.get("org_code")).toUpperCase();

        if (schoolName.isEmpty() || region.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "请填写单位/学校名称与所属地区"));
        }
        if (venueName.isEmpty()) venueName = "信息科技教室 1";
        if (serverSerial.isEmpty()) {
            serverSerial = "YQSRV-" + UUID.randomUUID().toString().replace("-", "").substring(0, 4).toUpperCase()
                    + "-" + String.format("%04d", new Random().nextInt(9000) + 1000);
        }
        if (orgCode.isEmpty()) {
            orgCode = "ORG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();
        }
        if (orgRepo.findByServerSerialHash(cryptoService.blindIndex("server_serial", serverSerial)).isPresent()) {
            return ResponseEntity.status(409).body(Map.of("ok", false, "message", "该服务器序列号已被其他单位绑定：" + serverSerial));
        }
        if (orgRepo.findByOrgCodeHash(cryptoService.blindIndex("org_code", orgCode)).isPresent()) {
            return ResponseEntity.status(409).body(Map.of("ok", false, "message", "单位编码已存在：" + orgCode));
        }

        String now = platformService.nowIso();
        Organization org = new Organization();
        org.setOrgId("org_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        org.setOrgCode(orgCode);
        org.setSchoolName(schoolName);
        org.setOrgType(str(body.get("org_type")).isEmpty() ? "primary_school" : str(body.get("org_type")));
        org.setRegion(region);
        org.setCountryCode(str(body.get("country_code")).isEmpty() ? "CN" : str(body.get("country_code")).toUpperCase());
        org.setVenueName(venueName);
        org.setServerSerial(serverSerial);
        org.setContactName(str(body.get("contact_name")));
        org.setContactPhone(str(body.get("contact_phone")));
        org.setNotes(str(body.get("notes")));
        org.setNetworkStatus("offline");
        org.setClientVersion("2.0.0");
        org.setStatus("active");
        org.setCreatedAt(now);
        org.setUpdatedAt(now);
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "create_org", "新建合作单位「" + org.getSchoolName() + "」（编码 " + orgCode + "，序列号 " + serverSerial + "）");
        return ResponseEntity.ok(Map.of("ok", true, "organization", serializeOrg(org, null)));
    }

    @PutMapping("/orgs/{orgId}")
    public ResponseEntity<Map<String, Object>> updateOrg(
            HttpServletRequest req,
            @PathVariable String orgId,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(orgId).orElse(null);
        if (org == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "单位不存在"));
        }

        String schoolName = str(body.get("school_name"));
        if (!schoolName.isEmpty()) org.setSchoolName(schoolName);
        String orgType = str(body.get("org_type"));
        if (!orgType.isEmpty()) org.setOrgType(orgType);
        String region = str(body.get("region"));
        if (!region.isEmpty()) org.setRegion(region);
        String venue = str(body.get("venue_name"));
        if (!venue.isEmpty()) org.setVenueName(venue);
        String serial = str(body.get("server_serial")).toUpperCase();
        if (!serial.isEmpty() && !serial.equals(org.getServerSerial())) {
            if (orgRepo.findByServerSerialHash(cryptoService.blindIndex("server_serial", serial)).isPresent()) {
                return ResponseEntity.status(409).body(Map.of("ok", false, "message", "该设备序列号已被其他单位绑定"));
            }
            org.setServerSerial(serial);
        }
        if (body.containsKey("contact_name")) org.setContactName(str(body.get("contact_name")));
        if (body.containsKey("contact_phone")) org.setContactPhone(str(body.get("contact_phone")));
        if (body.containsKey("notes")) org.setNotes(str(body.get("notes")));
        org.setUpdatedAt(platformService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        LicenseRecord cur = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "update_org", "更新单位档案「" + org.getSchoolName() + "」（序列号 " + org.getServerSerial() + "）");
        return ResponseEntity.ok(Map.of("ok", true, "organization", serializeOrg(org, cur)));
    }

    @PatchMapping("/orgs/{orgId}/status")
    public ResponseEntity<Map<String, Object>> updateOrgStatus(
            HttpServletRequest req,
            @PathVariable String orgId,
            @RequestBody Map<String, String> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(orgId).orElse(null);
        if (org == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "单位不存在"));
        }
        String nextStatus = body.getOrDefault("status", "active");
        if (!Set.of("active", "suspended", "archived").contains(nextStatus)) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "无效状态"));
        }
        org.setStatus(nextStatus);
        org.setUpdatedAt(platformService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "update_org_status", "变更单位「" + org.getSchoolName() + "」状态为 " + nextStatus);
        LicenseRecord cur = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
        return ResponseEntity.ok(Map.of("ok", true, "organization", serializeOrg(org, cur)));
    }

    private Map<String, Object> serializeOrg(Organization org, LicenseRecord lic) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("org_id", org.getOrgId());
        m.put("org_code", org.getOrgCode());
        m.put("school_name", org.getSchoolName());
        m.put("org_type", org.getOrgType());
        m.put("region", org.getRegion());
        m.put("country_code", org.getCountryCode());
        m.put("venue_name", org.getVenueName());
        m.put("server_serial", org.getServerSerial());
        m.put("contact_name", org.getContactName());
        m.put("contact_phone", org.getContactPhone());
        m.put("network_status", org.getNetworkStatus());
        m.put("client_version", org.getClientVersion());
        m.put("online_seats", org.getOnlineSeats());
        m.put("last_heartbeat_at", org.getLastHeartbeatAt());
        m.put("status", org.getStatus());
        m.put("cloud_locked", org.isCloudLocked());
        m.put("cloud_lock_reason", org.getCloudLockReason());
        m.put("cloud_announcement", org.getCloudAnnouncement());
        m.put("last_control_sync_at", org.getLastControlSyncAt());
        m.put("point_balance", org.getPointBalance());
        m.put("total_recharged_points", org.getTotalRechargedPoints());
        m.put("total_consumed_points", org.getTotalConsumedPoints());
        m.put("notes", org.getNotes());
        m.put("active_teachers", teacherRepo.countByOrgIdAndActiveTrue(org.getOrgId()));
        m.put("current_license", lic != null ? platformService.serializeLicense(lic) : null);
        m.put("created_at", org.getCreatedAt());
        m.put("updated_at", org.getUpdatedAt());
        return m;
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o).trim();
    }
}
