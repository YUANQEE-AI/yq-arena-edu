package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.ApproveLicenseApplicationRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.LicenseApplyRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.dto.HqDtos.RejectLicenseApplicationRequest;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.LicenseApplication;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.LicenseApplicationRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;

/**
 * Self-service serial-number license applications submitted by school host desktops,
 * with HQ approval creating/binding the organization, issuing a signed license,
 * and dispatching a PUSH_LICENSE cloud control command.
 */
@Service
public class LicenseApplicationService {

    private static final Set<String> ALLOWED_LIC_TYPES = Set.of("perpetual", "subscription", "metered", "demo");

    private final LicenseApplicationRepository appRepo;
    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final LicenseVoucherService licenseVoucherService;
    private final DeviceHeartbeatService deviceHeartbeatService;
    private final OrganizationService organizationService;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;
    private final TenantScopeGuard scopeGuard;
    private final TenantRepository tenantRepo;

    public LicenseApplicationService(
            LicenseApplicationRepository appRepo,
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            OrganizationService organizationService,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this(appRepo, orgRepo, licenseRepo, cryptoService, encryptionEngine, licenseVoucherService,
                deviceHeartbeatService, organizationService, auditChainService, redisMiddleware, objectMapper, null, null);
    }

    @Autowired
    public LicenseApplicationService(
            LicenseApplicationRepository appRepo,
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            OrganizationService organizationService,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper,
            TenantScopeGuard scopeGuard,
            TenantRepository tenantRepo
    ) {
        this.appRepo = appRepo;
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.licenseVoucherService = licenseVoucherService;
        this.deviceHeartbeatService = deviceHeartbeatService;
        this.organizationService = organizationService;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
        this.scopeGuard = scopeGuard;
        this.tenantRepo = tenantRepo;
    }

    @Transactional
    public Map<String, Object> submitApplication(LicenseApplyRequest body) {
        String serial = body.serverSerial().trim().toUpperCase();
        String serialHash = cryptoService.blindIndex("server_serial", serial);
        List<String> serialCandidates = cryptoService.blindIndexCandidates("server_serial", serial);
        String now = auditChainService.nowIso();

        String reqType = normalizeLicenseType(body.requestedLicenseType());
        int reqSeats = body.requestedSeats() != null ? body.requestedSeats() : 45;
        int reqTeachers = body.requestedTeachers() != null ? body.requestedTeachers() : 5;
        List<String> reqPacks = normalizePacks(body.requestedPacks());
        String venue = StringSupport.trimToEmpty(body.venueName()).isEmpty()
                ? "信息科技教室 1"
                : StringSupport.trimToEmpty(body.venueName());
        String region = StringSupport.trimToEmpty(body.region()).isEmpty()
                ? "中国大陆"
                : StringSupport.trimToEmpty(body.region());
        String countryCode = StringSupport.trimToEmpty(body.countryCode()).isEmpty()
                ? "CN"
                : StringSupport.trimToEmpty(body.countryCode()).toUpperCase();
        String orgType = StringSupport.trimToEmpty(body.orgType()).isEmpty()
                ? "primary_school"
                : StringSupport.trimToEmpty(body.orgType());

        // Optional multi-tenant routing via tenant_code / channel invite code
        String targetTenantId = TenantContext.DEFAULT_TENANT_ID;
        String resolvedTenantCode = null;
        String resolvedTenantName = null;
        String rawTenantCode = StringSupport.trimToEmpty(body.tenantCode());
        if (!rawTenantCode.isEmpty() && tenantRepo != null) {
            Tenant matched = TenantContext.runAsSystem(() ->
                    tenantRepo.findByTenantCodeIgnoreCase(rawTenantCode).orElse(null));
            if (matched == null) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "未找到对应的租户/渠道邀请码「" + rawTenantCode + "」，请核对后重试或留空直交总部");
            }
            if (!"active".equalsIgnoreCase(matched.getStatus())) {
                throw new BusinessException(ErrorCode.FORBIDDEN,
                        "该租户/渠道（" + matched.getTenantName() + "）当前已暂停服务，请联系商务核实");
            }
            targetTenantId = matched.getTenantId();
            resolvedTenantCode = matched.getTenantCode();
            resolvedTenantName = matched.getTenantName();
        }

        Optional<LicenseApplication> existingPending = TenantContext.runAsSystem(() ->
                appRepo.findFirstByServerSerialHashInAndStatusOrderByCreatedAtDesc(serialCandidates, "pending"));
        if (existingPending.isPresent()) {
            LicenseApplication existing = existingPending.get();
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("already_pending", true);
            resp.put("application_id", existing.getApplicationId());
            resp.put("tenant_id", TenantScopeGuard.normalizeTenantId(existing.getTenantId()));
            resp.put("server_serial", existing.getServerSerial());
            resp.put("status", existing.getStatus());
            resp.put("application", serializePublicStatusApplication(existing));
            resp.put("message", "该设备序列号已有待审批的许可申请（单号 " + existing.getApplicationId() + "），请等待总管理后台审批");
            return resp;
        }

        LicenseApplication app = new LicenseApplication();
        app.setApplicationId("APP-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase());
        app.setTenantId(targetTenantId);
        app.setServerSerial(serial);
        app.setServerSerialHash(serialHash);
        app.setPendingSerialHash(serialHash);
        app.setStatus("pending");
        app.setCreatedAt(now);

        app.setSchoolName(body.schoolName().trim());
        app.setVenueName(venue);
        app.setOrgType(orgType);
        app.setRegion(region);
        app.setCountryCode(countryCode);
        app.setContactName(StringSupport.trimToEmpty(body.contactName()));
        app.setContactPhone(StringSupport.trimToEmpty(body.contactPhone()));
        app.setRequestedLicenseType(reqType);
        app.setRequestedSeats(Math.max(10, Math.min(200, reqSeats)));
        app.setRequestedTeachers(Math.max(1, Math.min(50, reqTeachers)));
        app.setRequestedPacksJson(writePacksJson(reqPacks));
        app.setClientVersion(StringSupport.trimToEmpty(body.clientVersion()));
        app.setNote(StringSupport.trimToEmpty(body.note()));
        app.setUpdatedAt(now);

        final String finalTenantId = targetTenantId;
        final String finalTenantName = resolvedTenantName;
        LicenseApplication saved = TenantContext.runInTenant(finalTenantId, () -> {
            LicenseApplication s = appRepo.saveAndFlush(app);
            auditChainService.logAudit(
                    s.getOrgId(),
                    s.getSchoolName(),
                    "school_node",
                    "system",
                    "license_application_submit",
                    "校端主机提交序列号许可申请 " + s.getApplicationId()
                            + "（序列号 " + serial + "，" + reqType + " / " + s.getRequestedSeats() + " 席"
                            + (finalTenantName != null ? ("，归属租户=" + finalTenantName) : "") + "）"
            );
            return s;
        });
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("already_pending", false);
        resp.put("application_id", saved.getApplicationId());
        resp.put("tenant_id", finalTenantId);
        if (resolvedTenantCode != null) {
            resp.put("tenant_code", resolvedTenantCode);
            resp.put("tenant_name", resolvedTenantName);
        }
        resp.put("server_serial", saved.getServerSerial());
        resp.put("status", saved.getStatus());
        resp.put("application", serializePublicStatusApplication(saved));
        resp.put("message", resolvedTenantName != null
                ? ("已提交序列号许可申请（单号 " + saved.getApplicationId() + "），已路由至「" + resolvedTenantName + "」等待审批")
                : ("已提交序列号许可申请（单号 " + saved.getApplicationId() + "），等待总管理后台审批签发"));
        return resp;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> queryStatusBySerial(String serverSerial) {
        String serial = serverSerial == null ? "" : serverSerial.trim().toUpperCase();
        if (serial.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "缺少 server_serial 参数");
        }
        return DataSourceRoutingContext.executeOnPrimary(() -> {
            List<String> serialCandidates = cryptoService.blindIndexCandidates("server_serial", serial);
            Optional<Organization> optOrg = orgRepo.findFirstByServerSerialHashIn(serialCandidates);
            boolean registered = optOrg.isPresent();
            boolean hasActiveLicense = false;
            String activeLicenseId = null;
            if (optOrg.isPresent()) {
                LicenseRecord lic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(optOrg.get().getOrgId()).orElse(null);
                if (lic != null && "active".equalsIgnoreCase(lic.getStatus())) {
                    hasActiveLicense = true;
                    activeLicenseId = lic.getLicenseId();
                }
            }

            Optional<LicenseApplication> latest = appRepo.findFirstByServerSerialHashInOrderByCreatedAtDesc(serialCandidates);
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("server_serial", serial);
            resp.put("registered", registered);
            resp.put("has_active_license", hasActiveLicense);
            resp.put("active_license_id", activeLicenseId);
            if (latest.isEmpty()) {
                resp.put("status", "none");
                resp.put("application", null);
            } else {
                LicenseApplication app = latest.get();
                resp.put("status", app.getStatus());
                resp.put("application_id", app.getApplicationId());
                resp.put("issued_license_id", app.getIssuedLicenseId());
                if (app.getReviewNote() != null && !app.getReviewNote().isBlank()) {
                    resp.put("review_note", app.getReviewNote());
                }
                resp.put("updated_at", app.getUpdatedAt());
                resp.put("application", serializePublicStatusApplication(app));
            }
            return resp;
        });
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listApplications(String status) {
        return listApplications(status, 0, 200);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listApplications(String status, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        String filter = status == null ? "" : status.trim().toLowerCase();
        List<LicenseApplication> allApps = (!filter.isEmpty() && !"all".equals(filter))
                ? appRepo.findByStatusOrderByCreatedAtDesc(filter, PageRequest.of(0, 500)).getContent()
                : appRepo.findAllPendingFirst(PageRequest.of(0, 500)).getContent();
        List<LicenseApplication> scoped = allApps.stream()
                .filter(a -> TenantContext.matchesCurrentTenant(a.getTenantId()))
                .toList();
        int from = Math.min(safePage * safeSize, scoped.size());
        int to = Math.min(from + safeSize, scoped.size());
        int totalPages = (int) Math.ceil((double) scoped.size() / safeSize);
        long pendingCount = scoped.stream().filter(a -> "pending".equalsIgnoreCase(a.getStatus())).count();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("pending_count", pendingCount);
        resp.put("applications", scoped.subList(from, to).stream().map(this::serializeApplication).toList());
        resp.put("pagination", new PageMeta(safePage, safeSize, scoped.size(), totalPages));
        return resp;
    }

    @Transactional
    public Map<String, Object> approveApplication(
            String applicationId,
            ApproveLicenseApplicationRequest body,
            CryptoService.TokenClaims actor
    ) {
        LicenseApplication app = appRepo.findByIdForUpdate(applicationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "许可申请记录不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(app, "许可申请");
        }
        if (!"pending".equalsIgnoreCase(app.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "该申请已处理（当前状态：" + app.getStatus() + "）");
        }

        String now = auditChainService.nowIso();
        String serial = app.getServerSerial().trim().toUpperCase();
        String serialHash = cryptoService.blindIndex("server_serial", serial);
        List<String> serialCandidates = cryptoService.blindIndexCandidates("server_serial", serial);

        Organization org = orgRepo.findFirstByServerSerialHashInForUpdate(serialCandidates).orElse(null);
        boolean newlyCreated = (org == null);
        if (newlyCreated) {
            String targetTenantId = TenantScopeGuard.normalizeTenantId(app.getTenantId());
            if (scopeGuard != null) {
                scopeGuard.assertQuotaForNewOrg(targetTenantId);
            }
            org = new Organization();
            org.setOrgId("org_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
            org.setTenantId(targetTenantId);
            org.setOrgCode("ORG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase());
            org.setSchoolName(app.getSchoolName());
            org.setOrgType(StringSupport.trimToEmpty(app.getOrgType()).isEmpty() ? "primary_school" : app.getOrgType());
            org.setRegion(StringSupport.trimToEmpty(app.getRegion()).isEmpty() ? "中国大陆" : app.getRegion());
            org.setCountryCode(StringSupport.trimToEmpty(app.getCountryCode()).isEmpty() ? "CN" : app.getCountryCode().toUpperCase());
            org.setVenueName(StringSupport.trimToEmpty(app.getVenueName()).isEmpty() ? "信息科技教室 1" : app.getVenueName());
            org.setServerSerial(serial);
            org.setServerSerialHash(serialHash);
            org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
            org.setDeviceAuthMode("hybrid");
            org.setContactName(StringSupport.trimToEmpty(app.getContactName()));
            org.setContactPhone(StringSupport.trimToEmpty(app.getContactPhone()));
            org.setNotes("源自序列号在线申请 " + app.getApplicationId());
            org.setNetworkStatus("offline");
            org.setClientVersion(StringSupport.trimToEmpty(app.getClientVersion()).isEmpty() ? "2.0.0" : app.getClientVersion());
            org.setStatus("active");
            org.setCreatedAt(now);
            org.setUpdatedAt(now);
        } else {
            // Do NOT silently overwrite existing organization profile fields from an unauthenticated application
            if (org.getDeviceSecret() == null || org.getDeviceSecret().isBlank()) {
                org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
            }
            org.setUpdatedAt(now);
        }
        // Flush before issueLicense() executes pessimistic findByIdForUpdate
        org = orgRepo.saveAndFlush(org);

        String licType = (body != null && !StringSupport.trimToEmpty(body.licenseType()).isEmpty())
                ? normalizeLicenseType(body.licenseType())
                : normalizeLicenseType(app.getRequestedLicenseType());
        int seats = (body != null && body.studentSeats() != null) ? body.studentSeats() : app.getRequestedSeats();
        int teachers = (body != null && body.teacherAccounts() != null) ? body.teacherAccounts() : app.getRequestedTeachers();
        List<String> packIds = (body != null && body.packIds() != null && !body.packIds().isEmpty())
                ? normalizePacks(body.packIds())
                : normalizePacks(parsePacksJson(app.getRequestedPacksJson()));

        LicenseRecord lic = licenseVoucherService.issueLicense(
                org,
                licType,
                seats,
                teachers,
                packIds,
                body != null ? StringSupport.trimToEmpty(body.serviceStartDate()) : "",
                body != null ? StringSupport.trimToEmpty(body.serviceEndDate()) : "",
                body != null ? StringSupport.trimToEmpty(body.expireAt()) : "",
                body != null ? StringSupport.trimToEmpty(body.watermarkText()) : "",
                org.getCountryCode(),
                "zh-CN",
                body != null ? StringSupport.trimToEmpty(body.tierLabel()) : "",
                actor.username(),
                actor.role()
        );

        boolean autoPush = body == null || !Boolean.FALSE.equals(body.autoPush());
        CloudControlCommand cmd = null;
        if (autoPush) {
            cmd = deviceHeartbeatService.dispatchControlCommand(
                    org,
                    "PUSH_LICENSE",
                    Map.of("application_id", app.getApplicationId()),
                    actor.username(),
                    actor.role()
            );
        }

        String reviewNote = (body != null && !StringSupport.trimToEmpty(body.reviewNote()).isEmpty())
                ? StringSupport.trimToEmpty(body.reviewNote())
                : ("已审批建档并签发 " + lic.getSku() + " 授权" + (autoPush ? "，已入队自动推送" : ""));

        app.setStatus("approved");
        app.setPendingSerialHash(null);
        app.setOrgId(org.getOrgId());
        app.setIssuedLicenseId(lic.getLicenseId());
        app.setReviewedBy(actor.username());
        app.setReviewedAt(now);
        app.setReviewNote(reviewNote);
        app.setUpdatedAt(now);
        LicenseApplication savedApp = appRepo.saveAndFlush(app);

        auditChainService.logAudit(
                org.getOrgId(),
                org.getSchoolName(),
                actor.username(),
                actor.role(),
                "approve_license_application",
                "审批通过许可申请 " + savedApp.getApplicationId()
                        + "（序列号 " + serial + "，签发 " + lic.getLicenseId() + " / " + lic.getSku() + "）"
        );
        redisMiddleware.evictBusinessCaches();

        boolean canRevealDeviceSecret = newlyCreated || organizationService.canInspectDeviceSecret(actor);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("application", serializeApplication(savedApp));
        resp.put("organization", organizationService.serializeOrg(org, lic, canRevealDeviceSecret));
        resp.put("license", licenseVoucherService.serializeLicense(lic));
        resp.put("command", cmd != null ? deviceHeartbeatService.serializeCommand(cmd) : null);
        if (canRevealDeviceSecret) {
            resp.put("device_secret", org.getDeviceSecret());
        }
        resp.put("message", "已审批通过并签发授权 " + lic.getLicenseId() + (cmd != null ? "，已自动推送至校端待拉取队列" : ""));
        return resp;
    }

    @Transactional
    public Map<String, Object> rejectApplication(
            String applicationId,
            RejectLicenseApplicationRequest body,
            CryptoService.TokenClaims actor
    ) {
        LicenseApplication app = appRepo.findByIdForUpdate(applicationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "许可申请记录不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(app, "许可申请");
        }
        if (!"pending".equalsIgnoreCase(app.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "该申请已处理（当前状态：" + app.getStatus() + "）");
        }
        String now = auditChainService.nowIso();
        String reason = (body != null && !StringSupport.trimToEmpty(body.reviewNote()).isEmpty())
                ? StringSupport.trimToEmpty(body.reviewNote())
                : "资料待补充或序列号核验未通过，请联系元企科技客服";
        app.setStatus("rejected");
        app.setPendingSerialHash(null);
        app.setReviewNote(reason);
        app.setReviewedBy(actor.username());
        app.setReviewedAt(now);
        app.setUpdatedAt(now);
        LicenseApplication saved = appRepo.saveAndFlush(app);

        auditChainService.logAudit(
                saved.getOrgId(),
                saved.getSchoolName(),
                actor.username(),
                actor.role(),
                "reject_license_application",
                "驳回许可申请 " + saved.getApplicationId() + "（序列号 " + saved.getServerSerial() + "）：" + reason
        );
        redisMiddleware.evictBusinessCaches();

        return Map.of(
                "ok", true,
                "application", serializeApplication(saved),
                "message", "已驳回申请 " + saved.getApplicationId()
        );
    }

    public Map<String, Object> serializeApplication(LicenseApplication app) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("application_id", app.getApplicationId());
        m.put("tenant_id", TenantScopeGuard.normalizeTenantId(app.getTenantId()));
        m.put("server_serial", app.getServerSerial());
        m.put("school_name", app.getSchoolName());
        m.put("venue_name", app.getVenueName());
        m.put("org_type", app.getOrgType());
        m.put("region", app.getRegion());
        m.put("country_code", app.getCountryCode());
        m.put("contact_name", app.getContactName());
        m.put("contact_phone", app.getContactPhone());
        m.put("requested_license_type", app.getRequestedLicenseType());
        m.put("requested_sku", licenseVoucherService.skuForLicenseType(app.getRequestedLicenseType()));
        m.put("requested_seats", app.getRequestedSeats());
        m.put("requested_teachers", app.getRequestedTeachers());
        m.put("requested_packs", parsePacksJson(app.getRequestedPacksJson()));
        m.put("client_version", app.getClientVersion());
        m.put("note", app.getNote());
        m.put("status", app.getStatus());
        m.put("org_id", app.getOrgId());
        m.put("issued_license_id", app.getIssuedLicenseId());
        m.put("review_note", app.getReviewNote());
        m.put("reviewed_by", app.getReviewedBy());
        m.put("reviewed_at", app.getReviewedAt());
        m.put("created_at", app.getCreatedAt());
        m.put("updated_at", app.getUpdatedAt());
        return m;
    }

    /**
     * Public unauthenticated status projection with PII (contact_name, contact_phone, reviewed_by, org_id, note) stripped,
     * while preserving non-PII review_note so school servers can display approval/rejection feedback.
     */
    private Map<String, Object> serializePublicStatusApplication(LicenseApplication app) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("application_id", app.getApplicationId());
        m.put("tenant_id", TenantScopeGuard.normalizeTenantId(app.getTenantId()));
        m.put("server_serial", app.getServerSerial());
        m.put("school_name", app.getSchoolName());
        m.put("requested_license_type", app.getRequestedLicenseType());
        m.put("requested_sku", licenseVoucherService.skuForLicenseType(app.getRequestedLicenseType()));
        m.put("requested_seats", app.getRequestedSeats());
        m.put("requested_teachers", app.getRequestedTeachers());
        m.put("status", app.getStatus());
        m.put("issued_license_id", app.getIssuedLicenseId());
        if (app.getReviewNote() != null && !app.getReviewNote().isBlank()) {
            m.put("review_note", app.getReviewNote());
        }
        m.put("created_at", app.getCreatedAt());
        m.put("updated_at", app.getUpdatedAt());
        return m;
    }

    private String normalizeLicenseType(String raw) {
        String s = StringSupport.trimToEmpty(raw).toLowerCase();
        return ALLOWED_LIC_TYPES.contains(s) ? s : "perpetual";
    }

    private List<String> normalizePacks(List<String> raw) {
        if (raw == null || raw.isEmpty()) return List.of("base_v2");
        List<String> cleaned = new ArrayList<>();
        for (String p : raw) {
            if (p != null && !p.isBlank()) {
                String t = p.trim();
                if (!cleaned.contains(t)) cleaned.add(t);
            }
        }
        return cleaned.isEmpty() ? List.of("base_v2") : cleaned;
    }

    private String writePacksJson(List<String> packs) {
        try {
            return objectMapper.writeValueAsString(packs);
        } catch (Exception e) {
            return "[\"base_v2\"]";
        }
    }

    private List<String> parsePacksJson(String json) {
        try {
            if (json == null || json.isBlank()) return List.of("base_v2");
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of("base_v2");
        }
    }
}
