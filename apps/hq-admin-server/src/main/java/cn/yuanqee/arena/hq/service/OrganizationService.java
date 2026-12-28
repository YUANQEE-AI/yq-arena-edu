package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.CreateOrgRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.OrgStatusRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.dto.HqDtos.UpdateOrgRequest;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.AuditLogRepository;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

/**
 * Multi-organization overview dashboard aggregation, lifecycle management, and device HMAC secret rotation.
 */
@Service
public class OrganizationService {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final AuditLogRepository auditRepo;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final RedisMiddlewareService redisMiddleware;
    private final AuditChainService auditChainService;
    private final LicenseVoucherService licenseVoucherService;
    private final LocalL1CacheService localL1Cache;
    private final TenantScopeGuard scopeGuard;

    public OrganizationService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            AuditLogRepository auditRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            LocalL1CacheService localL1Cache
    ) {
        this(orgRepo, licenseRepo, teacherRepo, packRepo, auditRepo, cryptoService, encryptionEngine,
                redisMiddleware, auditChainService, licenseVoucherService, localL1Cache, null);
    }

    @Autowired
    public OrganizationService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            AuditLogRepository auditRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            LocalL1CacheService localL1Cache,
            TenantScopeGuard scopeGuard
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.auditRepo = auditRepo;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.redisMiddleware = redisMiddleware;
        this.auditChainService = auditChainService;
        this.licenseVoucherService = licenseVoucherService;
        this.localL1Cache = localL1Cache;
        this.scopeGuard = scopeGuard;
    }

    public Map<String, Object> buildOverview(boolean refresh) {
        return localL1Cache.getOrLoadOverview(refresh, () -> computeOverview(refresh));
    }

    private Map<String, Object> computeOverview(boolean refresh) {
        if (!refresh) {
            Optional<Map<String, Object>> cached = redisMiddleware.getCachedOverview();
            if (cached.isPresent()) {
                return cached.get();
            }
        }
        Set<String> redisOnlineIds = redisMiddleware.getLiveOnlineOrgIds();
        List<Organization> orgs = TenantContext.isGlobalView()
                ? orgRepo.findAllByOrderByCreatedAtDesc()
                : orgRepo.findByTenantIdOrderByCreatedAtDesc(TenantContext.currentTenantId());
        Map<String, LicenseRecord> currentByOrg = loadCurrentLicensesByOrg();
        List<String> scopedOrgIds = orgs.stream().map(Organization::getOrgId).toList();
        Map<String, Long> activeTeachersByOrg = loadActiveTeacherCountsByOrg(scopedOrgIds);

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
            Map<String, Object> eval = licenseVoucherService.evaluateLicense(lic);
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

            Map<String, Object> serialized = serializeOrg(org, lic, activeTeachersByOrg.getOrDefault(org.getOrgId(), 0L), false);
            if (redisOnlineIds.contains(org.getOrgId())) {
                serialized.put("network_status", "online");
            }
            orgSummaries.add(serialized);
        }

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("total_orgs", totalOrgs);
        kpis.put("active_orgs", activeOrgs);
        kpis.put("online_orgs", onlineOrgs);
        kpis.put("total_authorized_seats", totalAuthorizedSeats);
        kpis.put("total_online_seats", totalOnlineSeats);
        long scopedTeachers = activeTeachersByOrg.values().stream().mapToLong(Long::longValue).sum();
        kpis.put("total_teachers", TenantContext.isGlobalView() ? teacherRepo.count() : scopedTeachers);
        kpis.put("total_packs", packRepo.count());
        kpis.put("total_point_balance", totalPointBalance);
        kpis.put("expiring_licenses", expiringCount);
        kpis.put("expired_or_revoked_licenses", expiredOrRevokedCount);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("tenant_id", TenantContext.isGlobalView() ? "all" : TenantContext.currentTenantId());
        resp.put("kpis", kpis);
        resp.put("sku_breakdown", skuCounts);
        resp.put("alerts", alerts);
        resp.put("organizations", orgSummaries);
        resp.put("recent_logs", auditRepo.findTop300ByOrderByCreatedAtDesc().stream()
                .filter(l -> TenantContext.matchesCurrentTenant(l.getTenantId()))
                .limit(12)
                .toList());
        redisMiddleware.putCachedOverview(resp);
        return resp;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listOrgs(String q, String status, int page, int size, boolean canSeeSecretPreview) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(200, size));
        Map<String, LicenseRecord> currentByOrg = loadCurrentLicensesByOrg();

        String kw = q != null ? q.trim().toLowerCase() : "";
        List<Map<String, Object>> list;
        PageMeta pageMeta;

        if (kw.isEmpty()) {
            boolean hasStatus = status != null && !status.isBlank() && !"all".equals(status);
            Page<Organization> pg;
            if (TenantContext.isGlobalView()) {
                pg = hasStatus
                        ? orgRepo.findByStatusOrderByCreatedAtDesc(status, PageRequest.of(safePage, safeSize))
                        : orgRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(safePage, safeSize));
            } else {
                String tid = TenantContext.currentTenantId();
                pg = hasStatus
                        ? orgRepo.findByTenantIdAndStatusOrderByCreatedAtDesc(tid, status, PageRequest.of(safePage, safeSize))
                        : orgRepo.findByTenantIdOrderByCreatedAtDesc(tid, PageRequest.of(safePage, safeSize));
            }
            List<String> pageOrgIds = pg.getContent().stream().map(Organization::getOrgId).toList();
            Map<String, Long> activeTeachersByOrg = loadActiveTeacherCountsByOrg(pageOrgIds);
            list = pg.getContent().stream()
                    .map(o -> serializeOrg(o, currentByOrg.get(o.getOrgId()), activeTeachersByOrg.getOrDefault(o.getOrgId(), 0L), canSeeSecretPreview))
                    .toList();
            pageMeta = new PageMeta(pg.getNumber(), pg.getSize(), pg.getTotalElements(), pg.getTotalPages());
        } else {
            List<Organization> baseList = TenantContext.isGlobalView()
                    ? orgRepo.findAllByOrderByCreatedAtDesc()
                    : orgRepo.findByTenantIdOrderByCreatedAtDesc(TenantContext.currentTenantId());
            List<Organization> filtered = baseList.stream()
                    .filter(o -> status == null || status.isBlank() || "all".equals(status) || status.equalsIgnoreCase(o.getStatus()))
                    .filter(o -> o.getSchoolName().toLowerCase().contains(kw)
                            || o.getOrgCode().toLowerCase().contains(kw)
                            || o.getServerSerial().toLowerCase().contains(kw)
                            || o.getRegion().toLowerCase().contains(kw))
                    .toList();
            int from = Math.min(safePage * safeSize, filtered.size());
            int to = Math.min(from + safeSize, filtered.size());
            List<Organization> pageSlice = filtered.subList(from, to);
            List<String> pageOrgIds = pageSlice.stream().map(Organization::getOrgId).toList();
            Map<String, Long> activeTeachersByOrg = loadActiveTeacherCountsByOrg(pageOrgIds);
            list = pageSlice.stream()
                    .map(o -> serializeOrg(o, currentByOrg.get(o.getOrgId()), activeTeachersByOrg.getOrDefault(o.getOrgId(), 0L), canSeeSecretPreview))
                    .toList();
            int totalPages = (int) Math.ceil((double) filtered.size() / safeSize);
            pageMeta = new PageMeta(safePage, safeSize, filtered.size(), totalPages);
        }

        return Map.of("ok", true, "organizations", list, "pagination", pageMeta);
    }

    @Transactional
    public Map<String, Object> createOrg(CreateOrgRequest body, CryptoService.TokenClaims actor) {
        String schoolName = body.schoolName().trim();
        String region = body.region().trim();
        String venueName = StringSupport.trimToEmpty(body.venueName()).isEmpty() ? "信息科技教室 1" : StringSupport.trimToEmpty(body.venueName());
        String serverSerial = StringSupport.trimToEmpty(body.serverSerial()).toUpperCase();
        String orgCode = StringSupport.trimToEmpty(body.orgCode()).toUpperCase();

        if (serverSerial.isEmpty()) {
            serverSerial = "YQSRV-" + UUID.randomUUID().toString().replace("-", "").substring(0, 4).toUpperCase()
                    + "-" + String.format("%04d", new Random().nextInt(9000) + 1000);
        }
        if (orgCode.isEmpty()) {
            orgCode = "ORG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();
        }
        String targetTenantId = TenantContext.currentWriteTenantId();
        if (scopeGuard != null) {
            scopeGuard.assertQuotaForNewOrg(targetTenantId);
        }
        final String checkSerial = serverSerial;
        final String checkCode = orgCode;
        if (TenantContext.runAsSystem(() -> orgRepo.findFirstByServerSerialHashIn(cryptoService.blindIndexCandidates("server_serial", checkSerial))).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "该服务器序列号已被其他单位绑定：" + serverSerial);
        }
        if (TenantContext.runAsSystem(() -> orgRepo.findFirstByOrgCodeHashIn(cryptoService.blindIndexCandidates("org_code", checkCode))).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "单位编码已存在：" + orgCode);
        }

        String authMode = "strict_hmac".equalsIgnoreCase(StringSupport.trimToEmpty(body.deviceAuthMode())) ? "strict_hmac" : "hybrid";
        String now = auditChainService.nowIso();
        Organization org = new Organization();
        org.setOrgId("org_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        org.setTenantId(targetTenantId);
        org.setOrgCode(orgCode);
        org.setSchoolName(schoolName);
        org.setOrgType(StringSupport.trimToEmpty(body.orgType()).isEmpty() ? "primary_school" : StringSupport.trimToEmpty(body.orgType()));
        org.setRegion(region);
        org.setCountryCode(StringSupport.trimToEmpty(body.countryCode()).isEmpty() ? "CN" : StringSupport.trimToEmpty(body.countryCode()).toUpperCase());
        org.setVenueName(venueName);
        org.setServerSerial(serverSerial);
        org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
        org.setDeviceAuthMode(authMode);
        org.setContactName(StringSupport.trimToEmpty(body.contactName()));
        org.setContactPhone(StringSupport.trimToEmpty(body.contactPhone()));
        org.setNotes(StringSupport.trimToEmpty(body.notes()));
        org.setNetworkStatus("offline");
        org.setClientVersion("3.0.0");
        org.setStatus("active");
        org.setCreatedAt(now);
        org.setUpdatedAt(now);
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "create_org", "新建合作单位「" + org.getSchoolName() + "」（编码 " + orgCode + "，序列号 " + serverSerial + "，认证模式 " + authMode + "）");
        Map<String, Object> serialized = serializeOrg(org, null, true);
        return Map.of("ok", true, "organization", serialized, "device_secret", org.getDeviceSecret());
    }

    @Transactional
    public Map<String, Object> updateOrg(String orgId, UpdateOrgRequest body, CryptoService.TokenClaims actor, boolean canSeeSecretPreview) {
        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "单位不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(org, "单位档案");
        }

        if (!StringSupport.trimToEmpty(body.schoolName()).isEmpty()) org.setSchoolName(StringSupport.trimToEmpty(body.schoolName()));
        if (!StringSupport.trimToEmpty(body.orgType()).isEmpty()) org.setOrgType(StringSupport.trimToEmpty(body.orgType()));
        if (!StringSupport.trimToEmpty(body.region()).isEmpty()) org.setRegion(StringSupport.trimToEmpty(body.region()));
        if (!StringSupport.trimToEmpty(body.venueName()).isEmpty()) org.setVenueName(StringSupport.trimToEmpty(body.venueName()));
        String serial = StringSupport.trimToEmpty(body.serverSerial()).toUpperCase();
        if (!serial.isEmpty() && !serial.equals(org.getServerSerial())) {
            if (orgRepo.findFirstByServerSerialHashIn(cryptoService.blindIndexCandidates("server_serial", serial)).isPresent()) {
                throw new BusinessException(ErrorCode.CONFLICT, "该设备序列号已被其他单位绑定");
            }
            org.setServerSerial(serial);
        }
        if (body.contactName() != null) org.setContactName(StringSupport.trimToEmpty(body.contactName()));
        if (body.contactPhone() != null) org.setContactPhone(StringSupport.trimToEmpty(body.contactPhone()));
        if (body.notes() != null) org.setNotes(StringSupport.trimToEmpty(body.notes()));
        if (body.deviceAuthMode() != null && Set.of("hybrid", "strict_hmac").contains(body.deviceAuthMode().trim().toLowerCase())) {
            String requestedMode = body.deviceAuthMode().trim().toLowerCase();
            if ("strict_hmac".equalsIgnoreCase(org.getDeviceAuthMode())
                    && !"strict_hmac".equals(requestedMode)
                    && !canInspectDeviceSecret(actor)) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "仅超级管理员或云控运维员可将设备认证模式从 strict_hmac 降级为 hybrid");
            }
            org.setDeviceAuthMode(requestedMode);
        }
        org.setUpdatedAt(auditChainService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        LicenseRecord cur = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
        auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "update_org", "更新单位档案「" + org.getSchoolName() + "」（序列号 " + org.getServerSerial() + "）");
        return Map.of("ok", true, "organization", serializeOrg(org, cur, canSeeSecretPreview));
    }

    @Transactional
    public Map<String, Object> updateOrgStatus(String orgId, OrgStatusRequest body, CryptoService.TokenClaims actor, boolean canSeeSecretPreview) {
        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "单位不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(org, "单位档案");
        }
        org.setStatus(body.status());
        org.setUpdatedAt(auditChainService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "update_org_status", "变更单位「" + org.getSchoolName() + "」状态为 " + body.status());
        LicenseRecord cur = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
        return Map.of("ok", true, "organization", serializeOrg(org, cur, canSeeSecretPreview));
    }

    @Transactional
    public Map<String, Object> rotateDeviceSecret(String orgId, String authMode, CryptoService.TokenClaims actor) {
        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "单位不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(org, "单位档案");
        }
        String nextSecret = encryptionEngine.generateDeviceSecret();
        org.setDeviceSecret(nextSecret);
        if (authMode != null && Set.of("hybrid", "strict_hmac").contains(authMode.trim().toLowerCase())) {
            org.setDeviceAuthMode(authMode.trim().toLowerCase());
        }
        org.setUpdatedAt(auditChainService.nowIso());
        orgRepo.save(org);
        redisMiddleware.evictBusinessCaches();

        auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "rotate_device_secret", "轮换「" + org.getSchoolName() + "」设备 HMAC 认证密钥（模式：" + org.getDeviceAuthMode() + "）");
        return Map.of(
                "ok", true,
                "org_id", org.getOrgId(),
                "server_serial", org.getServerSerial(),
                "device_auth_mode", org.getDeviceAuthMode(),
                "device_secret", nextSecret
        );
    }

    public boolean canInspectDeviceSecret(CryptoService.TokenClaims claims) {
        if (claims == null) return false;
        HqRole r = HqRole.fromCode(claims.role());
        return r == HqRole.SUPER_ADMIN || r == HqRole.OPS_OPERATOR;
    }

    public Map<String, Object> serializeOrg(Organization org, LicenseRecord lic, boolean includeSecretPreview) {
        return serializeOrg(org, lic, teacherRepo.countByOrgIdAndActiveTrue(org.getOrgId()), includeSecretPreview);
    }

    public Map<String, Object> serializeOrg(Organization org, LicenseRecord lic, long activeTeachers, boolean includeSecretPreview) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("org_id", org.getOrgId());
        m.put("tenant_id", TenantScopeGuard.normalizeTenantId(org.getTenantId()));
        m.put("org_code", org.getOrgCode());
        m.put("school_name", org.getSchoolName());
        m.put("org_type", org.getOrgType());
        m.put("region", org.getRegion());
        m.put("country_code", org.getCountryCode());
        m.put("school_code", org.getSchoolCode());
        m.put("channel_partner_id", org.getChannelPartnerId());
        m.put("city_agent_id", org.getCityAgentId());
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
        m.put("active_teachers", activeTeachers);
        m.put("current_license", lic != null ? licenseVoucherService.serializeLicense(lic) : null);
        m.put("created_at", org.getCreatedAt());
        m.put("updated_at", org.getUpdatedAt());
        return m;
    }

    private Map<String, LicenseRecord> loadCurrentLicensesByOrg() {
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findByCurrentTrueOrderByIssuedAtDesc()) {
            currentByOrg.putIfAbsent(lic.getOrgId(), lic);
        }
        return currentByOrg;
    }

    private Map<String, Long> loadActiveTeacherCountsByOrg(Collection<String> orgIds) {
        Map<String, Long> counts = new HashMap<>();
        List<Object[]> rows;
        if (orgIds == null) {
            rows = teacherRepo.countActiveGroupedByOrg();
        } else if (orgIds.isEmpty()) {
            return counts;
        } else {
            rows = teacherRepo.countActiveGroupedByOrgIn(orgIds);
        }
        for (Object[] row : rows) {
            counts.put(String.valueOf(row[0]), ((Number) row[1]).longValue());
        }
        return counts;
    }
}
