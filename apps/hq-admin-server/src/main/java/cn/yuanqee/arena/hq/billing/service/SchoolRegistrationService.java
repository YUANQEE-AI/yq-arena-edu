package cn.yuanqee.arena.hq.billing.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.CreateRegistrationRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.ExtendRegistrationRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.IssueDemoForRegistrationRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.ReleaseRegistrationRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.ReviewRegistrationRequest;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.entity.SchoolRegistration;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.billing.repository.SchoolRegistrationRepository;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * Single-school deal registration, deduplication (city + normalized school name),
 * 30-day protection + evidence-based extension (90-day hard cap), overdue auto-release,
 * and non-quota DEMO-KIT trial license issuance per V2.1 commercial policy.
 */
@Service
public class SchoolRegistrationService {

    private final SchoolRegistrationRepository registrationRepo;
    private final ChannelPartnerRepository partnerRepo;
    private final OrganizationRepository orgRepo;
    private final ChannelPartnerService partnerService;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final LicenseVoucherService licenseVoucherService;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;

    public SchoolRegistrationService(
            SchoolRegistrationRepository registrationRepo,
            ChannelPartnerRepository partnerRepo,
            OrganizationRepository orgRepo,
            ChannelPartnerService partnerService,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            LicenseVoucherService licenseVoucherService,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware
    ) {
        this.registrationRepo = registrationRepo;
        this.partnerRepo = partnerRepo;
        this.orgRepo = orgRepo;
        this.partnerService = partnerService;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.licenseVoucherService = licenseVoucherService;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listRegistrations(String status, String city, String partnerId, String q) {
        String kw = StringSupport.trimToEmpty(q).toLowerCase(Locale.ROOT);
        String cityCore = city != null && !city.isBlank() ? V21PricingCalculator.normalizeCityCore(city) : "";

        Map<String, ChannelPartner> partnerCache = new HashMap<>();
        for (ChannelPartner p : partnerRepo.findAll()) {
            partnerCache.put(p.getPartnerId(), p);
        }

        List<Map<String, Object>> items = registrationRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(r -> TenantContext.matchesCurrentTenant(r.getTenantId()))
                .filter(r -> status == null || status.isBlank() || "all".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(r.getStatus()))
                .filter(r -> cityCore.isEmpty() || cityCore.equals(V21PricingCalculator.normalizeCityCore(r.getCity())))
                .filter(r -> partnerId == null || partnerId.isBlank()
                        || partnerId.equals(r.getReportingPartnerId())
                        || partnerId.equals(r.getCityAgentId()))
                .filter(r -> kw.isEmpty()
                        || r.getSchoolName().toLowerCase(Locale.ROOT).contains(kw)
                        || r.getSchoolCode().toLowerCase(Locale.ROOT).contains(kw)
                        || r.getRegistrationId().toLowerCase(Locale.ROOT).contains(kw)
                        || r.getCity().toLowerCase(Locale.ROOT).contains(kw))
                .map(r -> serializeRegistration(r, partnerCache))
                .toList();

        return Map.of("ok", true, "registrations", items, "total", items.size());
    }

    @Transactional
    public Map<String, Object> submitRegistration(CreateRegistrationRequest req, CryptoService.TokenClaims actor) {
        ChannelPartner reportingPartner = partnerRepo.findById(req.reportingPartnerId().trim())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "报备合作伙伴不存在"));
        if (!TenantContext.matchesCurrentTenant(reportingPartner.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权使用其他租户的合作伙伴发起报备");
        }
        if (!partnerService.isTransactable(reportingPartner)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "合作伙伴「" + reportingPartner.getPartnerName() + "」当前状态（" + reportingPartner.getStatus() + "）不可发起报备");
        }

        String schoolName = req.schoolName().trim();
        String city = req.city().trim();
        String district = blankToNull(req.district());
        String identityInput = V21PricingCalculator.buildSchoolIdentityInput(city, schoolName);
        String identityHash = encryptionEngine.blindIndex("school_identity", identityInput);
        List<String> identityCandidates = encryptionEngine.blindIndexCandidates("school_identity", identityInput);
        LocalDate today = LocalDate.now();
        String now = auditChainService.nowIso();

        // Check active protection / pending duplicate; auto-release if an existing protected registration is already past expiry
        Optional<SchoolRegistration> activeOpt = registrationRepo.findFirstByActiveProtectionSchoolKeyIn(identityCandidates);
        if (activeOpt.isPresent()) {
            SchoolRegistration existing = registrationRepo.findByIdForUpdate(activeOpt.get().getRegistrationId()).orElse(activeOpt.get());
            if (V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(existing.getStatus())
                    && existing.getProtectionEndDate() != null
                    && LocalDate.parse(existing.getProtectionEndDate()).isBefore(today)) {
                existing.setStatus(V21PricingCalculator.REG_EXPIRED_RELEASED);
                existing.setActiveProtectionSchoolKey(null);
                existing.setUpdatedAt(now);
                registrationRepo.saveAndFlush(existing);
            } else {
                throw new BusinessException(ErrorCode.CONFLICT,
                        "该学校当前已有生效中的报备记录（报备编号 " + existing.getRegistrationId()
                                + "，状态 " + existing.getStatus()
                                + (existing.getProtectionEndDate() != null ? "，保护期至 " + existing.getProtectionEndDate() : "")
                                + "），同一学校同时段仅允许 1 条有效报备");
            }
        }

        // Preserve unique school_code across historical registrations / renewals
        String schoolCode = StringSupport.trimToEmpty(req.schoolCode()).toUpperCase(Locale.ROOT);
        if (schoolCode.isEmpty()) {
            Optional<SchoolRegistration> historical = registrationRepo.findFirstBySchoolIdentityHashInOrderByCreatedAtDesc(identityCandidates);
            if (historical.isPresent()) {
                schoolCode = historical.get().getSchoolCode();
            } else {
                schoolCode = "SCH-" + today.getYear() + "-"
                        + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT);
            }
        }

        // Auto-resolve city exclusive agent and upstream supplier
        Optional<ChannelPartner> activeCityAgentOpt = partnerService.findActiveCityAgentForCity(city, district);
        String cityAgentId = null;
        String upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
        String upstreamSupplierPartnerId = null;
        if (V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(reportingPartner.getPartnerType())
                && "active".equalsIgnoreCase(reportingPartner.getStatus())) {
            cityAgentId = reportingPartner.getPartnerId();
            upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
        } else if (activeCityAgentOpt.isPresent()) {
            ChannelPartner agent = activeCityAgentOpt.get();
            cityAgentId = agent.getPartnerId();
            upstreamSupplierType = V21PricingCalculator.SUPPLIER_CITY_AGENT;
            upstreamSupplierPartnerId = agent.getPartnerId();
        }

        SchoolRegistration reg = new SchoolRegistration();
        reg.setRegistrationId("REG-" + today.getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT));
        reg.setSchoolCode(schoolCode);
        reg.setSchoolIdentityHash(identityHash);
        reg.setActiveProtectionSchoolKey(identityHash);
        reg.setSchoolName(schoolName);
        reg.setProvince(blankToNull(req.province()));
        reg.setCity(city);
        reg.setDistrict(district);
        reg.setReportingPartnerId(reportingPartner.getPartnerId());
        reg.setCityAgentId(cityAgentId);
        reg.setUpstreamSupplierType(upstreamSupplierType);
        reg.setUpstreamSupplierPartnerId(upstreamSupplierPartnerId);
        reg.setSubmittedViaPartnerId(
                !StringSupport.trimToEmpty(req.submittedViaPartnerId()).isEmpty()
                        ? req.submittedViaPartnerId().trim()
                        : (V21PricingCalculator.SUPPLIER_CITY_AGENT.equals(upstreamSupplierType) ? cityAgentId : null)
        );
        reg.setProgressSummary(blankToNull(req.progressSummary()));
        reg.setPriorRightsNote(blankToNull(req.priorRightsNote()));
        reg.setReportedDate(today.toString());
        reg.setRenewalOwnerPartnerId(reportingPartner.getPartnerId());
        reg.setCreatedAt(now);
        reg.setUpdatedAt(now);

        if (Boolean.TRUE.equals(req.autoApprove())) {
            LocalDate end = today.plusDays(V21PricingCalculator.DEFAULT_PROTECTION_DAYS);
            LocalDate maxEnd = today.plusDays(V21PricingCalculator.MAX_PROTECTION_DAYS);
            reg.setStatus(V21PricingCalculator.REG_APPROVED);
            reg.setProtectionStartDate(today.toString());
            reg.setProtectionEndDate(end.toString());
            reg.setMaxProtectionEndDate(maxEnd.toString());
            reg.setReviewedBy(actor.username());
            reg.setReviewedAt(now);
            reg.setReviewNote("提交时同步审批通过（默认 30 天保护期）");
        } else {
            reg.setStatus(V21PricingCalculator.REG_PENDING);
        }

        registrationRepo.saveAndFlush(reg);
        auditChainService.logAudit(null, schoolName, actor.username(), actor.role(),
                "submit_school_registration",
                "提交单校报备 " + reg.getRegistrationId() + "（学校编码 " + schoolCode + " / 城市 " + city
                        + " / 报备伙伴 " + reportingPartner.getPartnerName() + " / 状态 " + reg.getStatus() + "）");
        redisMiddleware.evictBusinessCaches();

        return Map.of("ok", true, "registration", serializeRegistration(reg, loadPartnerMap(reg)));
    }

    @Transactional
    public Map<String, Object> approveRegistration(String registrationId, ReviewRegistrationRequest req, CryptoService.TokenClaims actor) {
        SchoolRegistration reg = registrationRepo.findByIdForUpdate(registrationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "报备记录不存在"));
        if (!TenantContext.matchesCurrentTenant(reg.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的报备记录");
        }
        if (!V21PricingCalculator.REG_PENDING.equals(reg.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "仅待审核状态的报备记录可执行审批，当前状态：" + reg.getStatus());
        }
        int days = (req != null && req.protectionDays() != null)
                ? req.protectionDays()
                : V21PricingCalculator.DEFAULT_PROTECTION_DAYS;
        if (days < 1 || days > V21PricingCalculator.MAX_PROTECTION_DAYS) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "保护期天数须在 1–90 天之间");
        }
        LocalDate start = LocalDate.now();
        LocalDate maxEnd = start.plusDays(V21PricingCalculator.MAX_PROTECTION_DAYS);
        LocalDate end = start.plusDays(days);
        String now = auditChainService.nowIso();

        reg.setStatus(V21PricingCalculator.REG_APPROVED);
        reg.setProtectionStartDate(start.toString());
        reg.setProtectionEndDate(end.toString());
        reg.setMaxProtectionEndDate(maxEnd.toString());
        reg.setReviewedBy(actor.username());
        reg.setReviewedAt(now);
        reg.setReviewNote(req != null && !StringSupport.trimToEmpty(req.reviewNote()).isEmpty()
                ? req.reviewNote().trim() : "审核通过，进入单校报备保护期");
        reg.setUpdatedAt(now);
        registrationRepo.save(reg);

        auditChainService.logAudit(null, reg.getSchoolName(), actor.username(), actor.role(),
                "approve_school_registration",
                "审批通过报备 " + registrationId + "（保护期 " + start + " 至 " + end + "，最长可延至 " + maxEnd + "）");
        redisMiddleware.evictBusinessCaches();

        return Map.of("ok", true, "registration", serializeRegistration(reg, loadPartnerMap(reg)));
    }

    @Transactional
    public Map<String, Object> rejectRegistration(String registrationId, ReleaseRegistrationRequest req, CryptoService.TokenClaims actor) {
        SchoolRegistration reg = registrationRepo.findByIdForUpdate(registrationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "报备记录不存在"));
        if (!TenantContext.matchesCurrentTenant(reg.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的报备记录");
        }
        if (!V21PricingCalculator.REG_PENDING.equals(reg.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "仅待审核状态的报备记录可执行驳回");
        }
        String now = auditChainService.nowIso();
        String reason = (req != null && !StringSupport.trimToEmpty(req.reason()).isEmpty())
                ? req.reason().trim() : "未通过审核";
        reg.setStatus(V21PricingCalculator.REG_REJECTED);
        reg.setActiveProtectionSchoolKey(null);
        reg.setReviewedBy(actor.username());
        reg.setReviewedAt(now);
        reg.setReviewNote(reason);
        reg.setUpdatedAt(now);
        registrationRepo.save(reg);

        auditChainService.logAudit(null, reg.getSchoolName(), actor.username(), actor.role(),
                "reject_school_registration", "驳回单校报备 " + registrationId + "（原因：" + reason + "）");
        redisMiddleware.evictBusinessCaches();
        return Map.of("ok", true, "registration", serializeRegistration(reg, loadPartnerMap(reg)));
    }

    /**
     * Extends protection before expiry when verifiable progress evidence (demo/trial/approval) is provided.
     * Strictly enforces the V2.1 90-day cumulative hard cap.
     */
    @Transactional
    public Map<String, Object> extendRegistration(String registrationId, ExtendRegistrationRequest req, CryptoService.TokenClaims actor) {
        SchoolRegistration reg = registrationRepo.findByIdForUpdate(registrationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "报备记录不存在"));
        if (!TenantContext.matchesCurrentTenant(reg.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的报备记录");
        }
        if (!V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(reg.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅处于保护期内的报备可申请延期，当前状态：" + reg.getStatus());
        }
        LocalDate today = LocalDate.now();
        LocalDate currentEnd = LocalDate.parse(reg.getProtectionEndDate());
        if (currentEnd.isBefore(today)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "报备保护期已于 " + currentEnd + " 届满，超出保护期须释放后重新报备");
        }
        LocalDate maxEnd = LocalDate.parse(reg.getMaxProtectionEndDate());
        LocalDate nextEnd = currentEnd.plusDays(req.extendDays());
        if (nextEnd.isAfter(maxEnd)) {
            long remainingExtendable = ChronoUnit.DAYS.between(currentEnd, maxEnd);
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "单校报备累计保护期上限为 90 天（最迟截止 " + maxEnd + "，当前最多还可延期 "
                            + Math.max(0L, remainingExtendable) + " 天）");
        }

        String now = auditChainService.nowIso();
        String evidenceLine = "[" + today + " / +" + req.extendDays() + "天 / " + actor.username() + "] " + req.evidence().trim();
        String mergedEvidence = (reg.getExtensionEvidence() == null || reg.getExtensionEvidence().isBlank())
                ? evidenceLine
                : reg.getExtensionEvidence() + "\n" + evidenceLine;

        reg.setStatus(V21PricingCalculator.REG_EXTENDED);
        reg.setProtectionEndDate(nextEnd.toString());
        reg.setExtensionCount(reg.getExtensionCount() + 1);
        reg.setExtensionEvidence(mergedEvidence);
        reg.setUpdatedAt(now);
        registrationRepo.save(reg);

        auditChainService.logAudit(null, reg.getSchoolName(), actor.username(), actor.role(),
                "extend_school_registration",
                "延期单校报备 " + registrationId + " 至 " + nextEnd + "（第 " + reg.getExtensionCount()
                        + " 次延期，凭证：" + req.evidence().trim() + "）");
        redisMiddleware.evictBusinessCaches();

        return Map.of("ok", true, "registration", serializeRegistration(reg, loadPartnerMap(reg)));
    }

    @Transactional
    public Map<String, Object> releaseRegistration(String registrationId, ReleaseRegistrationRequest req, CryptoService.TokenClaims actor) {
        SchoolRegistration reg = registrationRepo.findByIdForUpdate(registrationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "报备记录不存在"));
        if (!TenantContext.matchesCurrentTenant(reg.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的报备记录");
        }
        if (!V21PricingCalculator.ACTIVE_REGISTRATION_STATUSES.contains(reg.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "该报备当前不在有效保护或待审状态，无需释放");
        }
        String now = auditChainService.nowIso();
        String reason = (req != null && !StringSupport.trimToEmpty(req.reason()).isEmpty())
                ? req.reason().trim() : "管理员手动释放保护期";
        reg.setStatus(V21PricingCalculator.REG_EXPIRED_RELEASED);
        reg.setActiveProtectionSchoolKey(null);
        reg.setReviewNote(reason);
        reg.setUpdatedAt(now);
        registrationRepo.save(reg);

        auditChainService.logAudit(null, reg.getSchoolName(), actor.username(), actor.role(),
                "release_school_registration", "释放单校报备 " + registrationId + "（原因：" + reason + "）");
        redisMiddleware.evictBusinessCaches();
        return Map.of("ok", true, "registration", serializeRegistration(reg, loadPartnerMap(reg)));
    }

    /**
     * Issues a non-quota DEMO-KIT evaluation license for a school under active deal registration protection.
     */
    @Transactional
    public Map<String, Object> issueDemoLicenseForRegistration(
            String registrationId,
            IssueDemoForRegistrationRequest req,
            CryptoService.TokenClaims actor
    ) {
        SchoolRegistration reg = registrationRepo.findByIdForUpdate(registrationId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "报备记录不存在"));
        if (!TenantContext.matchesCurrentTenant(reg.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的报备记录");
        }
        if (!V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(reg.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅审批通过且在保护期内的报备学校可申请演示试用授权");
        }
        LocalDate today = LocalDate.now();
        if (reg.getProtectionEndDate() != null && LocalDate.parse(reg.getProtectionEndDate()).isBefore(today)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "报备保护期已届满，无法签发演示授权");
        }

        int demoDays = (req != null && req.demoDays() != null) ? req.demoDays() : 14;
        String now = auditChainService.nowIso();
        Organization org = null;
        if (reg.getOrgId() != null && !reg.getOrgId().isBlank()) {
            org = orgRepo.findByIdForUpdate(reg.getOrgId()).orElse(null);
        }
        if (org == null && req != null && !StringSupport.trimToEmpty(req.serverSerial()).isEmpty()) {
            String serial = req.serverSerial().trim().toUpperCase(Locale.ROOT);
            org = orgRepo.findFirstByServerSerialHashInForUpdate(cryptoService.blindIndexCandidates("server_serial", serial))
                    .orElse(null);
        }
        if (org == null) {
            String serial = (req != null && !StringSupport.trimToEmpty(req.serverSerial()).isEmpty())
                    ? req.serverSerial().trim().toUpperCase(Locale.ROOT)
                    : ("YQSRV-DEMO-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT));
            String orgCode = "ORG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT);
            org = new Organization();
            org.setOrgId("org_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
            org.setOrgCode(orgCode);
            org.setSchoolName(reg.getSchoolName());
            org.setOrgType("primary_school");
            org.setRegion(joinRegion(reg.getProvince(), reg.getCity(), reg.getDistrict()));
            org.setCountryCode("CN");
            org.setSchoolCode(reg.getSchoolCode());
            org.setChannelPartnerId(reg.getReportingPartnerId());
            org.setCityAgentId(reg.getCityAgentId());
            org.setVenueName(req != null && !StringSupport.trimToEmpty(req.venueName()).isEmpty()
                    ? req.venueName().trim() : "演示体验教室");
            org.setServerSerial(serial);
            org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
            org.setDeviceAuthMode("hybrid");
            org.setContactName(req != null ? StringSupport.trimToEmpty(req.contactName()) : "");
            org.setContactPhone(req != null ? StringSupport.trimToEmpty(req.contactPhone()) : "");
            org.setNetworkStatus("offline");
            org.setClientVersion("3.0.0");
            org.setStatus("active");
            org.setNotes("由单校报备 " + reg.getRegistrationId() + " 申请的演示试用账号（不计入年度考核）");
            org.setCreatedAt(now);
            org.setUpdatedAt(now);
            orgRepo.saveAndFlush(org);
        }

        List<String> packIds = (req != null && req.packIds() != null && !req.packIds().isEmpty())
                ? req.packIds()
                : List.of("base_v2");
        LocalDate end = today.plusDays(demoDays);
        LicenseRecord demoLic = licenseVoucherService.issueLicense(
                org, "demo", V21PricingCalculator.STANDARD_STUDENT_SEATS, 2, packIds,
                today.toString(), end.toString(), end.toString(),
                "元企具身 · 报备演示试用专用", "CN", "zh-CN",
                "试点评估版 (DEMO-KIT · 不计考核)", actor.username(), actor.role()
        );

        reg.setOrgId(org.getOrgId());
        reg.setDemoLicenseId(demoLic.getLicenseId());
        reg.setUpdatedAt(now);
        registrationRepo.save(reg);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("registration", serializeRegistration(reg, loadPartnerMap(reg)));
        resp.put("org_id", org.getOrgId());
        resp.put("license", licenseVoucherService.serializeLicense(demoLic));
        resp.put("counts_toward_quota", false);
        resp.put("message", "已签发 " + demoDays + " 天演示评估授权（DEMO-KIT），演示/免费试用不计入城市独家代理年度考核");
        return resp;
    }

    /**
     * Automatically releases all protected registrations whose protection_end_date has passed.
     * Executed daily under ShedLock and also callable manually by ops/super admins.
     */
    @Transactional
    public int expireOverdueRegistrations() {
        String todayIso = LocalDate.now().toString();
        List<SchoolRegistration> overdue = registrationRepo.findByStatusInAndProtectionEndDateBefore(
                V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES, todayIso
        );
        if (overdue.isEmpty()) {
            return 0;
        }
        String now = auditChainService.nowIso();
        int count = 0;
        for (SchoolRegistration item : overdue) {
            SchoolRegistration locked = registrationRepo.findByIdForUpdate(item.getRegistrationId()).orElse(null);
            if (locked == null || !V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(locked.getStatus())) {
                continue;
            }
            if (locked.getProtectionEndDate() == null || locked.getProtectionEndDate().compareTo(todayIso) >= 0) {
                continue;
            }
            locked.setStatus(V21PricingCalculator.REG_EXPIRED_RELEASED);
            locked.setActiveProtectionSchoolKey(null);
            locked.setReviewNote("保护期（至 " + locked.getProtectionEndDate() + "）届满自动释放");
            locked.setUpdatedAt(now);
            registrationRepo.save(locked);
            auditChainService.logAudit(null, locked.getSchoolName(), "system_scheduler", "system",
                    "auto_release_school_registration",
                    "报备 " + locked.getRegistrationId() + " 保护期于 " + locked.getProtectionEndDate() + " 到期自动释放");
            count++;
        }
        if (count > 0) {
            redisMiddleware.evictBusinessCaches();
        }
        return count;
    }

    public Map<String, Object> serializeRegistration(SchoolRegistration r, Map<String, ChannelPartner> partnerMap) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("registration_id", r.getRegistrationId());
        m.put("school_code", r.getSchoolCode());
        m.put("school_name", r.getSchoolName());
        m.put("province", r.getProvince());
        m.put("city", r.getCity());
        m.put("district", r.getDistrict());
        m.put("reporting_partner_id", r.getReportingPartnerId());
        ChannelPartner rep = partnerMap.get(r.getReportingPartnerId());
        m.put("reporting_partner_name", rep != null ? rep.getPartnerName() : null);
        m.put("city_agent_id", r.getCityAgentId());
        ChannelPartner agt = r.getCityAgentId() != null ? partnerMap.get(r.getCityAgentId()) : null;
        m.put("city_agent_name", agt != null ? agt.getPartnerName() : null);
        m.put("upstream_supplier_type", r.getUpstreamSupplierType());
        m.put("upstream_supplier_partner_id", r.getUpstreamSupplierPartnerId());
        m.put("submitted_via_partner_id", r.getSubmittedViaPartnerId());
        m.put("progress_summary", r.getProgressSummary());
        m.put("extension_evidence", r.getExtensionEvidence());
        m.put("prior_rights_note", r.getPriorRightsNote());
        m.put("status", r.getStatus());
        m.put("reported_date", r.getReportedDate());
        m.put("protection_start_date", r.getProtectionStartDate());
        m.put("protection_end_date", r.getProtectionEndDate());
        m.put("max_protection_end_date", r.getMaxProtectionEndDate());
        m.put("extension_count", r.getExtensionCount());
        if (r.getProtectionEndDate() != null && V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(r.getStatus())) {
            try {
                long daysRemaining = ChronoUnit.DAYS.between(LocalDate.now(), LocalDate.parse(r.getProtectionEndDate()));
                m.put("days_remaining", daysRemaining);
            } catch (Exception ignored) {}
        }
        m.put("demo_license_id", r.getDemoLicenseId());
        m.put("org_id", r.getOrgId());
        m.put("renewal_owner_partner_id", r.getRenewalOwnerPartnerId());
        m.put("reviewed_by", r.getReviewedBy());
        m.put("reviewed_at", r.getReviewedAt());
        m.put("review_note", r.getReviewNote());
        m.put("created_at", r.getCreatedAt());
        m.put("updated_at", r.getUpdatedAt());
        return m;
    }

    private Map<String, ChannelPartner> loadPartnerMap(SchoolRegistration reg) {
        Map<String, ChannelPartner> map = new HashMap<>();
        if (reg.getReportingPartnerId() != null) {
            partnerRepo.findById(reg.getReportingPartnerId()).ifPresent(p -> map.put(p.getPartnerId(), p));
        }
        if (reg.getCityAgentId() != null) {
            partnerRepo.findById(reg.getCityAgentId()).ifPresent(p -> map.put(p.getPartnerId(), p));
        }
        return map;
    }

    private static String joinRegion(String province, String city, String district) {
        List<String> parts = new ArrayList<>();
        if (province != null && !province.isBlank()) parts.add(province.trim());
        if (city != null && !city.isBlank()) parts.add(city.trim());
        if (district != null && !district.isBlank()) parts.add(district.trim());
        return String.join("", parts);
    }

    private static String blankToNull(String raw) {
        if (raw == null || raw.isBlank()) return null;
        return raw.trim();
    }
}
