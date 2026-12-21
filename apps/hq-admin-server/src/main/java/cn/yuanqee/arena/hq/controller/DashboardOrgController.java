package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.*;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "总览大盘与合作单位管理", description = "全平台统计大盘（Redis 密文缓存）与合作单位档案、设备认证密钥管理")
public class DashboardOrgController {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final AuditLogRepository auditRepo;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final HqPlatformService platformService;
    private final RedisMiddlewareService redisMiddleware;

    public DashboardOrgController(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            AuditLogRepository auditRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            HqPlatformService platformService,
            RedisMiddlewareService redisMiddleware
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.auditRepo = auditRepo;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.platformService = platformService;
        this.redisMiddleware = redisMiddleware;
    }

    @GetMapping("/dashboard/overview")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取全平台多单位总览大盘（30s Redis 密文缓存）")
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
            if ("suspended".equalsIgnoreCase(org.getStatus()) || org.isCloudLocked()) {
                alerts.add(Map.of(
                        "level", "danger",
                        "org_id", org.getOrgId(),
                        "school_name", org.getSchoolName(),
                        "sku", lic != null ? lic.getSku() : "—",
                        "message", org.isCloudLocked() ? "单位服务已被云控远程锁定" : "单位服务已被总部暂停"
                ));
            }

            orgSummaries.add(serializeOrg(org, lic, false));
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
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页查询合作单位列表（支持状态与关键字检索）")
    public Map<String, Object> listOrgs(
            HttpServletRequest req,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String status,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "100") int size
    ) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(200, size));
        boolean canSeeSecretPreview = canInspectDeviceSecret(req);

        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findAllByOrderByIssuedAtDesc()) {
            if (lic.isCurrent() && !currentByOrg.containsKey(lic.getOrgId())) {
                currentByOrg.put(lic.getOrgId(), lic);
            }
        }

        String kw = q != null ? q.trim().toLowerCase() : "";
        List<Map<String, Object>> list;
        PageMeta pageMeta;

        if (kw.isEmpty()) {
            Page<Organization> pg = (status != null && !status.isBlank() && !"all".equals(status))
                    ? orgRepo.findByStatusOrderByCreatedAtDesc(status, PageRequest.of(safePage, safeSize))
                    : orgRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(safePage, safeSize));
            list = pg.getContent().stream()
                    .map(o -> serializeOrg(o, currentByOrg.get(o.getOrgId()), canSeeSecretPreview))
                    .toList();
            pageMeta = new PageMeta(pg.getNumber(), pg.getSize(), pg.getTotalElements(), pg.getTotalPages());
        } else {
            List<Organization> filtered = orgRepo.findAllByOrderByCreatedAtDesc().stream()
                    .filter(o -> status == null || status.isBlank() || "all".equals(status) || status.equalsIgnoreCase(o.getStatus()))
                    .filter(o -> o.getSchoolName().toLowerCase().contains(kw)
                            || o.getOrgCode().toLowerCase().contains(kw)
                            || o.getServerSerial().toLowerCase().contains(kw)
                            || o.getRegion().toLowerCase().contains(kw))
                    .toList();
            int from = Math.min(safePage * safeSize, filtered.size());
            int to = Math.min(from + safeSize, filtered.size());
            list = filtered.subList(from, to).stream()
                    .map(o -> serializeOrg(o, currentByOrg.get(o.getOrgId()), canSeeSecretPreview))
                    .toList();
            int totalPages = (int) Math.ceil((double) filtered.size() / safeSize);
            pageMeta = new PageMeta(safePage, safeSize, filtered.size(), totalPages);
        }

        return Map.of("ok", true, "organizations", list, "pagination", pageMeta);
    }

    @PostMapping("/orgs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "create_org", ttlSeconds = 8, message = "正在创建单位，请勿重复提交")
    @AuditAction(action = "create_org")
    @Operation(summary = "新建合作单位并自动生成专属设备 HMAC 认证密钥")
    public Map<String, Object> createOrg(
            HttpServletRequest req,
            @Valid @RequestBody CreateOrgRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String schoolName = body.schoolName().trim();
        String region = body.region().trim();
        String venueName = str(body.venueName()).isEmpty() ? "信息科技教室 1" : str(body.venueName());
        String serverSerial = str(body.serverSerial()).toUpperCase();
        String orgCode = str(body.orgCode()).toUpperCase();

        if (serverSerial.isEmpty()) {
            serverSerial = "YQSRV-" + UUID.randomUUID().toString().replace("-", "").substring(0, 4).toUpperCase()
                    + "-" + String.format("%04d", new Random().nextInt(9000) + 1000);
        }
        if (orgCode.isEmpty()) {
            orgCode = "ORG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();
        }
        if (orgRepo.findByServerSerialHash(cryptoService.blindIndex("server_serial", serverSerial)).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "该服务器序列号已被其他单位绑定：" + serverSerial);
        }
        if (orgRepo.findByOrgCodeHash(cryptoService.blindIndex("org_code", orgCode)).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "单位编码已存在：" + orgCode);
        }

        String authMode = "strict_hmac".equalsIgnoreCase(str(body.deviceAuthMode())) ? "strict_hmac" : "hybrid";
        String now = platformService.nowIso();
        Organization org = new Organization();
        org.setOrgId("org_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        org.setOrgCode(orgCode);
        org.setSchoolName(schoolName);
        org.setOrgType(str(body.orgType()).isEmpty() ? "primary_school" : str(body.orgType()));
        org.setRegion(region);
        org.setCountryCode(str(body.countryCode()).isEmpty() ? "CN" : str(body.countryCode()).toUpperCase());
        org.setVenueName(venueName);
        org.setServerSerial(serverSerial);
        org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
        org.setDeviceAuthMode(authMode);
        org.setContactName(str(body.contactName()));
        org.setContactPhone(str(body.contactPhone()));
        org.setNotes(str(body.notes()));
        org.setNetworkStatus("offline");
        org.setClientVersion("3.0.0");
        org.setStatus("active");
        org.setCreatedAt(now);
        org.setUpdatedAt(now);
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "create_org", "新建合作单位「" + org.getSchoolName() + "」（编码 " + orgCode + "，序列号 " + serverSerial + "，认证模式 " + authMode + "）");
        Map<String, Object> serialized = serializeOrg(org, null, true);
        return Map.of("ok", true, "organization", serialized, "device_secret", org.getDeviceSecret());
    }

    @PutMapping("/orgs/{orgId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "更新合作单位档案与设备 HMAC 认证模式")
    public Map<String, Object> updateOrg(
            HttpServletRequest req,
            @PathVariable String orgId,
            @Valid @RequestBody UpdateOrgRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "单位不存在"));

        if (!str(body.schoolName()).isEmpty()) org.setSchoolName(str(body.schoolName()));
        if (!str(body.orgType()).isEmpty()) org.setOrgType(str(body.orgType()));
        if (!str(body.region()).isEmpty()) org.setRegion(str(body.region()));
        if (!str(body.venueName()).isEmpty()) org.setVenueName(str(body.venueName()));
        String serial = str(body.serverSerial()).toUpperCase();
        if (!serial.isEmpty() && !serial.equals(org.getServerSerial())) {
            if (orgRepo.findByServerSerialHash(cryptoService.blindIndex("server_serial", serial)).isPresent()) {
                throw new BusinessException(ErrorCode.CONFLICT, "该设备序列号已被其他单位绑定");
            }
            org.setServerSerial(serial);
        }
        if (body.contactName() != null) org.setContactName(str(body.contactName()));
        if (body.contactPhone() != null) org.setContactPhone(str(body.contactPhone()));
        if (body.notes() != null) org.setNotes(str(body.notes()));
        if (body.deviceAuthMode() != null && Set.of("hybrid", "strict_hmac").contains(body.deviceAuthMode().trim().toLowerCase())) {
            org.setDeviceAuthMode(body.deviceAuthMode().trim().toLowerCase());
        }
        org.setUpdatedAt(platformService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        LicenseRecord cur = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "update_org", "更新单位档案「" + org.getSchoolName() + "」（序列号 " + org.getServerSerial() + "）");
        return Map.of("ok", true, "organization", serializeOrg(org, cur, canInspectDeviceSecret(req)));
    }

    @PatchMapping("/orgs/{orgId}/status")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "变更单位服务状态（active / suspended / archived）")
    public Map<String, Object> updateOrgStatus(
            HttpServletRequest req,
            @PathVariable String orgId,
            @Valid @RequestBody OrgStatusRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "单位不存在"));
        org.setStatus(body.status());
        org.setUpdatedAt(platformService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "update_org_status", "变更单位「" + org.getSchoolName() + "」状态为 " + body.status());
        LicenseRecord cur = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
        return Map.of("ok", true, "organization", serializeOrg(org, cur, canInspectDeviceSecret(req)));
    }

    @PostMapping("/orgs/{orgId}/rotate-device-secret")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "轮换指定学校的校端 HMAC 设备认证密钥")
    public Map<String, Object> rotateDeviceSecret(
            HttpServletRequest req,
            @PathVariable String orgId,
            @RequestParam(required = false) String authMode
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "单位不存在"));
        String nextSecret = encryptionEngine.generateDeviceSecret();
        org.setDeviceSecret(nextSecret);
        if (authMode != null && Set.of("hybrid", "strict_hmac").contains(authMode.trim().toLowerCase())) {
            org.setDeviceAuthMode(authMode.trim().toLowerCase());
        }
        org.setUpdatedAt(platformService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "rotate_device_secret", "轮换「" + org.getSchoolName() + "」设备 HMAC 认证密钥（模式：" + org.getDeviceAuthMode() + "）");
        return Map.of(
                "ok", true,
                "org_id", org.getOrgId(),
                "server_serial", org.getServerSerial(),
                "device_auth_mode", org.getDeviceAuthMode(),
                "device_secret", nextSecret
        );
    }

    private boolean canInspectDeviceSecret(HttpServletRequest req) {
        CryptoService.TokenClaims c = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        if (c == null) return false;
        HqRole r = HqRole.fromCode(c.role());
        return r == HqRole.SUPER_ADMIN || r == HqRole.OPS_OPERATOR;
    }

    private Map<String, Object> serializeOrg(Organization org, LicenseRecord lic, boolean includeSecretPreview) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("org_id", org.getOrgId());
        m.put("org_code", org.getOrgCode());
        m.put("school_name", org.getSchoolName());
        m.put("org_type", org.getOrgType());
        m.put("region", org.getRegion());
        m.put("country_code", org.getCountryCode());
        m.put("venue_name", org.getVenueName());
        m.put("server_serial", org.getServerSerial());
        m.put("device_auth_mode", org.getDeviceAuthMode());
        if (includeSecretPreview && org.getDeviceSecret() != null && org.getDeviceSecret().length() > 12) {
            m.put("device_secret_masked", org.getDeviceSecret().substring(0, 10) + "••••••"
                    + org.getDeviceSecret().substring(org.getDeviceSecret().length() - 4));
        }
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

    private static String str(String s) {
        return s == null ? "" : s.trim();
    }
}
