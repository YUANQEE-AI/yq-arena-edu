package cn.yuanqee.arena.hq.billing.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.CreatePartnerRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.DowngradePartnerRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.TopUpPrepaymentRequest;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.UpdatePartnerRequest;
import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.entity.ChannelPrepaymentLedgerEntry;
import cn.yuanqee.arena.hq.billing.entity.SchoolRegistration;
import cn.yuanqee.arena.hq.billing.repository.BillingOrderRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPrepaymentLedgerRepository;
import cn.yuanqee.arena.hq.billing.repository.SchoolRegistrationRepository;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * V2.1 Channel partner & city exclusive agent lifecycle, prepayment ledger, prior-rights snapshot,
 * downgrade-with-balance-preservation, and 90d/180d/annual quota assessment service.
 */
@Service
public class ChannelPartnerService {

    private final ChannelPartnerRepository partnerRepo;
    private final ChannelPrepaymentLedgerRepository ledgerRepo;
    private final SchoolRegistrationRepository registrationRepo;
    private final BillingOrderRepository orderRepo;
    private final OrganizationRepository orgRepo;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;
    private final TenantScopeGuard scopeGuard;

    public ChannelPartnerService(
            ChannelPartnerRepository partnerRepo,
            ChannelPrepaymentLedgerRepository ledgerRepo,
            SchoolRegistrationRepository registrationRepo,
            BillingOrderRepository orderRepo,
            OrganizationRepository orgRepo,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this(partnerRepo, ledgerRepo, registrationRepo, orderRepo, orgRepo,
                auditChainService, redisMiddleware, objectMapper, null);
    }

    @Autowired
    public ChannelPartnerService(
            ChannelPartnerRepository partnerRepo,
            ChannelPrepaymentLedgerRepository ledgerRepo,
            SchoolRegistrationRepository registrationRepo,
            BillingOrderRepository orderRepo,
            OrganizationRepository orgRepo,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper,
            ObjectProvider<TenantScopeGuard> scopeGuardProvider
    ) {
        this.partnerRepo = partnerRepo;
        this.ledgerRepo = ledgerRepo;
        this.registrationRepo = registrationRepo;
        this.orderRepo = orderRepo;
        this.orgRepo = orgRepo;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
        this.scopeGuard = scopeGuardProvider != null ? scopeGuardProvider.getIfAvailable() : null;
    }

    public boolean canUsePartnerInCurrentTenant(ChannelPartner partner) {
        if (partner == null) return false;
        if (scopeGuard != null) {
            return scopeGuard.canUsePartnerInCurrentTenant(partner);
        }
        return TenantContext.matchesCurrentTenant(partner.getTenantId());
    }

    public boolean isTransactable(ChannelPartner partner) {
        if (partner == null) return false;
        return "active".equalsIgnoreCase(partner.getStatus())
                || "downgraded".equalsIgnoreCase(partner.getStatus());
    }

    private static String tenantScopedCityKey(String rawKey) {
        if (rawKey == null) return null;
        String tid = TenantContext.currentWriteTenantId();
        return TenantContext.DEFAULT_TENANT_ID.equals(tid) ? rawKey : (tid + ":" + rawKey);
    }

    /**
     * Resolves the currently active exclusive agent for a prefecture-level city (or custom district) within the current tenant.
     */
    public Optional<ChannelPartner> findActiveCityAgentForCity(String city, String district) {
        if (city == null || city.isBlank()) {
            return Optional.empty();
        }
        String cityCore = V21PricingCalculator.normalizeCityCore(city);
        Optional<ChannelPartner> cityWide = partnerRepo.findByActiveExclusiveCityKey(tenantScopedCityKey("city:" + cityCore));
        if (cityWide.isPresent() && "active".equalsIgnoreCase(cityWide.get().getStatus())
                && TenantContext.matchesCurrentTenant(cityWide.get().getTenantId())) {
            return cityWide;
        }
        List<ChannelPartner> activeExclusives = partnerRepo.findByPartnerTypeAndStatusOrderByCreatedAtDesc(
                V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE, "active"
        ).stream().filter(this::canUsePartnerInCurrentTenant).toList();
        String distNorm = V21PricingCalculator.normalizeTextKey(district);
        List<ChannelPartner> cityMatches = new ArrayList<>();
        for (ChannelPartner p : activeExclusives) {
            if (cityCore.equals(V21PricingCalculator.normalizeCityCore(p.getCity()))) {
                cityMatches.add(p);
                if (!distNorm.isEmpty() && p.getScopeDescription() != null
                        && V21PricingCalculator.normalizeTextKey(p.getScopeDescription()).contains(distNorm)) {
                    return Optional.of(p);
                }
            }
        }
        if (cityMatches.size() == 1 && V21PricingCalculator.SCOPE_CITY_WIDE.equals(cityMatches.get(0).getAuthorizationScope())) {
            return Optional.of(cityMatches.get(0));
        }
        return Optional.empty();
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listPartners(String partnerType, String status, String city, String q) {
        String kw = StringSupport.trimToEmpty(q).toLowerCase(Locale.ROOT);
        String cityCore = city != null && !city.isBlank() ? V21PricingCalculator.normalizeCityCore(city) : "";

        List<Map<String, Object>> items = partnerRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(this::canUsePartnerInCurrentTenant)
                .filter(p -> partnerType == null || partnerType.isBlank() || "all".equalsIgnoreCase(partnerType)
                        || partnerType.equalsIgnoreCase(p.getPartnerType()))
                .filter(p -> status == null || status.isBlank() || "all".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(p.getStatus()))
                .filter(p -> cityCore.isEmpty() || cityCore.equals(V21PricingCalculator.normalizeCityCore(p.getCity())))
                .filter(p -> kw.isEmpty()
                        || p.getPartnerName().toLowerCase(Locale.ROOT).contains(kw)
                        || p.getPartnerCode().toLowerCase(Locale.ROOT).contains(kw)
                        || (p.getCity() != null && p.getCity().toLowerCase(Locale.ROOT).contains(kw))
                        || (p.getContactName() != null && p.getContactName().toLowerCase(Locale.ROOT).contains(kw)))
                .map(p -> {
                    Map<String, Object> row = serializePartner(p);
                    if (!TenantContext.isGlobalView() && !TenantContext.matchesCurrentTenant(p.getTenantId())) {
                        row.put("is_linked_upstream", true);
                    }
                    return row;
                })
                .toList();

        return Map.of("ok", true, "partners", items, "total", items.size());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getPartnerDetail(String partnerId) {
        ChannelPartner partner = partnerRepo.findById(partnerId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作伙伴不存在"));
        if (!canUsePartnerInCurrentTenant(partner)) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权查看其他租户的合作伙伴详情");
        }
        List<Map<String, Object>> ledger = ledgerRepo.findTop200ByPartnerIdOrderByIdDesc(partnerId).stream()
                .map(this::serializeLedgerEntry)
                .toList();
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("partner", serializePartner(partner));
        resp.put("prepayment_ledger", ledger);
        resp.put("assessment", buildAssessmentSnapshot(partner, null));
        return resp;
    }

    @Transactional
    public Map<String, Object> createPartner(CreatePartnerRequest req, CryptoService.TokenClaims actor) {
        String partnerType = req.partnerType().trim().toLowerCase(Locale.ROOT);
        String partnerName = req.partnerName().trim();
        String now = auditChainService.nowIso();
        LocalDate today = LocalDate.now();

        String partnerCode = StringSupport.trimToEmpty(req.partnerCode()).toUpperCase(Locale.ROOT);
        if (partnerCode.isEmpty()) {
            String prefix = V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(partnerType) ? "AGT-" : "PTN-";
            partnerCode = prefix + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT);
        }
        if (partnerRepo.findByPartnerCode(partnerCode).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "合作伙伴编码已存在：" + partnerCode);
        }

        ChannelPartner partner = new ChannelPartner();
        partner.setPartnerId("ptn_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        partner.setPartnerCode(partnerCode);
        partner.setPartnerName(partnerName);
        partner.setPartnerType(partnerType);
        partner.setStatus("active");
        partner.setProvince(blankToNull(req.province()));
        partner.setCity(blankToNull(req.city()));
        partner.setDistrict(blankToNull(req.district()));
        partner.setContactName(blankToNull(req.contactName()));
        partner.setContactPhone(blankToNull(req.contactPhone()));
        partner.setContactEmail(blankToNull(req.contactEmail()));
        partner.setExceptionsJson(blankToNull(req.exceptionsJson()));
        partner.setNotes(blankToNull(req.notes()));
        partner.setCreatedAt(now);
        partner.setUpdatedAt(now);

        if (V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(partnerType)) {
            if (partner.getCity() == null) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "新增城市独家代理必须填写授权城市（地级市/直辖市）");
            }
            String scope = StringSupport.trimToEmpty(req.authorizationScope()).isEmpty()
                    ? V21PricingCalculator.SCOPE_CITY_WIDE
                    : req.authorizationScope().trim().toLowerCase(Locale.ROOT);
            String scopeDesc = blankToNull(req.scopeDescription());
            String activeKey = tenantScopedCityKey(
                    V21PricingCalculator.buildActiveExclusiveCityKey(partner.getCity(), scope, scopeDesc)
            );

            // Prevent conflict with an existing exclusive agent covering the same city/scope in this tenant
            Optional<ChannelPartner> exactConflict = partnerRepo.findByActiveExclusiveCityKey(activeKey);
            if (exactConflict.isPresent()) {
                throw new BusinessException(ErrorCode.CONFLICT,
                        "该城市/区片已存在生效中的独家代理「" + exactConflict.get().getPartnerName()
                                + "」（" + exactConflict.get().getPartnerCode() + "），同一地级市同一时期仅设 1 家独家代理");
            }
            String cityCore = V21PricingCalculator.normalizeCityCore(partner.getCity());
            if (V21PricingCalculator.SCOPE_CITY_WIDE.equals(scope)) {
                List<ChannelPartner> sameCityExclusives = partnerRepo.findByPartnerTypeAndStatusOrderByCreatedAtDesc(
                        V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE, "active"
                ).stream()
                        .filter(p -> TenantContext.matchesCurrentTenant(p.getTenantId()))
                        .filter(p -> cityCore.equals(V21PricingCalculator.normalizeCityCore(p.getCity()))).toList();
                if (!sameCityExclusives.isEmpty()) {
                    throw new BusinessException(ErrorCode.CONFLICT,
                            "该城市已存在生效中的区片独家代理「" + sameCityExclusives.get(0).getPartnerName()
                                    + "」，不可重复授予全市独家代理");
                }
            } else {
                Optional<ChannelPartner> cityWide = partnerRepo.findByActiveExclusiveCityKey(tenantScopedCityKey("city:" + cityCore));
                if (cityWide.isPresent()) {
                    throw new BusinessException(ErrorCode.CONFLICT,
                            "该城市已授予全市独家代理「" + cityWide.get().getPartnerName() + "」，不可再新增区片独家代理");
                }
            }

            long initialPrepayFen = V21PricingCalculator.yuanToFenOrDefault(
                    req.initialPrepaymentYuan(), V21PricingCalculator.CITY_AGENT_INITIAL_PREPAYMENT_FEN
            );
            if (initialPrepayFen <= 0) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "城市独家代理须设置首批预付款（V2.1 标准为 35,760.00 元，折合 3 校额度）");
            }

            LocalDate authStart = parseDateOrDefault(req.authStartDate(), today);
            LocalDate authEnd = parseDateOrDefault(req.authEndDate(), authStart.plusYears(1));
            if (!authEnd.isAfter(authStart)) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "授权结束日期必须晚于开始日期");
            }

            partner.setAuthorizationScope(scope);
            partner.setScopeDescription(scopeDesc);
            partner.setActiveExclusiveCityKey(activeKey);
            partner.setDiscountBps(V21PricingCalculator.CITY_AGENT_DISCOUNT_BPS);
            partner.setUnitPurchasePriceFen(V21PricingCalculator.CITY_AGENT_UNIT_PRICE_FEN);
            partner.setInitialPrepaymentFen(initialPrepayFen);
            partner.setPrepaymentBalanceFen(initialPrepayFen);
            partner.setPrepaymentDeductedTotalFen(0L);
            partner.setPrepaymentExpireAt(
                    req.prepaymentExpireAt() != null && !req.prepaymentExpireAt().isBlank()
                            ? LocalDate.parse(req.prepaymentExpireAt().trim()).toString()
                            : authEnd.toString()
            );
            partner.setAuthStartDate(authStart.toString());
            partner.setAuthEndDate(authEnd.toString());
            partner.setTarget90dSchools(req.target90dSchools() != null
                    ? req.target90dSchools() : V21PricingCalculator.DEFAULT_TARGET_90D_SCHOOLS);
            partner.setTarget180dSchools(req.target180dSchools() != null
                    ? req.target180dSchools() : V21PricingCalculator.DEFAULT_TARGET_180D_SCHOOLS);
            partner.setAnnualTargetSchools(req.annualTargetSchools() != null
                    ? req.annualTargetSchools() : V21PricingCalculator.DEFAULT_ANNUAL_TARGET_SCHOOLS);
            partner.setRenewalCountsTowardQuota(Boolean.TRUE.equals(req.renewalCountsTowardQuota()));
            partner.setDowngradeDeductionPolicy(
                    StringSupport.trimToEmpty(req.downgradeDeductionPolicy()).isEmpty()
                            ? "continue_until_exhausted"
                            : req.downgradeDeductionPolicy().trim()
            );
            partner.setPriorRightsSnapshotJson(capturePriorRightsSnapshot(partner.getCity(), now));
        } else {
            partner.setAuthorizationScope(V21PricingCalculator.SCOPE_CITY_WIDE);
            partner.setActiveExclusiveCityKey(null);
            partner.setDiscountBps(V21PricingCalculator.ORDINARY_PARTNER_DISCOUNT_BPS);
            partner.setUnitPurchasePriceFen(V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN);
            long initialPrepayFen = V21PricingCalculator.yuanToFenOrDefault(req.initialPrepaymentYuan(), 0L);
            partner.setInitialPrepaymentFen(initialPrepayFen);
            partner.setPrepaymentBalanceFen(initialPrepayFen);
            partner.setPrepaymentDeductedTotalFen(0L);
            partner.setTarget90dSchools(0);
            partner.setTarget180dSchools(0);
            partner.setAnnualTargetSchools(0);
            partner.setRenewalCountsTowardQuota(false);
        }

        partnerRepo.saveAndFlush(partner);

        if (partner.getInitialPrepaymentFen() > 0) {
            ChannelPrepaymentLedgerEntry entry = new ChannelPrepaymentLedgerEntry();
            entry.setPartnerId(partner.getPartnerId());
            entry.setEntryType("initial_prepayment");
            entry.setDeltaFen(partner.getInitialPrepaymentFen());
            entry.setBalanceBeforeFen(0L);
            entry.setBalanceAfterFen(partner.getInitialPrepaymentFen());
            entry.setReferenceNo(blankToNull(req.prepaymentReferenceNo()));
            entry.setDetail("入驻首批预付款入账（+" + V21PricingCalculator.fenToYuan(partner.getInitialPrepaymentFen()) + " 元）");
            entry.setActor(actor.username());
            entry.setCreatedAt(now);
            ledgerRepo.save(entry);
        }

        auditChainService.logAudit(null, partner.getPartnerName(), actor.username(), actor.role(),
                "create_channel_partner",
                "新建渠道伙伴「" + partner.getPartnerName() + "」（" + partner.getPartnerCode()
                        + " / 类型=" + partner.getPartnerType()
                        + (partner.getCity() != null ? " / 城市=" + partner.getCity() : "")
                        + " / 预付款=" + V21PricingCalculator.fenToYuan(partner.getPrepaymentBalanceFen()) + "元）");
        redisMiddleware.evictBusinessCaches();

        return Map.of("ok", true, "partner", serializePartner(partner));
    }

    @Transactional
    public Map<String, Object> updatePartner(String partnerId, UpdatePartnerRequest req, CryptoService.TokenClaims actor) {
        ChannelPartner partner = partnerRepo.findByIdForUpdate(partnerId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作伙伴不存在"));
        if (!TenantContext.matchesCurrentTenant(partner.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的合作伙伴档案");
        }
        if (!StringSupport.trimToEmpty(req.partnerName()).isEmpty()) partner.setPartnerName(req.partnerName().trim());
        if (req.province() != null) partner.setProvince(blankToNull(req.province()));
        if (req.district() != null) partner.setDistrict(blankToNull(req.district()));
        if (req.contactName() != null) partner.setContactName(blankToNull(req.contactName()));
        if (req.contactPhone() != null) partner.setContactPhone(blankToNull(req.contactPhone()));
        if (req.contactEmail() != null) partner.setContactEmail(blankToNull(req.contactEmail()));
        if (req.exceptionsJson() != null) partner.setExceptionsJson(blankToNull(req.exceptionsJson()));
        if (req.notes() != null) partner.setNotes(blankToNull(req.notes()));
        if (req.prepaymentExpireAt() != null && !req.prepaymentExpireAt().isBlank()) {
            partner.setPrepaymentExpireAt(LocalDate.parse(req.prepaymentExpireAt().trim()).toString());
        }
        if (req.authEndDate() != null && !req.authEndDate().isBlank()) {
            partner.setAuthEndDate(LocalDate.parse(req.authEndDate().trim()).toString());
        }
        if (req.target90dSchools() != null) partner.setTarget90dSchools(req.target90dSchools());
        if (req.target180dSchools() != null) partner.setTarget180dSchools(req.target180dSchools());
        if (req.annualTargetSchools() != null) partner.setAnnualTargetSchools(req.annualTargetSchools());
        if (req.renewalCountsTowardQuota() != null) partner.setRenewalCountsTowardQuota(req.renewalCountsTowardQuota());

        if (req.status() != null && !req.status().isBlank()) {
            String nextStatus = req.status().trim().toLowerCase(Locale.ROOT);
            if ("downgraded".equals(partner.getStatus()) && "active".equals(nextStatus)
                    && V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(partner.getPartnerType())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "已降级代理请通过新建或重新签约流程授予独家资格");
            }
            partner.setStatus(nextStatus);
            if ("expired".equals(nextStatus) || "suspended".equals(nextStatus)) {
                if ("expired".equals(nextStatus)) {
                    partner.setActiveExclusiveCityKey(null);
                }
            } else if ("active".equals(nextStatus)
                    && V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(partner.getPartnerType())
                    && partner.getActiveExclusiveCityKey() == null) {
                String activeKey = tenantScopedCityKey(V21PricingCalculator.buildActiveExclusiveCityKey(
                        partner.getCity(), partner.getAuthorizationScope(), partner.getScopeDescription()
                ));
                Optional<ChannelPartner> conflict = partnerRepo.findByActiveExclusiveCityKey(activeKey);
                if (conflict.isPresent() && !conflict.get().getPartnerId().equals(partnerId)) {
                    throw new BusinessException(ErrorCode.CONFLICT, "该城市已有其他生效中的独家代理，无法恢复独家资格");
                }
                partner.setActiveExclusiveCityKey(activeKey);
            }
        }

        partner.setUpdatedAt(auditChainService.nowIso());
        partnerRepo.save(partner);
        auditChainService.logAudit(null, partner.getPartnerName(), actor.username(), actor.role(),
                "update_channel_partner", "更新渠道伙伴「" + partner.getPartnerName() + "」（状态=" + partner.getStatus() + "）");
        redisMiddleware.evictBusinessCaches();
        return Map.of("ok", true, "partner", serializePartner(partner));
    }

    @Transactional
    public Map<String, Object> topUpPrepayment(String partnerId, TopUpPrepaymentRequest req, CryptoService.TokenClaims actor) {
        ChannelPartner partner = partnerRepo.findByIdForUpdate(partnerId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作伙伴不存在"));
        if (!TenantContext.matchesCurrentTenant(partner.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的合作伙伴档案");
        }
        long deltaFen = V21PricingCalculator.yuanToFen(req.amountYuan());
        if (deltaFen <= 0) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "充值金额必须大于 0");
        }
        String now = auditChainService.nowIso();
        long before = partner.getPrepaymentBalanceFen();
        long after = before + deltaFen;
        partner.setPrepaymentBalanceFen(after);
        partner.setUpdatedAt(now);
        partnerRepo.save(partner);

        ChannelPrepaymentLedgerEntry entry = new ChannelPrepaymentLedgerEntry();
        entry.setTenantId(TenantScopeGuard.normalizeTenantId(partner.getTenantId()));
        entry.setPartnerId(partner.getPartnerId());
        entry.setEntryType("topup");
        entry.setDeltaFen(deltaFen);
        entry.setBalanceBeforeFen(before);
        entry.setBalanceAfterFen(after);
        entry.setReferenceNo(blankToNull(req.referenceNo()));
        String detail = !StringSupport.trimToEmpty(req.detail()).isEmpty()
                ? req.detail().trim()
                : ("追加预付款 +" + V21PricingCalculator.fenToYuan(deltaFen) + " 元");
        entry.setDetail(detail);
        entry.setActor(actor.username());
        entry.setCreatedAt(now);
        ledgerRepo.save(entry);

        auditChainService.logAudit(null, partner.getPartnerName(), actor.username(), actor.role(),
                "topup_partner_prepayment",
                "为「" + partner.getPartnerName() + "」追加预付款 +" + V21PricingCalculator.fenToYuan(deltaFen)
                        + " 元（余额 " + V21PricingCalculator.fenToYuan(after) + " 元）");
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("partner", serializePartner(partner));
        resp.put("ledger_entry", serializeLedgerEntry(entry));
        return resp;
    }

    /**
     * Downgrades a city exclusive agent to an ordinary partner when assessment targets are missed:
     * - Releases the city exclusivity lock (`active_exclusive_city_key = null`)
     * - Adjusts purchase tier to 7.5折 (22,350 元/校/年)
     * - PRESERVES unused prepayment balance so it continues to be deductible per V2.1 contract rules
     * - Leaves already activated schools completely unaffected
     */
    @Transactional
    public Map<String, Object> downgradeCityAgent(String partnerId, DowngradePartnerRequest req, CryptoService.TokenClaims actor) {
        ChannelPartner partner = partnerRepo.findByIdForUpdate(partnerId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作伙伴不存在"));
        if (!TenantContext.matchesCurrentTenant(partner.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的合作伙伴档案");
        }
        if (!V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(partner.getPartnerType())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅城市独家代理支持执行降级为普通合作伙伴操作");
        }
        String now = auditChainService.nowIso();
        String reason = req.reason().trim();
        long preservedBalanceFen = partner.getPrepaymentBalanceFen();

        partner.setPartnerType(V21PricingCalculator.PARTNER_TYPE_ORDINARY);
        partner.setStatus("downgraded");
        partner.setActiveExclusiveCityKey(null);
        partner.setDiscountBps(V21PricingCalculator.ORDINARY_PARTNER_DISCOUNT_BPS);
        partner.setUnitPurchasePriceFen(V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN);
        partner.setDowngradedAt(now);
        partner.setDowngradeReason(reason);
        partner.setUpdatedAt(now);
        partnerRepo.save(partner);

        auditChainService.logAudit(null, partner.getPartnerName(), actor.username(), actor.role(),
                "downgrade_city_agent",
                "将城市独家代理「" + partner.getPartnerName() + "」（" + partner.getCity()
                        + "）降级为普通合作伙伴（7.5折 / 22,350元）；已释放城市独家席位，保留剩余预付款 "
                        + V21PricingCalculator.fenToYuan(preservedBalanceFen) + " 元继续抵扣；原因：" + reason);
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("partner", serializePartner(partner));
        resp.put("preserved_prepayment_balance_fen", preservedBalanceFen);
        resp.put("preserved_prepayment_balance_yuan", V21PricingCalculator.fenToYuan(preservedBalanceFen));
        resp.put("message", "已降级为普通合作伙伴，城市独家资格已释放，剩余预付款余额保留可继续按约定抵扣，已开通学校不受影响");
        return resp;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getPartnerAssessment(String partnerId, String assessmentYear) {
        ChannelPartner partner = partnerRepo.findById(partnerId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "合作伙伴不存在"));
        if (!TenantContext.matchesCurrentTenant(partner.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权查看其他租户的合作伙伴详情");
        }
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("partner", serializePartner(partner));
        resp.put("assessment", buildAssessmentSnapshot(partner, assessmentYear));
        return resp;
    }

    public Map<String, Object> buildAssessmentSnapshot(ChannelPartner partner, String assessmentYear) {
        List<BillingOrder> orders = (assessmentYear != null && !assessmentYear.isBlank())
                ? orderRepo.findByCityAgentIdAndAssessmentYearOrderByCreatedAtDesc(partner.getPartnerId(), assessmentYear.trim())
                : orderRepo.findByCityAgentIdOrderByCreatedAtDesc(partner.getPartnerId());

        // If this partner is an ordinary partner (not a city agent), include their signing orders for revenue stats
        if (orders.isEmpty() && V21PricingCalculator.PARTNER_TYPE_ORDINARY.equals(partner.getPartnerType())) {
            orders = orderRepo.findBySigningPartnerIdOrderByCreatedAtDesc(partner.getPartnerId());
        }

        LocalDate authStart = null;
        if (partner.getAuthStartDate() != null && !partner.getAuthStartDate().isBlank()) {
            try {
                authStart = LocalDate.parse(partner.getAuthStartDate().substring(0, 10));
            } catch (Exception ignored) {}
        }
        LocalDate today = LocalDate.now();
        long daysElapsed = authStart != null ? Math.max(0L, ChronoUnit.DAYS.between(authStart, today)) : 0L;

        int directActivatedCount = 0;
        int distributionActivatedCount = 0;
        int nonQuotaActivatedCount = 0;
        Set<String> countedSchoolCodes = new LinkedHashSet<>();
        Set<String> countedWithin90d = new LinkedHashSet<>();
        Set<String> countedWithin180d = new LinkedHashSet<>();

        long totalSchoolPaymentFen = 0L;
        long totalYuanqeeSettlementFen = 0L;
        long totalPrepaymentDeductedFen = 0L;
        long totalAdditionalPayableFen = 0L;
        long totalCityAgentMarginFen = 0L;
        long totalPartnerMarginFen = 0L;

        for (BillingOrder o : orders) {
            if ("refunded".equals(o.getStatus()) || "voided".equals(o.getStatus())) {
                continue;
            }
            if ("paid".equals(o.getPaymentStatus())) {
                totalSchoolPaymentFen += o.getSchoolPaymentFen();
                totalYuanqeeSettlementFen += o.getYuanqeeSettlementFen();
                totalPrepaymentDeductedFen += o.getPrepaymentDeductedFen();
                totalAdditionalPayableFen += o.getAdditionalPayableFen();
                totalCityAgentMarginFen += o.getCityAgentMarginFen();
                totalPartnerMarginFen += o.getPartnerMarginFen();
            }
            if ("activated".equals(o.getStatus())) {
                if (V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DIRECT.equals(o.getDealMode())) {
                    directActivatedCount++;
                } else if (V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DISTRIBUTION.equals(o.getDealMode())) {
                    distributionActivatedCount++;
                }
                if (o.isCountsTowardQuota()) {
                    countedSchoolCodes.add(o.getSchoolCode());
                    if (authStart != null && o.getActivatedAt() != null && o.getActivatedAt().length() >= 10) {
                        try {
                            LocalDate actDate = LocalDate.parse(o.getActivatedAt().substring(0, 10));
                            long actDay = ChronoUnit.DAYS.between(authStart, actDate);
                            if (actDay <= 90L) countedWithin90d.add(o.getSchoolCode());
                            if (actDay <= 180L) countedWithin180d.add(o.getSchoolCode());
                        } catch (Exception ignored) {}
                    }
                } else {
                    nonQuotaActivatedCount++;
                }
            }
        }

        int countedTotal = countedSchoolCodes.size();
        int counted90 = authStart != null ? countedWithin90d.size() : countedTotal;
        int counted180 = authStart != null ? countedWithin180d.size() : countedTotal;

        Map<String, Object> milestones = new LinkedHashMap<>();
        milestones.put("target_90d_schools", partner.getTarget90dSchools());
        milestones.put("achieved_90d_schools", counted90);
        milestones.put("status_90d", evaluateMilestone(counted90, partner.getTarget90dSchools(), daysElapsed, 90L));
        milestones.put("target_180d_schools", partner.getTarget180dSchools());
        milestones.put("achieved_180d_schools", counted180);
        milestones.put("status_180d", evaluateMilestone(counted180, partner.getTarget180dSchools(), daysElapsed, 180L));
        milestones.put("annual_target_schools", partner.getAnnualTargetSchools());
        milestones.put("achieved_annual_schools", countedTotal);
        milestones.put("status_annual", evaluateMilestone(countedTotal, partner.getAnnualTargetSchools(), daysElapsed, 365L));
        milestones.put("days_elapsed", daysElapsed);

        Map<String, Object> financials = new LinkedHashMap<>();
        financials.put("total_school_payment_fen", totalSchoolPaymentFen);
        financials.put("total_school_payment_yuan", V21PricingCalculator.fenToYuan(totalSchoolPaymentFen));
        financials.put("total_yuanqee_settlement_fen", totalYuanqeeSettlementFen);
        financials.put("total_yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(totalYuanqeeSettlementFen));
        financials.put("total_prepayment_deducted_fen", totalPrepaymentDeductedFen);
        financials.put("total_prepayment_deducted_yuan", V21PricingCalculator.fenToYuan(totalPrepaymentDeductedFen));
        financials.put("total_additional_payable_fen", totalAdditionalPayableFen);
        financials.put("total_additional_payable_yuan", V21PricingCalculator.fenToYuan(totalAdditionalPayableFen));
        financials.put("total_city_agent_margin_fen", totalCityAgentMarginFen);
        financials.put("total_city_agent_margin_yuan", V21PricingCalculator.fenToYuan(totalCityAgentMarginFen));
        financials.put("total_partner_margin_fen", totalPartnerMarginFen);
        financials.put("total_partner_margin_yuan", V21PricingCalculator.fenToYuan(totalPartnerMarginFen));
        financials.put("remaining_prepayment_fen", partner.getPrepaymentBalanceFen());
        financials.put("remaining_prepayment_yuan", V21PricingCalculator.fenToYuan(partner.getPrepaymentBalanceFen()));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("assessment_year", assessmentYear != null && !assessmentYear.isBlank() ? assessmentYear.trim() : "all");
        out.put("direct_activated_schools", directActivatedCount);
        out.put("distribution_activated_schools", distributionActivatedCount);
        out.put("counted_quota_schools", countedTotal);
        out.put("counted_school_codes", new ArrayList<>(countedSchoolCodes));
        out.put("non_quota_activated_orders", nonQuotaActivatedCount);
        out.put("renewal_counts_toward_quota", partner.isRenewalCountsTowardQuota());
        out.put("milestones", milestones);
        out.put("financials", financials);
        return out;
    }

    private String evaluateMilestone(int achieved, int target, long daysElapsed, long windowDays) {
        if (target <= 0) return "not_applicable";
        if (achieved >= target) return "passed";
        if (daysElapsed > windowDays) return "missed";
        if (windowDays - daysElapsed <= 15L) return "at_risk";
        return "in_progress";
    }

    private String capturePriorRightsSnapshot(String city, String now) {
        String cityCore = V21PricingCalculator.normalizeCityCore(city);
        List<Map<String, Object>> existingOrgs = new ArrayList<>();
        for (Organization o : orgRepo.findAllByOrderByCreatedAtDesc()) {
            if (o.getRegion() != null && V21PricingCalculator.normalizeTextKey(o.getRegion()).contains(cityCore)) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("org_id", o.getOrgId());
                item.put("org_code", o.getOrgCode());
                item.put("school_code", o.getSchoolCode());
                item.put("school_name", o.getSchoolName());
                item.put("region", o.getRegion());
                item.put("status", o.getStatus());
                existingOrgs.add(item);
            }
        }
        List<Map<String, Object>> activeRegs = new ArrayList<>();
        for (SchoolRegistration r : registrationRepo.findAllByOrderByCreatedAtDesc()) {
            if (V21PricingCalculator.ACTIVE_REGISTRATION_STATUSES.contains(r.getStatus())
                    && cityCore.equals(V21PricingCalculator.normalizeCityCore(r.getCity()))) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("registration_id", r.getRegistrationId());
                item.put("school_code", r.getSchoolCode());
                item.put("school_name", r.getSchoolName());
                item.put("reporting_partner_id", r.getReportingPartnerId());
                item.put("status", r.getStatus());
                item.put("protection_end_date", r.getProtectionEndDate());
                activeRegs.add(item);
            }
        }
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("captured_at", now);
        snapshot.put("city", city);
        snapshot.put("existing_organizations_count", existingOrgs.size());
        snapshot.put("existing_organizations", existingOrgs);
        snapshot.put("active_registrations_count", activeRegs.size());
        snapshot.put("active_registrations", activeRegs);
        try {
            return objectMapper.writeValueAsString(snapshot);
        } catch (Exception e) {
            return "{}";
        }
    }

    public Map<String, Object> serializePartner(ChannelPartner p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("partner_id", p.getPartnerId());
        m.put("partner_code", p.getPartnerCode());
        m.put("partner_name", p.getPartnerName());
        m.put("partner_type", p.getPartnerType());
        m.put("status", p.getStatus());
        m.put("province", p.getProvince());
        m.put("city", p.getCity());
        m.put("district", p.getDistrict());
        m.put("authorization_scope", p.getAuthorizationScope());
        m.put("scope_description", p.getScopeDescription());
        m.put("exceptions_json", p.getExceptionsJson());
        m.put("contact_name", p.getContactName());
        m.put("contact_phone", p.getContactPhone());
        m.put("contact_email", p.getContactEmail());
        m.put("discount_bps", p.getDiscountBps());
        m.put("discount_rate_label", p.getDiscountBps() == 4000 ? "4折" : p.getDiscountBps() == 7500 ? "7.5折" : (p.getDiscountBps() / 100.0) + "%");
        m.put("unit_purchase_price_fen", p.getUnitPurchasePriceFen());
        m.put("unit_purchase_price_yuan", V21PricingCalculator.fenToYuan(p.getUnitPurchasePriceFen()));
        m.put("initial_prepayment_fen", p.getInitialPrepaymentFen());
        m.put("initial_prepayment_yuan", V21PricingCalculator.fenToYuan(p.getInitialPrepaymentFen()));
        m.put("prepayment_balance_fen", p.getPrepaymentBalanceFen());
        m.put("prepayment_balance_yuan", V21PricingCalculator.fenToYuan(p.getPrepaymentBalanceFen()));
        m.put("prepayment_deducted_total_fen", p.getPrepaymentDeductedTotalFen());
        m.put("prepayment_deducted_total_yuan", V21PricingCalculator.fenToYuan(p.getPrepaymentDeductedTotalFen()));
        m.put("prepayment_expire_at", p.getPrepaymentExpireAt());
        m.put("auth_start_date", p.getAuthStartDate());
        m.put("auth_end_date", p.getAuthEndDate());
        m.put("target_90d_schools", p.getTarget90dSchools());
        m.put("target_180d_schools", p.getTarget180dSchools());
        m.put("annual_target_schools", p.getAnnualTargetSchools());
        m.put("renewal_counts_toward_quota", p.isRenewalCountsTowardQuota());
        m.put("downgrade_deduction_policy", p.getDowngradeDeductionPolicy());
        m.put("downgraded_at", p.getDowngradedAt());
        m.put("downgrade_reason", p.getDowngradeReason());
        m.put("prior_rights_snapshot_json", p.getPriorRightsSnapshotJson());
        m.put("notes", p.getNotes());
        m.put("created_at", p.getCreatedAt());
        m.put("updated_at", p.getUpdatedAt());
        return m;
    }

    public Map<String, Object> serializeLedgerEntry(ChannelPrepaymentLedgerEntry e) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", e.getId());
        m.put("partner_id", e.getPartnerId());
        m.put("entry_type", e.getEntryType());
        m.put("delta_fen", e.getDeltaFen());
        m.put("delta_yuan", V21PricingCalculator.fenToYuan(e.getDeltaFen()));
        m.put("balance_before_fen", e.getBalanceBeforeFen());
        m.put("balance_before_yuan", V21PricingCalculator.fenToYuan(e.getBalanceBeforeFen()));
        m.put("balance_after_fen", e.getBalanceAfterFen());
        m.put("balance_after_yuan", V21PricingCalculator.fenToYuan(e.getBalanceAfterFen()));
        m.put("order_id", e.getOrderId());
        m.put("school_code", e.getSchoolCode());
        m.put("reference_no", e.getReferenceNo());
        m.put("detail", e.getDetail());
        m.put("actor", e.getActor());
        m.put("created_at", e.getCreatedAt());
        return m;
    }

    private static LocalDate parseDateOrDefault(String raw, LocalDate fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            return LocalDate.parse(raw.trim());
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "日期格式须为 YYYY-MM-DD：" + raw);
        }
    }

    private static String blankToNull(String raw) {
        if (raw == null || raw.isBlank()) return null;
        return raw.trim();
    }
}
