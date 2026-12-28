package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService;
import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.dto.HqDtos.IssueLicenseRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.IssueVoucherRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.dto.HqDtos.RevokeLicenseRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.UpdateLicenseRequest;
import cn.yuanqee.arena.hq.entity.CoursePackRelease;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.MeterLedgerEntry;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.MeterLedgerRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.PointVoucherRepository;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.criteria.Predicate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * License issuance, renewal, revocation, evaluation, and EDU-Y1 metered voucher/ledger management.
 */
@Service
public class LicenseVoucherService {

    private static final Set<String> SUPPORTED_LOCALES = Set.of("zh-CN", "zh-TW", "pt-PT", "en-US");

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final PointVoucherRepository voucherRepo;
    private final MeterLedgerRepository ledgerRepo;
    private final CoursePackRepository packRepo;
    private final CryptoService cryptoService;
    private final EncryptedFileVaultService fileVault;
    private final RedisMiddlewareService redisMiddleware;
    private final AuditChainService auditChainService;
    private final ObjectMapper objectMapper;
    private final CloudControlCommandRepository commandRepo;
    private final boolean v21AnnualOnlyNewContracts;
    private final FinanceChannelConfigService financeChannelConfigService;
    private final TenantScopeGuard scopeGuard;

    public LicenseVoucherService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            ObjectMapper objectMapper
    ) {
        this(orgRepo, licenseRepo, voucherRepo, ledgerRepo, packRepo, cryptoService, fileVault,
                redisMiddleware, auditChainService, objectMapper, null, false, null, null);
    }

    public LicenseVoucherService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            ObjectMapper objectMapper,
            CloudControlCommandRepository commandRepo
    ) {
        this(orgRepo, licenseRepo, voucherRepo, ledgerRepo, packRepo, cryptoService, fileVault,
                redisMiddleware, auditChainService, objectMapper, commandRepo, false, null, null);
    }

    public LicenseVoucherService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            ObjectMapper objectMapper,
            CloudControlCommandRepository commandRepo,
            boolean v21AnnualOnlyNewContracts
    ) {
        this(orgRepo, licenseRepo, voucherRepo, ledgerRepo, packRepo, cryptoService, fileVault,
                redisMiddleware, auditChainService, objectMapper, commandRepo, v21AnnualOnlyNewContracts, null, null);
    }

    @Autowired
    public LicenseVoucherService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            ObjectMapper objectMapper,
            CloudControlCommandRepository commandRepo,
            @Value("${yq.hq.billing.v21-annual-only-new-contracts:false}") boolean v21AnnualOnlyNewContracts,
            ObjectProvider<FinanceChannelConfigService> financeConfigProvider,
            ObjectProvider<TenantScopeGuard> scopeGuardProvider
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.voucherRepo = voucherRepo;
        this.ledgerRepo = ledgerRepo;
        this.packRepo = packRepo;
        this.cryptoService = cryptoService;
        this.fileVault = fileVault;
        this.redisMiddleware = redisMiddleware;
        this.auditChainService = auditChainService;
        this.objectMapper = objectMapper;
        this.commandRepo = commandRepo;
        this.v21AnnualOnlyNewContracts = v21AnnualOnlyNewContracts;
        this.financeChannelConfigService = financeConfigProvider != null ? financeConfigProvider.getIfAvailable() : null;
        this.scopeGuard = scopeGuardProvider != null ? scopeGuardProvider.getIfAvailable() : null;
    }

    private boolean isV21AnnualOnlyActive() {
        if (financeChannelConfigService != null) {
            return financeChannelConfigService.getFinancePolicy().v21AnnualOnlyNewContracts();
        }
        return v21AnnualOnlyNewContracts;
    }

    private static String normalizeDateOrDefault(String raw, String fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String trimmed = raw.trim();
        try {
            return LocalDate.parse(trimmed).toString();
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "日期格式须为 YYYY-MM-DD：" + trimmed);
        }
    }

    private static String normalizeLocale(String raw) {
        if (raw == null || raw.isBlank()) return "zh-CN";
        String trimmed = raw.trim();
        return SUPPORTED_LOCALES.contains(trimmed) ? trimmed : "zh-CN";
    }

    public List<Map<String, String>> parsePacksJson(String json) {
        try {
            if (json == null || json.isBlank()) return List.of();
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    public String skuForLicenseType(String licenseType) {
        return switch (licenseType) {
            case "subscription" -> "EDU-S1";
            case "metered" -> "EDU-Y1";
            case "demo" -> "DEMO-KIT";
            default -> "EDU-H1";
        };
    }

    public Map<String, Object> evaluateLicense(LicenseRecord lic) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (lic == null) {
            out.put("effective_status", "unlicensed");
            out.put("expired", true);
            out.put("expiring_soon", false);
            out.put("days_until_expiry", null);
            return out;
        }
        LocalDate today = LocalDate.now();
        boolean revoked = "revoked".equalsIgnoreCase(lic.getStatus());
        boolean expired = false;
        boolean expiringSoon = false;
        Long daysLeft = null;

        if (lic.getExpireAt() != null && !lic.getExpireAt().isBlank()) {
            try {
                LocalDate exp = LocalDate.parse(lic.getExpireAt().substring(0, 10));
                daysLeft = ChronoUnit.DAYS.between(today, exp);
                if (daysLeft < 0) expired = true;
                else if (daysLeft <= 30) expiringSoon = true;
            } catch (Exception ignored) {}
        }

        boolean serviceExpired = false;
        if (lic.getServiceEndDate() != null && !lic.getServiceEndDate().isBlank()) {
            try {
                LocalDate svcEnd = LocalDate.parse(lic.getServiceEndDate().substring(0, 10));
                serviceExpired = svcEnd.isBefore(today);
            } catch (Exception ignored) {}
        }

        String effectiveStatus = revoked ? "revoked"
                : expired ? "expired"
                : expiringSoon ? "expiring"
                : "active";

        out.put("effective_status", effectiveStatus);
        out.put("license_type", lic.getLicenseType());
        out.put("sku", lic.getSku());
        out.put("expire_at", lic.getExpireAt());
        out.put("expired", expired);
        out.put("service_expired", serviceExpired);
        out.put("days_until_expiry", daysLeft);
        out.put("expiring_soon", expiringSoon);
        out.put("watermark_text", lic.getWatermarkText());
        out.put("meter_enabled", lic.isMeterEnabled());
        out.put("country_code", lic.getCountryCode());
        out.put("locale", lic.getLocale());
        return out;
    }

    /**
     * Builds a renewal alert payload for a single license (used both in HQ renewal center and school heartbeats).
     * Returns null when the license has no expiry date (e.g. perpetual without expiry) or is revoked.
     */
    public Map<String, Object> buildRenewalAlert(LicenseRecord lic) {
        if (lic == null || "revoked".equalsIgnoreCase(lic.getStatus())) {
            return null;
        }
        String effectiveEnd = (lic.getExpireAt() != null && !lic.getExpireAt().isBlank())
                ? lic.getExpireAt()
                : (("subscription".equalsIgnoreCase(lic.getLicenseType()) || "demo".equalsIgnoreCase(lic.getLicenseType()))
                        ? lic.getServiceEndDate()
                        : null);
        if (effectiveEnd == null || effectiveEnd.isBlank() || effectiveEnd.length() < 10) {
            return null;
        }
        LocalDate expDate;
        try {
            expDate = LocalDate.parse(effectiveEnd.substring(0, 10));
        } catch (Exception e) {
            return null;
        }
        long daysRemaining = ChronoUnit.DAYS.between(LocalDate.now(), expDate);
        String level;
        String message;
        if (daysRemaining <= 0) {
            level = "expired";
            message = "本校服务授权已于 " + expDate + " 到期，请及时联系商务续费以免影响正常授课";
        } else if (daysRemaining <= 7) {
            level = "urgent";
            message = "紧急续费提醒：本校服务授权将于 " + daysRemaining + " 天后到期（" + expDate + "），请尽快安排年度续费";
        } else if (daysRemaining <= 15) {
            level = "warning";
            message = "续费提醒：本校服务授权将在 " + daysRemaining + " 天后到期（" + expDate + "），建议提前发起续费";
        } else if (daysRemaining <= 30) {
            level = "upcoming";
            message = "温馨提示：本校服务授权剩余 " + daysRemaining + " 天（" + expDate + " 到期），可提前预约年度续费";
        } else {
            level = "ok";
            message = null;
        }
        Map<String, Object> alert = new LinkedHashMap<>();
        alert.put("level", level);
        alert.put("days_remaining", daysRemaining);
        alert.put("expire_at", expDate.toString());
        alert.put("sku", lic.getSku());
        alert.put("license_type", lic.getLicenseType());
        if (message != null) {
            alert.put("message", message);
        }
        return alert;
    }

    /**
     * Tenant-scoped renewal center: lists all active/expired licenses expiring within `withinDays` (default 30),
     * bucketed into expired / urgent_7d / soon_15d / upcoming_30d.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> listRenewalsDue(int withinDays) {
        int safeDays = Math.max(1, Math.min(365, withinDays));
        Map<String, Organization> orgMap = new HashMap<>();
        for (Organization o : orgRepo.findAll()) {
            if (TenantContext.matchesCurrentTenant(o.getTenantId())) {
                orgMap.put(o.getOrgId(), o);
            }
        }
        List<Map<String, Object>> items = new ArrayList<>();
        int expiredCnt = 0;
        int urgent7dCnt = 0;
        int soon15dCnt = 0;
        int upcomingCnt = 0;

        for (LicenseRecord lic : licenseRepo.findByCurrentTrueOrderByIssuedAtDesc()) {
            if (!TenantContext.matchesCurrentTenant(lic.getTenantId())) continue;
            if ("revoked".equalsIgnoreCase(lic.getStatus())) continue;
            Map<String, Object> alert = buildRenewalAlert(lic);
            if (alert == null) continue;
            long days = ((Number) alert.get("days_remaining")).longValue();
            if (days > safeDays) continue;

            if (days <= 0) expiredCnt++;
            else if (days <= 7) urgent7dCnt++;
            else if (days <= 15) soon15dCnt++;
            else upcomingCnt++;

            Organization org = orgMap.get(lic.getOrgId());
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("org_id", lic.getOrgId());
            row.put("org_code", org != null ? org.getOrgCode() : null);
            row.put("school_code", org != null ? org.getSchoolCode() : null);
            row.put("school_name", lic.getSchoolName());
            row.put("venue_name", lic.getVenueName());
            row.put("region", org != null ? org.getRegion() : null);
            row.put("contact_name", org != null ? org.getContactName() : null);
            row.put("contact_phone", org != null ? org.getContactPhone() : null);
            row.put("network_status", org != null ? org.getNetworkStatus() : "offline");
            row.put("server_serial", lic.getServerSerial());
            row.put("license_id", lic.getLicenseId());
            row.put("license_type", lic.getLicenseType());
            row.put("sku", lic.getSku());
            row.put("student_seats", lic.getStudentSeats());
            row.put("expire_at", alert.get("expire_at"));
            row.put("days_remaining", days);
            row.put("alert_level", alert.get("level"));
            row.put("message", alert.get("message"));
            items.add(row);
        }
        items.sort(Comparator.comparingLong(r -> ((Number) r.get("days_remaining")).longValue()));

        Map<String, Object> counts = new LinkedHashMap<>();
        counts.put("total", items.size());
        counts.put("expired", expiredCnt);
        counts.put("urgent_7d", urgent7dCnt);
        counts.put("soon_15d", soon15dCnt);
        counts.put("upcoming_30d", upcomingCnt);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("within_days", safeDays);
        resp.put("counts", counts);
        resp.put("items", items);
        return resp;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listLicenses(String orgId, String licenseType, boolean includeHistory, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        Specification<LicenseRecord> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            if (!TenantContext.isGlobalView()) {
                predicates.add(cb.equal(root.get("tenantId"), TenantContext.currentTenantId()));
            }
            if (orgId != null && !orgId.isBlank()) {
                predicates.add(cb.equal(root.get("orgId"), orgId.trim()));
            }
            if (!includeHistory) {
                predicates.add(cb.isTrue(root.get("current")));
            }
            if (licenseType != null && !licenseType.isBlank() && !"all".equalsIgnoreCase(licenseType.trim())) {
                predicates.add(cb.equal(cb.lower(root.get("licenseType")), licenseType.trim().toLowerCase()));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };
        Page<LicenseRecord> pg = licenseRepo.findAll(
                spec,
                PageRequest.of(safePage, safeSize, Sort.by(Sort.Direction.DESC, "issuedAt"))
        );
        return Map.of(
                "ok", true,
                "licenses", pg.getContent().stream().map(this::serializeLicense).toList(),
                "pagination", new PageMeta(pg.getNumber(), pg.getSize(), pg.getTotalElements(), pg.getTotalPages())
        );
    }

    @Transactional
    public Map<String, Object> issueLicenseForRequest(IssueLicenseRequest body, CryptoService.TokenClaims actor) {
        // Lock on the first query in the transaction so Hibernate L1 never caches an unlocked stale entity
        Organization org = orgRepo.findByIdForUpdate(body.orgId().trim())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择有效的合作单位"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(org, "单位");
        }

        boolean annualOnly = isV21AnnualOnlyActive();
        String licenseType = StringSupport.trimToEmpty(body.licenseType()).isEmpty()
                ? (annualOnly ? "subscription" : "perpetual")
                : StringSupport.trimToEmpty(body.licenseType()).toLowerCase();
        if (annualOnly
                && ("perpetual".equals(licenseType) || "metered".equals(licenseType))
                && !Boolean.TRUE.equals(body.legacyContract())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "当前已启用 V2.1 年度服务策略，新签项目仅支持年度订阅（subscription / EDU-S1）或演示试用（demo / DEMO-KIT）；"
                            + "历史存量买断/计次合同继续履约请传入 legacy_contract=true");
        }
        int studentSeats = body.studentSeats() != null ? body.studentSeats() : 45;
        int teacherAccounts = body.teacherAccounts() != null ? body.teacherAccounts() : 5;
        List<String> packIds = (body.packIds() != null && !body.packIds().isEmpty()) ? body.packIds() : List.of("base_v2");

        LicenseRecord rec = issueLicense(
                org, licenseType, studentSeats, teacherAccounts, packIds,
                StringSupport.trimToEmpty(body.serviceStartDate()), StringSupport.trimToEmpty(body.serviceEndDate()), StringSupport.trimToEmpty(body.expireAt()),
                StringSupport.trimToEmpty(body.watermarkText()), StringSupport.trimToEmpty(body.countryCode()), StringSupport.trimToEmpty(body.locale()), StringSupport.trimToEmpty(body.tierLabel()),
                actor.username(), actor.role()
        );
        return Map.of("ok", true, "license", serializeLicense(rec));
    }

    @Transactional
    public LicenseRecord issueLicense(
            Organization org,
            String licenseType,
            int studentSeats,
            int teacherAccounts,
            List<String> packIds,
            String serviceStartDate,
            String serviceEndDate,
            String expireAt,
            String watermarkText,
            String countryCode,
            String locale,
            String tierLabel,
            String actor
    ) {
        return issueLicense(
                org, licenseType, studentSeats, teacherAccounts, packIds,
                serviceStartDate, serviceEndDate, expireAt, watermarkText,
                countryCode, locale, tierLabel, actor, "hq_admin"
        );
    }

    @Transactional
    public LicenseRecord issueLicense(
            Organization org,
            String licenseType,
            int studentSeats,
            int teacherAccounts,
            List<String> packIds,
            String serviceStartDate,
            String serviceEndDate,
            String expireAt,
            String watermarkText,
            String countryCode,
            String locale,
            String tierLabel,
            String actor,
            String actorRole
    ) {
        Organization lockedOrg = orgRepo.findByIdForUpdate(org.getOrgId()).orElse(org);
        String now = auditChainService.nowIso();
        String normType = Set.of("perpetual", "subscription", "metered", "demo").contains(licenseType)
                ? licenseType : "perpetual";
        String sku = skuForLicenseType(normType);
        boolean meterEnabled = "metered".equals(normType);
        String resolvedWatermark = "demo".equals(normType)
                ? (watermarkText != null && !watermarkText.isBlank() ? watermarkText.trim() : "元启具身 · 测试专用")
                : (watermarkText != null && !watermarkText.isBlank() ? watermarkText.trim() : null);

        List<CoursePackRelease> allPacks = packRepo.findAll();
        Map<String, CoursePackRelease> packById = new HashMap<>();
        for (CoursePackRelease p : allPacks) packById.put(p.getPackId(), p);

        List<String> targetIds = (packIds == null || packIds.isEmpty()) ? List.of("base_v2") : packIds;
        List<Map<String, String>> packObjs = new ArrayList<>();
        for (String pid : targetIds) {
            CoursePackRelease found = packById.get(pid);
            Map<String, String> item = new LinkedHashMap<>();
            item.put("pack_id", pid);
            item.put("version", found != null ? found.getVersion() : "2.0.0");
            item.put("name", found != null ? found.getName() : pid);
            packObjs.add(item);
        }

        List<LicenseRecord> prevList = licenseRepo.findByOrgIdOrderByIssuedAtDesc(lockedOrg.getOrgId());
        int prevActiveSeats = prevList.stream()
                .filter(p -> p.isCurrent() && "active".equalsIgnoreCase(p.getStatus()))
                .mapToInt(LicenseRecord::getStudentSeats)
                .sum();
        int clampedSeats = Math.max(10, Math.min(200, studentSeats));
        if (scopeGuard != null && clampedSeats > prevActiveSeats) {
            scopeGuard.assertQuotaForSeats(lockedOrg.getTenantId(), clampedSeats - prevActiveSeats);
        }
        for (LicenseRecord prev : prevList) {
            if (prev.isCurrent()) {
                prev.setCurrent(false);
                prev.setUpdatedAt(now);
                licenseRepo.save(prev);
            }
        }
        licenseRepo.flush();

        String licId = "YQEDU-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();

        LicenseRecord rec = new LicenseRecord();
        rec.setLicenseId(licId);
        rec.setTenantId(TenantScopeGuard.normalizeTenantId(lockedOrg.getTenantId()));
        rec.setOrgId(lockedOrg.getOrgId());
        rec.setSchoolName(lockedOrg.getSchoolName());
        rec.setVenueName(lockedOrg.getVenueName());
        rec.setServerSerial(lockedOrg.getServerSerial());
        rec.setLicenseType(normType);
        rec.setSku(sku);
        rec.setTier("maker_classroom");
        rec.setTierLabel(tierLabel != null && !tierLabel.isBlank() ? tierLabel.trim() : "科创教室 · 引导模式");
        rec.setStudentSeats(Math.max(10, Math.min(200, studentSeats)));
        rec.setTeacherAccounts(Math.max(1, Math.min(50, teacherAccounts)));
        rec.setServiceStartDate(normalizeDateOrDefault(serviceStartDate, LocalDate.now().toString()));
        rec.setServiceEndDate(normalizeDateOrDefault(serviceEndDate, LocalDate.now().plusYears(1).toString()));
        String defaultExp = "perpetual".equals(normType) ? null : rec.getServiceEndDate();
        rec.setExpireAt(expireAt != null && !expireAt.isBlank() ? normalizeDateOrDefault(expireAt, defaultExp) : defaultExp);
        rec.setWatermarkText(resolvedWatermark);
        rec.setMeterEnabled(meterEnabled);
        rec.setCountryCode(countryCode != null && !countryCode.isBlank() ? countryCode.trim().toUpperCase() : lockedOrg.getCountryCode());
        rec.setLocale(normalizeLocale(locale));
        rec.setStatus("active");
        rec.setCurrent(true);
        rec.setIssuedBy(actor);
        rec.setIssuedAt(now);
        rec.setUpdatedAt(now);

        try {
            rec.setAuthorizedPacksJson(objectMapper.writeValueAsString(packObjs));
            rec.setSignedJson(buildSignedLicenseJson(rec, packObjs));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to build signed license", e);
        }

        LicenseRecord saved = licenseRepo.saveAndFlush(rec);
        fileVault.storeEncryptedFile(
                "FILE-LIC-" + saved.getLicenseId(),
                "license_bundle",
                lockedOrg.getOrgId(),
                saved.getLicenseId(),
                saved.getLicenseId() + "_" + saved.getServerSerial() + ".yqlic.json",
                "application/json",
                saved.getSignedJson().getBytes(StandardCharsets.UTF_8)
        );
        auditChainService.logAudit(lockedOrg.getOrgId(), lockedOrg.getSchoolName(), actor,
                (actorRole != null && !actorRole.isBlank()) ? actorRole : "hq_admin", "issue_license",
                "签发授权 " + licId + "（" + sku + " / " + rec.getStudentSeats() + " 席 / "
                        + rec.getTeacherAccounts() + " 教师 / " + packObjs.size() + " 课程包，密文入库）");
        redisMiddleware.evictBusinessCaches();
        return saved;
    }

    @Transactional
    public Map<String, Object> updateLicense(String licenseId, UpdateLicenseRequest body, CryptoService.TokenClaims actor) {
        LicenseRecord rec = getLicenseRecord(licenseId);
        // P3-13: Do not allow mutating/re-signing historical or revoked licenses
        if (!rec.isCurrent() || !"active".equalsIgnoreCase(rec.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅允许对当前生效中的授权执行续期或变更");
        }

        if (body.studentSeats() != null) {
            int nextSeats = Math.max(10, Math.min(200, body.studentSeats()));
            if (scopeGuard != null && nextSeats > rec.getStudentSeats()) {
                scopeGuard.assertQuotaForSeats(rec.getTenantId(), nextSeats - rec.getStudentSeats());
            }
            rec.setStudentSeats(nextSeats);
        }
        if (body.teacherAccounts() != null) {
            rec.setTeacherAccounts(Math.max(1, Math.min(50, body.teacherAccounts())));
        }
        if (!StringSupport.trimToEmpty(body.serviceEndDate()).isEmpty()) {
            rec.setServiceEndDate(normalizeDateOrDefault(body.serviceEndDate(), rec.getServiceEndDate()));
        }
        if (body.expireAt() != null) {
            String exp = StringSupport.trimToEmpty(body.expireAt());
            rec.setExpireAt(exp.isEmpty() ? null : normalizeDateOrDefault(exp, null));
        }
        if (body.packIds() != null) {
            Map<String, CoursePackRelease> packById = new HashMap<>();
            for (CoursePackRelease p : packRepo.findAll()) {
                packById.put(p.getPackId(), p);
            }
            List<Map<String, String>> packObjs = body.packIds().stream().map(id -> {
                CoursePackRelease found = packById.get(id);
                Map<String, String> item = new LinkedHashMap<>();
                item.put("pack_id", id);
                item.put("version", found != null ? found.getVersion() : "2.0.0");
                item.put("name", found != null ? found.getName() : id);
                return item;
            }).toList();
            try {
                rec.setAuthorizedPacksJson(objectMapper.writeValueAsString(packObjs));
            } catch (Exception ignored) {}
        }

        LicenseRecord saved = resignLicense(
                rec, actor.username(), actor.role(), "renew_license",
                "续期/调整授权 " + licenseId + "（" + rec.getStudentSeats() + " 席，服务期至 " + rec.getServiceEndDate() + "）"
        );
        return Map.of("ok", true, "license", serializeLicense(saved));
    }

    @Transactional
    public LicenseRecord resignLicense(LicenseRecord rec, String actor, String action, String detail) {
        return resignLicense(rec, actor, "hq_admin", action, detail);
    }

    @Transactional
    public LicenseRecord resignLicense(LicenseRecord rec, String actor, String actorRole, String action, String detail) {
        List<Map<String, String>> packObjs = parsePacksJson(rec.getAuthorizedPacksJson());
        try {
            rec.setSignedJson(buildSignedLicenseJson(rec, packObjs));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to re-sign license", e);
        }
        rec.setUpdatedAt(auditChainService.nowIso());
        LicenseRecord saved = licenseRepo.save(rec);
        fileVault.storeEncryptedFile(
                "FILE-LIC-" + saved.getLicenseId(),
                "license_bundle",
                saved.getOrgId(),
                saved.getLicenseId(),
                saved.getLicenseId() + "_" + saved.getServerSerial() + ".yqlic.json",
                "application/json",
                saved.getSignedJson().getBytes(StandardCharsets.UTF_8)
        );
        auditChainService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor,
                (actorRole != null && !actorRole.isBlank()) ? actorRole : "hq_admin", action, detail);
        redisMiddleware.evictBusinessCaches();
        return saved;
    }

    @Transactional
    public Map<String, Object> revokeLicense(String licenseId, RevokeLicenseRequest body, CryptoService.TokenClaims actor) {
        LicenseRecord rec = getLicenseRecord(licenseId);
        String reason = (body != null && !StringSupport.trimToEmpty(body.reason()).isEmpty())
                ? StringSupport.trimToEmpty(body.reason())
                : "总部管理员手动吊销";
        String now = auditChainService.nowIso();
        rec.setStatus("revoked");
        rec.setRevokedReason(reason);
        rec.setUpdatedAt(now);
        licenseRepo.save(rec);
        // P1-2: Immediately cancel any pending/delivered PUSH_LICENSE commands for this org
        if (commandRepo != null) {
            commandRepo.cancelActiveByOrgAndType(
                    rec.getOrgId(),
                    "PUSH_LICENSE",
                    now,
                    "授权 " + licenseId + " 已吊销，自动撤销待推送指令"
            );
        }
        redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor.username(), actor.role(),
                "revoke_license", "吊销授权 " + licenseId + "（原因：" + reason + "）");
        return Map.of("ok", true, "license", serializeLicense(rec));
    }

    @Transactional
    public Map<String, Object> restoreLicense(String licenseId, CryptoService.TokenClaims actor) {
        LicenseRecord rec = getLicenseRecord(licenseId);
        rec.setStatus("active");
        rec.setRevokedReason(null);
        rec.setUpdatedAt(auditChainService.nowIso());
        licenseRepo.save(rec);
        redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor.username(), actor.role(),
                "restore_license", "恢复授权 " + licenseId + " 为生效状态");
        return Map.of("ok", true, "license", serializeLicense(rec));
    }

    public LicenseRecord getLicenseRecord(String licenseId) {
        LicenseRecord rec = DataSourceRoutingContext.executeOnPrimary(() -> licenseRepo.findById(licenseId))
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "授权记录不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(rec, "授权记录");
        }
        return rec;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listVouchers(String orgId) {
        return listVouchers(orgId, 0, 200);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listVouchers(String orgId, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        boolean scopedOrg = orgId != null && !orgId.isBlank();
        List<PointVoucher> scopedVouchers = (scopedOrg
                ? voucherRepo.findByOrgIdOrderByIssuedAtDesc(orgId.trim(), PageRequest.of(0, 500)).getContent()
                : voucherRepo.findAllByOrderByIssuedAtDesc(PageRequest.of(0, 500)).getContent())
                .stream()
                .filter(v -> TenantContext.matchesCurrentTenant(v.getTenantId()))
                .toList();
        int from = Math.min(safePage * safeSize, scopedVouchers.size());
        int to = Math.min(from + safeSize, scopedVouchers.size());
        int totalPages = (int) Math.ceil((double) scopedVouchers.size() / safeSize);

        List<Organization> orgs = (scopedOrg
                ? orgRepo.findById(orgId.trim()).map(List::of).orElse(List.of())
                : (TenantContext.isGlobalView()
                        ? orgRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(0, 500)).getContent()
                        : orgRepo.findByTenantIdOrderByCreatedAtDesc(TenantContext.currentTenantId())))
                .stream()
                .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId()))
                .toList();
        List<Map<String, Object>> balances = orgs.stream().map(o -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("org_id", o.getOrgId());
            m.put("school_name", o.getSchoolName());
            m.put("server_serial", o.getServerSerial());
            m.put("point_balance", o.getPointBalance());
            m.put("total_recharged", o.getTotalRechargedPoints());
            m.put("total_consumed", o.getTotalConsumedPoints());
            return m;
        }).toList();
        List<MeterLedgerEntry> ledgerRows = (scopedOrg
                ? ledgerRepo.findTop100ByOrgIdOrderByCreatedAtDesc(orgId.trim())
                : ledgerRepo.findTop200ByOrderByCreatedAtDesc())
                .stream()
                .filter(e -> TenantContext.matchesCurrentTenant(e.getTenantId()))
                .toList();
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("vouchers", scopedVouchers.subList(from, to));
        resp.put("balances", balances);
        resp.put("ledger", ledgerRows);
        resp.put("pagination", new PageMeta(safePage, safeSize, scopedVouchers.size(), totalPages));
        return resp;
    }

    @Transactional
    public Map<String, Object> issueVoucherForRequest(IssueVoucherRequest body, CryptoService.TokenClaims actor) {
        // Lock on the first query in the transaction so Hibernate L1 never caches an unlocked stale entity
        Organization org = orgRepo.findByIdForUpdate(body.orgId().trim())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择有效单位"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(org, "单位");
        }
        PointVoucher v = issueVoucher(
                org, body.points(), StringSupport.trimToEmpty(body.tierLabel()), StringSupport.trimToEmpty(body.note()),
                actor.username(), actor.role()
        );
        return Map.of("ok", true, "voucher", v, "point_balance", org.getPointBalance());
    }

    @Transactional
    public PointVoucher issueVoucher(Organization org, int points, String tierLabel, String note, String actor) {
        return issueVoucher(org, points, tierLabel, note, actor, "hq_admin");
    }

    @Transactional
    public PointVoucher issueVoucher(Organization org, int points, String tierLabel, String note, String actor, String actorRole) {
        Organization lockedOrg = orgRepo.findByIdForUpdate(org.getOrgId())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择有效单位"));
        int safePoints = Math.max(1, Math.min(100_000, points));
        String now = auditChainService.nowIso();
        String voucherId = "YQVCH-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("voucher_id", voucherId);
        payload.put("server_serial", lockedOrg.getServerSerial());
        payload.put("school_name", lockedOrg.getSchoolName());
        payload.put("points", safePoints);
        payload.put("tier_label", tierLabel != null && !tierLabel.isBlank() ? tierLabel.trim() : "EDU-Y1 计次点卡");
        payload.put("issued_at", now);
        payload.put("issued_by", actor);
        payload.put("note", note != null ? note.trim() : "");

        Map<String, Object> signedFile = new LinkedHashMap<>();
        signedFile.put("format", "yq-voucher-v1");
        signedFile.put("payload", payload);
        signedFile.put("signature", cryptoService.signCanonical(payload));

        PointVoucher v = new PointVoucher();
        v.setVoucherId(voucherId);
        v.setTenantId(TenantScopeGuard.normalizeTenantId(lockedOrg.getTenantId()));
        v.setOrgId(lockedOrg.getOrgId());
        v.setSchoolName(lockedOrg.getSchoolName());
        v.setServerSerial(lockedOrg.getServerSerial());
        v.setPoints(safePoints);
        v.setTierLabel((String) payload.get("tier_label"));
        v.setNote(note);
        v.setIssuedBy(actor);
        v.setIssuedAt(now);
        try {
            v.setSignedJson(objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(signedFile));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to serialize voucher", e);
        }
        voucherRepo.save(v);
        fileVault.storeEncryptedFile(
                "FILE-VCH-" + v.getVoucherId(),
                "voucher_bundle",
                lockedOrg.getOrgId(),
                v.getVoucherId(),
                v.getVoucherId() + "_" + v.getServerSerial() + ".yqvoucher.json",
                "application/json",
                v.getSignedJson().getBytes(StandardCharsets.UTF_8)
        );

        lockedOrg.setPointBalance(lockedOrg.getPointBalance() + safePoints);
        lockedOrg.setTotalRechargedPoints(lockedOrg.getTotalRechargedPoints() + safePoints);
        lockedOrg.setUpdatedAt(now);
        orgRepo.saveAndFlush(lockedOrg);
        // Keep caller-supplied instance in sync for response DTOs
        org.setPointBalance(lockedOrg.getPointBalance());
        org.setTotalRechargedPoints(lockedOrg.getTotalRechargedPoints());

        MeterLedgerEntry entry = new MeterLedgerEntry();
        entry.setEntryId("LED-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase());
        entry.setTenantId(TenantScopeGuard.normalizeTenantId(lockedOrg.getTenantId()));
        entry.setOrgId(lockedOrg.getOrgId());
        entry.setSchoolName(lockedOrg.getSchoolName());
        entry.setEntryType("recharge");
        entry.setDeltaPoints(safePoints);
        entry.setBalanceAfter(lockedOrg.getPointBalance());
        entry.setBillingMode("voucher_recharge");
        entry.setDetail("总部签发点卡 " + voucherId + "（+" + safePoints + " 点）" + (note != null && !note.isBlank() ? " · " + note : ""));
        entry.setActor(actor);
        entry.setCreatedAt(now);
        ledgerRepo.save(entry);

        auditChainService.logAudit(lockedOrg.getOrgId(), lockedOrg.getSchoolName(), actor,
                (actorRole != null && !actorRole.isBlank()) ? actorRole : "hq_admin", "issue_voucher",
                "为「" + lockedOrg.getSchoolName() + "」签发点卡 " + voucherId + "（+" + safePoints + " 点，当前余额 " + lockedOrg.getPointBalance() + " 点）");
        redisMiddleware.evictBusinessCaches();
        return v;
    }

    /**
     * Atomically and idempotently reconciles EDU-Y1 metered point consumption reported by a school node.
     */
    @Transactional
    public Map<String, Object> consumeMeteredPoints(
            Organization org,
            int points,
            String batchId,
            String billingMode,
            String detail,
            String actor
    ) {
        Organization lockedOrg = orgRepo.findByIdForUpdate(org.getOrgId())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作单位不存在"));
        String normBatch = StringSupport.trimToEmpty(batchId);
        if (normBatch.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "缺少幂等核销批次号 batch_id");
        }
        if (points <= 0) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "扣减点数必须大于 0");
        }
        Optional<MeterLedgerEntry> existing = ledgerRepo.findByOrgIdAndExternalBatchId(lockedOrg.getOrgId(), normBatch);
        if (existing.isPresent()) {
            MeterLedgerEntry e = existing.get();
            int originalDeducted = Math.abs(e.getDeltaPoints());
            if (originalDeducted != points) {
                throw new BusinessException(ErrorCode.CONFLICT,
                        "幂等批次号 " + normBatch + " 已被核销且点数不一致（原 " + originalDeducted + " 点，本次 " + points + " 点）");
            }
            Map<String, Object> replay = new LinkedHashMap<>();
            replay.put("ok", true);
            replay.put("idempotent_replay", true);
            replay.put("entry_id", e.getEntryId());
            replay.put("batch_id", normBatch);
            replay.put("deducted_points", originalDeducted);
            replay.put("point_balance", lockedOrg.getPointBalance());
            replay.put("total_recharged_points", lockedOrg.getTotalRechargedPoints());
            replay.put("total_consumed_points", lockedOrg.getTotalConsumedPoints());
            return replay;
        }
        if (lockedOrg.getPointBalance() < points) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "单位点数余额不足（当前结余 " + lockedOrg.getPointBalance() + " 点，本次核销需 " + points + " 点）");
        }

        String now = auditChainService.nowIso();
        lockedOrg.setPointBalance(lockedOrg.getPointBalance() - points);
        lockedOrg.setTotalConsumedPoints(lockedOrg.getTotalConsumedPoints() + points);
        lockedOrg.setUpdatedAt(now);
        orgRepo.saveAndFlush(lockedOrg);

        MeterLedgerEntry entry = new MeterLedgerEntry();
        entry.setEntryId("LED-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase());
        entry.setTenantId(TenantScopeGuard.normalizeTenantId(lockedOrg.getTenantId()));
        entry.setOrgId(lockedOrg.getOrgId());
        entry.setSchoolName(lockedOrg.getSchoolName());
        entry.setEntryType("consume");
        entry.setDeltaPoints(-points);
        entry.setBalanceAfter(lockedOrg.getPointBalance());
        entry.setBillingMode(!StringSupport.trimToEmpty(billingMode).isEmpty() ? StringSupport.trimToEmpty(billingMode) : "school_consume");
        entry.setExternalBatchId(normBatch);
        entry.setDetail(!StringSupport.trimToEmpty(detail).isEmpty()
                ? StringSupport.trimToEmpty(detail)
                : ("校端核销批次 " + normBatch + "（-" + points + " 点）"));
        entry.setActor(actor != null && !actor.isBlank() ? actor : "school_node");
        entry.setCreatedAt(now);
        ledgerRepo.saveAndFlush(entry);

        auditChainService.logAudit(lockedOrg.getOrgId(), lockedOrg.getSchoolName(),
                entry.getActor(), "system", "consume_points",
                "校端核销计次点数 -" + points + " 点（批次 " + normBatch + "，结余 " + lockedOrg.getPointBalance() + " 点）");
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("idempotent_replay", false);
        resp.put("entry_id", entry.getEntryId());
        resp.put("batch_id", normBatch);
        resp.put("deducted_points", points);
        resp.put("point_balance", lockedOrg.getPointBalance());
        resp.put("total_recharged_points", lockedOrg.getTotalRechargedPoints());
        resp.put("total_consumed_points", lockedOrg.getTotalConsumedPoints());
        return resp;
    }

    public PointVoucher getVoucherRecord(String voucherId) {
        PointVoucher v = DataSourceRoutingContext.executeOnPrimary(() -> voucherRepo.findById(voucherId))
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "点卡记录不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(v, "点卡记录");
        }
        return v;
    }

    private String buildSignedLicenseJson(LicenseRecord rec, List<Map<String, String>> packObjs) throws Exception {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("license_id", rec.getLicenseId());
        payload.put("school_name", rec.getSchoolName());
        payload.put("venue_name", rec.getVenueName());
        payload.put("server_serial", rec.getServerSerial());
        payload.put("tier", rec.getTier());
        payload.put("tier_label", rec.getTierLabel());
        payload.put("license_type", rec.getLicenseType());
        payload.put("sku", rec.getSku());
        payload.put("modes", List.of("guided"));
        payload.put("student_seats", rec.getStudentSeats());
        payload.put("teacher_accounts", rec.getTeacherAccounts());
        payload.put("packs", packObjs);
        payload.put("service_start_date", rec.getServiceStartDate());
        payload.put("service_end_date", rec.getServiceEndDate());
        payload.put("expire_at", rec.getExpireAt());
        payload.put("watermark_text", rec.getWatermarkText());
        payload.put("meter_enabled", rec.isMeterEnabled());
        payload.put("country_code", rec.getCountryCode());
        payload.put("locale", rec.getLocale());
        payload.put("issued_at", rec.getIssuedAt());

        Map<String, Object> wrapper = new LinkedHashMap<>();
        wrapper.put("format", "yq-license-v2");
        wrapper.put("payload", payload);
        wrapper.put("signature", cryptoService.signCanonical(payload));
        return objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(wrapper);
    }

    public Map<String, Object> serializeLicense(LicenseRecord lic) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("license_id", lic.getLicenseId());
        m.put("org_id", lic.getOrgId());
        m.put("school_name", lic.getSchoolName());
        m.put("venue_name", lic.getVenueName());
        m.put("server_serial", lic.getServerSerial());
        m.put("license_type", lic.getLicenseType());
        m.put("sku", lic.getSku());
        m.put("tier_label", lic.getTierLabel());
        m.put("student_seats", lic.getStudentSeats());
        m.put("teacher_accounts", lic.getTeacherAccounts());
        m.put("packs", parsePacksJson(lic.getAuthorizedPacksJson()));
        m.put("service_start_date", lic.getServiceStartDate());
        m.put("service_end_date", lic.getServiceEndDate());
        m.put("expire_at", lic.getExpireAt());
        m.put("watermark_text", lic.getWatermarkText());
        m.put("meter_enabled", lic.isMeterEnabled());
        m.put("country_code", lic.getCountryCode());
        m.put("locale", lic.getLocale());
        m.put("status", lic.getStatus());
        m.put("is_current", lic.isCurrent());
        m.put("revoked_reason", lic.getRevokedReason());
        m.put("issued_by", lic.getIssuedBy());
        m.put("issued_at", lic.getIssuedAt());
        m.put("updated_at", lic.getUpdatedAt());
        m.put("eval", evaluateLicense(lic));
        return m;
    }
}
