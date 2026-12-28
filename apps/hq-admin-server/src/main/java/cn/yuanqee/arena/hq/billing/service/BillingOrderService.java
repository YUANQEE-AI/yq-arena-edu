package cn.yuanqee.arena.hq.billing.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService;
import cn.yuanqee.arena.hq.billing.V21PricingCalculator.SettlementBreakdown;
import cn.yuanqee.arena.hq.billing.dto.BillingDtos.*;
import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.entity.ChannelPrepaymentLedgerEntry;
import cn.yuanqee.arena.hq.billing.entity.SchoolRegistration;
import cn.yuanqee.arena.hq.billing.repository.BillingOrderRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPrepaymentLedgerRepository;
import cn.yuanqee.arena.hq.billing.repository.SchoolRegistrationRepository;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.RevokeLicenseRequest;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;

/**
 * V2.1 Single-school annual billing order lifecycle:
 * quote -> create (with anti-bypass protection guard) -> confirm payment (atomic prepayment deduction)
 * -> business & finance dual review -> activate (auto-issues 1-year EDU-S1 45-seat license & quota dedup)
 * -> first-lesson acceptance -> settlement sheet & CSV export / refund reversal.
 */
@Service
public class BillingOrderService {

    private final BillingOrderRepository orderRepo;
    private final ChannelPartnerRepository partnerRepo;
    private final ChannelPrepaymentLedgerRepository ledgerRepo;
    private final SchoolRegistrationRepository registrationRepo;
    private final OrganizationRepository orgRepo;
    private final ChannelPartnerService partnerService;
    private final LicenseVoucherService licenseVoucherService;
    private final DeviceHeartbeatService deviceHeartbeatService;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;
    private final FinanceChannelConfigService financeConfigService;
    private final boolean v21AnnualOnlyNewContracts;
    private final TenantScopeGuard scopeGuard;
    private final LicenseRecordRepository licenseRepo;

    public BillingOrderService(
            BillingOrderRepository orderRepo,
            ChannelPartnerRepository partnerRepo,
            ChannelPrepaymentLedgerRepository ledgerRepo,
            SchoolRegistrationRepository registrationRepo,
            OrganizationRepository orgRepo,
            ChannelPartnerService partnerService,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper,
            FinanceChannelConfigService financeConfigService,
            boolean v21AnnualOnlyNewContracts
    ) {
        this(orderRepo, partnerRepo, ledgerRepo, registrationRepo, orgRepo, partnerService,
                licenseVoucherService, deviceHeartbeatService, cryptoService, encryptionEngine,
                auditChainService, redisMiddleware, objectMapper, financeConfigService,
                v21AnnualOnlyNewContracts, null, null);
    }

    @Autowired
    public BillingOrderService(
            BillingOrderRepository orderRepo,
            ChannelPartnerRepository partnerRepo,
            ChannelPrepaymentLedgerRepository ledgerRepo,
            SchoolRegistrationRepository registrationRepo,
            OrganizationRepository orgRepo,
            ChannelPartnerService partnerService,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper,
            FinanceChannelConfigService financeConfigService,
            @Value("${yq.hq.billing.v21-annual-only-new-contracts:false}") boolean v21AnnualOnlyNewContracts,
            ObjectProvider<TenantScopeGuard> scopeGuardProvider,
            ObjectProvider<LicenseRecordRepository> licenseRepoProvider
    ) {
        this.orderRepo = orderRepo;
        this.partnerRepo = partnerRepo;
        this.ledgerRepo = ledgerRepo;
        this.registrationRepo = registrationRepo;
        this.orgRepo = orgRepo;
        this.partnerService = partnerService;
        this.licenseVoucherService = licenseVoucherService;
        this.deviceHeartbeatService = deviceHeartbeatService;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
        this.financeConfigService = financeConfigService;
        this.v21AnnualOnlyNewContracts = v21AnnualOnlyNewContracts;
        this.scopeGuard = scopeGuardProvider != null ? scopeGuardProvider.getIfAvailable() : null;
        this.licenseRepo = licenseRepoProvider != null ? licenseRepoProvider.getIfAvailable() : null;
    }

    private record ResolvedDealContext(
            String dealMode,
            ChannelPartner signingPartner,
            ChannelPartner cityAgent,
            String upstreamSupplierType,
            String upstreamSupplierPartnerId,
            ChannelPartner prepaymentPartner,
            long ordinaryUnitPriceFen,
            long cityAgentUnitPriceFen
    ) {}

    public Map<String, Object> getPolicy() {
        Map<String, Object> pricing = new LinkedHashMap<>();
        pricing.put("policy_version", V21PricingCalculator.POLICY_VERSION);
        boolean annualOnly = financeConfigService != null
                ? financeConfigService.getFinancePolicy().v21AnnualOnlyNewContracts()
                : v21AnnualOnlyNewContracts;
        pricing.put("v21_annual_only_new_contracts", annualOnly);
        pricing.put("standard_annual_price_fen", V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN);
        pricing.put("standard_annual_price_yuan", V21PricingCalculator.fenToYuan(V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN));
        pricing.put("ordinary_partner_discount_bps", V21PricingCalculator.ORDINARY_PARTNER_DISCOUNT_BPS);
        pricing.put("ordinary_partner_unit_price_fen", V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN);
        pricing.put("ordinary_partner_unit_price_yuan", V21PricingCalculator.fenToYuan(V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN));
        pricing.put("ordinary_partner_list_margin_yuan", V21PricingCalculator.fenToYuan(
                V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN - V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN));
        pricing.put("city_agent_discount_bps", V21PricingCalculator.CITY_AGENT_DISCOUNT_BPS);
        pricing.put("city_agent_unit_price_fen", V21PricingCalculator.CITY_AGENT_UNIT_PRICE_FEN);
        pricing.put("city_agent_unit_price_yuan", V21PricingCalculator.fenToYuan(V21PricingCalculator.CITY_AGENT_UNIT_PRICE_FEN));
        pricing.put("city_agent_initial_prepayment_schools", V21PricingCalculator.CITY_AGENT_PREPAYMENT_SCHOOLS);
        pricing.put("city_agent_initial_prepayment_fen", V21PricingCalculator.CITY_AGENT_INITIAL_PREPAYMENT_FEN);
        pricing.put("city_agent_initial_prepayment_yuan", V21PricingCalculator.fenToYuan(V21PricingCalculator.CITY_AGENT_INITIAL_PREPAYMENT_FEN));
        pricing.put("city_agent_direct_list_margin_yuan", V21PricingCalculator.fenToYuan(
                V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN - V21PricingCalculator.CITY_AGENT_UNIT_PRICE_FEN));
        pricing.put("city_agent_distribution_margin_yuan", V21PricingCalculator.fenToYuan(
                V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN - V21PricingCalculator.CITY_AGENT_UNIT_PRICE_FEN));

        Map<String, Object> serviceScope = new LinkedHashMap<>();
        serviceScope.put("billing_cycle", "annual_subscription");
        serviceScope.put("default_sku", "EDU-S1");
        serviceScope.put("service_months", V21PricingCalculator.DEFAULT_SERVICE_MONTHS);
        serviceScope.put("standard_student_seats", V21PricingCalculator.STANDARD_STUDENT_SEATS);
        serviceScope.put("standard_teacher_accounts", V21PricingCalculator.STANDARD_TEACHER_ACCOUNTS);
        serviceScope.put("base_curriculum_units", V21PricingCalculator.BASE_CURRICULUM_UNITS);
        serviceScope.put("expansion_curriculum_units", V21PricingCalculator.EXPANSION_CURRICULUM_UNITS);
        serviceScope.put("online_training_per_semester", 1);

        Map<String, Object> governance = new LinkedHashMap<>();
        governance.put("registration_default_protection_days", V21PricingCalculator.DEFAULT_PROTECTION_DAYS);
        governance.put("registration_max_protection_days", V21PricingCalculator.MAX_PROTECTION_DAYS);
        governance.put("city_agent_target_90d_schools", V21PricingCalculator.DEFAULT_TARGET_90D_SCHOOLS);
        governance.put("city_agent_target_180d_schools", V21PricingCalculator.DEFAULT_TARGET_180D_SCHOOLS);
        governance.put("city_agent_default_annual_target_schools", V21PricingCalculator.DEFAULT_ANNUAL_TARGET_SCHOOLS);
        governance.put("same_school_counted_once_per_year", true);
        governance.put("prepayment_and_demo_excluded_from_quota", true);

        return Map.of("ok", true, "pricing", pricing, "service_scope", serviceScope, "governance", governance);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> quoteOrder(QuoteOrderRequest req) {
        ResolvedDealContext ctx = resolveDealContext(
                req.city(), null, req.signingPartnerId(), req.cityAgentId(), req.dealMode()
        );
        long schoolPaymentFen = V21PricingCalculator.yuanToFenOrDefault(
                req.schoolPaymentYuan(), V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN
        );
        boolean usePrepay = req.usePrepayment() == null || req.usePrepayment();
        long availablePrepay = (usePrepay && ctx.prepaymentPartner() != null)
                ? ctx.prepaymentPartner().getPrepaymentBalanceFen()
                : 0L;

        SettlementBreakdown calc = V21PricingCalculator.calculateSettlement(
                ctx.dealMode(),
                schoolPaymentFen,
                V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN,
                ctx.ordinaryUnitPriceFen(),
                ctx.cityAgentUnitPriceFen(),
                availablePrepay
        );

        Map<String, Object> quote = new LinkedHashMap<>();
        quote.put("deal_mode", calc.dealMode());
        quote.put("upstream_supplier_type", calc.upstreamSupplierType());
        quote.put("upstream_supplier_partner_id", ctx.upstreamSupplierPartnerId());
        quote.put("signing_partner_id", ctx.signingPartner() != null ? ctx.signingPartner().getPartnerId() : null);
        quote.put("signing_partner_name", ctx.signingPartner() != null ? ctx.signingPartner().getPartnerName() : null);
        quote.put("city_agent_id", ctx.cityAgent() != null ? ctx.cityAgent().getPartnerId() : null);
        quote.put("city_agent_name", ctx.cityAgent() != null ? ctx.cityAgent().getPartnerName() : null);
        quote.put("prepayment_partner_id", ctx.prepaymentPartner() != null ? ctx.prepaymentPartner().getPartnerId() : null);
        quote.put("available_prepayment_fen", availablePrepay);
        quote.put("available_prepayment_yuan", V21PricingCalculator.fenToYuan(availablePrepay));
        putBreakdownFields(quote, calc);
        return Map.of("ok", true, "quote", quote);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listOrders(String status, String city, String partnerId, String schoolCode, String assessmentYear) {
        String cityCore = city != null && !city.isBlank() ? V21PricingCalculator.normalizeCityCore(city) : "";
        String sc = StringSupport.trimToEmpty(schoolCode).toUpperCase(Locale.ROOT);
        Map<String, ChannelPartner> partnerMap = loadAllPartnerMap();

        List<Map<String, Object>> items = orderRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId()))
                .filter(o -> status == null || status.isBlank() || "all".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(o.getStatus()))
                .filter(o -> cityCore.isEmpty() || cityCore.equals(V21PricingCalculator.normalizeCityCore(o.getCity())))
                .filter(o -> partnerId == null || partnerId.isBlank()
                        || partnerId.equals(o.getSigningPartnerId())
                        || partnerId.equals(o.getCityAgentId())
                        || partnerId.equals(o.getReportingPartnerId()))
                .filter(o -> sc.isEmpty() || sc.equalsIgnoreCase(o.getSchoolCode()))
                .filter(o -> assessmentYear == null || assessmentYear.isBlank()
                        || assessmentYear.trim().equalsIgnoreCase(o.getAssessmentYear()))
                .map(o -> serializeOrder(o, partnerMap))
                .toList();

        return Map.of("ok", true, "orders", items, "total", items.size());
    }

    @Transactional
    public Map<String, Object> createOrder(CreateOrderRequest req, CryptoService.TokenClaims actor) {
        String now = auditChainService.nowIso();
        LocalDate today = LocalDate.now();
        String businessType = StringSupport.trimToEmpty(req.businessType()).isEmpty()
                ? V21PricingCalculator.BUSINESS_NEW_SIGN
                : req.businessType().trim().toLowerCase(Locale.ROOT);
        String schoolName = req.schoolName().trim();
        String city = req.city().trim();
        String district = blankToNull(req.district());

        // Resolve linked registration (explicit ID or active protected registration for the same school)
        SchoolRegistration reg = null;
        if (!StringSupport.trimToEmpty(req.registrationId()).isEmpty()) {
            reg = registrationRepo.findById(req.registrationId().trim())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "关联的单校报备记录不存在"));
            if (!TenantContext.matchesCurrentTenant(reg.getTenantId())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权关联其他租户的报备记录");
            }
        } else {
            String identityInput = V21PricingCalculator.buildSchoolIdentityInput(city, schoolName);
            List<String> identityCandidates = encryptionEngine.blindIndexCandidates("school_identity", identityInput);
            Optional<SchoolRegistration> activeRegOpt = registrationRepo.findFirstByActiveProtectionSchoolKeyIn(identityCandidates);
            if (activeRegOpt.isPresent() && TenantContext.matchesCurrentTenant(activeRegOpt.get().getTenantId())) {
                reg = activeRegOpt.get();
            }
        }

        // Resolve signing partner & city agent
        String requestedSigningPartnerId = blankToNull(req.signingPartnerId());
        if (requestedSigningPartnerId == null && reg != null && req.dealMode() == null) {
            requestedSigningPartnerId = reg.getReportingPartnerId();
        }
        ResolvedDealContext ctx = resolveDealContext(
                city, district, requestedSigningPartnerId, blankToNull(req.cityAgentId()), blankToNull(req.dealMode())
        );

        // V2.1 Anti-Bypass Guard: during active protection, neither Yuanqee nor city agent may bypass reporting partner
        if (reg != null
                && V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(reg.getStatus())
                && reg.getProtectionEndDate() != null
                && !LocalDate.parse(reg.getProtectionEndDate()).isBefore(today)) {
            String protectedPartnerId = reg.getReportingPartnerId();
            String effectiveSignerId = ctx.signingPartner() != null ? ctx.signingPartner().getPartnerId() : null;
            if (!protectedPartnerId.equals(effectiveSignerId)) {
                boolean superAdminOverride = HqRole.fromCode(actor.role()) == HqRole.SUPER_ADMIN
                        && !StringSupport.trimToEmpty(req.bypassOverrideReason()).isEmpty();
                if (!superAdminOverride) {
                    throw new BusinessException(ErrorCode.CONFLICT,
                            "该学校处于合作伙伴报备保护期内（报备编号 " + reg.getRegistrationId()
                                    + "，保护期至 " + reg.getProtectionEndDate()
                                    + "），元企及城市独家代理不得绕过原报备合作伙伴直接签约；如双方已书面移交，请由超级管理员填写 bypass_override_reason 后办理");
                }
            }
        }

        // Resolve unique school_code & renewal owner continuity
        Organization existingOrg = null;
        if (!StringSupport.trimToEmpty(req.orgId()).isEmpty()) {
            existingOrg = orgRepo.findById(req.orgId().trim())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "关联的合作单位不存在"));
            if (!TenantContext.matchesCurrentTenant(existingOrg.getTenantId())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权关联其他租户的学校单位");
            }
        }

        String schoolCode = StringSupport.trimToEmpty(req.schoolCode()).toUpperCase(Locale.ROOT);
        if (schoolCode.isEmpty() && reg != null) {
            schoolCode = reg.getSchoolCode();
        }
        if (schoolCode.isEmpty() && existingOrg != null && existingOrg.getSchoolCode() != null) {
            schoolCode = existingOrg.getSchoolCode();
        }
        if (schoolCode.isEmpty()) {
            String identityInput = V21PricingCalculator.buildSchoolIdentityInput(city, schoolName);
            Optional<SchoolRegistration> prevReg = registrationRepo.findFirstBySchoolIdentityHashInOrderByCreatedAtDesc(
                    encryptionEngine.blindIndexCandidates("school_identity", identityInput)
            );
            if (prevReg.isPresent()) {
                schoolCode = prevReg.get().getSchoolCode();
            } else {
                schoolCode = "SCH-" + today.getYear() + "-"
                        + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT);
            }
        }

        String renewalOwnerPartnerId = blankToNull(req.renewalOwnerPartnerId());
        if (renewalOwnerPartnerId == null && V21PricingCalculator.BUSINESS_RENEWAL.equals(businessType)) {
            List<BillingOrder> priorOrders = orderRepo.findBySchoolCodeOrderByCreatedAtDesc(schoolCode);
            for (BillingOrder po : priorOrders) {
                if (po.getRenewalOwnerPartnerId() != null && !po.getRenewalOwnerPartnerId().isBlank()) {
                    renewalOwnerPartnerId = po.getRenewalOwnerPartnerId();
                    break;
                }
            }
        }
        if (renewalOwnerPartnerId == null) {
            renewalOwnerPartnerId = ctx.signingPartner() != null ? ctx.signingPartner().getPartnerId()
                    : (reg != null ? reg.getReportingPartnerId() : null);
        }

        long schoolPaymentFen = V21PricingCalculator.yuanToFenOrDefault(
                req.schoolPaymentYuan(), V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN
        );
        boolean usePrepay = req.usePrepayment() == null || req.usePrepayment();
        long availablePrepay = (usePrepay && ctx.prepaymentPartner() != null)
                ? ctx.prepaymentPartner().getPrepaymentBalanceFen()
                : 0L;

        SettlementBreakdown calc = V21PricingCalculator.calculateSettlement(
                ctx.dealMode(),
                schoolPaymentFen,
                V21PricingCalculator.STANDARD_ANNUAL_PRICE_FEN,
                ctx.ordinaryUnitPriceFen(),
                ctx.cityAgentUnitPriceFen(),
                availablePrepay
        );

        List<String> packIds = (req.packIds() != null && !req.packIds().isEmpty())
                ? req.packIds()
                : List.of("base_v2", "arm_expansion", "park_expansion");

        LocalDate svcStart = parseDateOrDefault(req.serviceStartDate(), today);
        LocalDate svcEnd = parseDateOrDefault(req.serviceEndDate(), svcStart.plusYears(1));
        if (!svcEnd.isAfter(svcStart)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "服务结束日期必须晚于开始日期");
        }

        String assessmentYear = !StringSupport.trimToEmpty(req.assessmentYear()).isEmpty()
                ? req.assessmentYear().trim()
                : ("Y" + svcStart.getYear());

        BillingOrder order = new BillingOrder();
        order.setOrderId("ORD-" + today.getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT));
        order.setContractNo(blankToNull(req.contractNo()));
        order.setBusinessType(businessType);
        order.setDealMode(calc.dealMode());
        order.setStatus(V21PricingCalculator.ORDER_CONFIRMED);
        order.setSchoolCode(schoolCode);
        order.setSchoolName(schoolName);
        order.setProvince(blankToNull(req.province()));
        order.setCity(city);
        order.setDistrict(district);
        order.setOrgId(existingOrg != null ? existingOrg.getOrgId() : (reg != null ? reg.getOrgId() : null));
        order.setRegistrationId(reg != null ? reg.getRegistrationId() : null);
        order.setReportingPartnerId(
                !StringSupport.trimToEmpty(req.reportingPartnerId()).isEmpty()
                        ? req.reportingPartnerId().trim()
                        : (reg != null ? reg.getReportingPartnerId()
                        : (ctx.signingPartner() != null ? ctx.signingPartner().getPartnerId() : null))
        );
        order.setSigningPartnerId(ctx.signingPartner() != null ? ctx.signingPartner().getPartnerId() : null);
        order.setCityAgentId(ctx.cityAgent() != null ? ctx.cityAgent().getPartnerId() : null);
        order.setUpstreamSupplierType(ctx.upstreamSupplierType());
        order.setUpstreamSupplierPartnerId(ctx.upstreamSupplierPartnerId());
        order.setRenewalOwnerPartnerId(renewalOwnerPartnerId);

        order.setListPriceFen(calc.listPriceFen());
        order.setSchoolPaymentFen(calc.schoolPaymentFen());
        order.setPartnerPurchasePriceFen(calc.partnerPurchasePriceFen());
        order.setYuanqeeSettlementFen(calc.yuanqeeSettlementFen());
        order.setPrepaymentDeductedFen(0L); // Deducted atomically on confirmPayment
        order.setAdditionalPayableFen(calc.additionalPayableFen());
        order.setPrepaymentBalanceAfterFen(availablePrepay);
        order.setCityAgentMarginFen(calc.cityAgentMarginFen());
        order.setPartnerMarginFen(calc.partnerMarginFen());
        order.setPrepaymentPartnerId(ctx.prepaymentPartner() != null ? ctx.prepaymentPartner().getPartnerId() : null);
        order.setPaymentStatus("unpaid");
        order.setInvoiceTitle(blankToNull(req.invoiceTitle()));
        order.setInvoiceNo(blankToNull(req.invoiceNo()));

        order.setStudentSeats(req.studentSeats() != null ? req.studentSeats() : V21PricingCalculator.STANDARD_STUDENT_SEATS);
        order.setTeacherAccounts(req.teacherAccounts() != null ? req.teacherAccounts() : V21PricingCalculator.STANDARD_TEACHER_ACCOUNTS);
        try {
            order.setCoursePacksJson(objectMapper.writeValueAsString(packIds));
        } catch (Exception e) {
            order.setCoursePacksJson("[\"base_v2\"]");
        }
        order.setServiceStartDate(svcStart.toString());
        order.setServiceEndDate(svcEnd.toString());
        order.setAssessmentCity(ctx.cityAgent() != null ? ctx.cityAgent().getCity() : city);
        order.setAssessmentYear(assessmentYear);
        order.setCountsTowardQuota(false); // Set strictly upon paid + formal license activation
        order.setQuotaDedupKey(null);
        String notes = blankToNull(req.notes());
        if (!StringSupport.trimToEmpty(req.bypassOverrideReason()).isEmpty()) {
            String overrideNote = "[保护期特批移交] " + req.bypassOverrideReason().trim();
            notes = notes == null ? overrideNote : (notes + "\n" + overrideNote);
        }
        order.setNotes(notes);
        order.setCreatedBy(actor.username());
        order.setCreatedAt(now);
        order.setUpdatedAt(now);

        orderRepo.saveAndFlush(order);
        auditChainService.logAudit(order.getOrgId(), schoolName, actor.username(), actor.role(),
                "create_billing_order",
                "创建 V2.1 年度服务订单 " + order.getOrderId() + "（学校编码 " + schoolCode
                        + " / 模式=" + order.getDealMode()
                        + " / 学校成交=" + V21PricingCalculator.fenToYuan(order.getSchoolPaymentFen())
                        + "元 / 元企结算=" + V21PricingCalculator.fenToYuan(order.getYuanqeeSettlementFen()) + "元）");
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("order", serializeOrder(order, loadPartnerMapForOrder(order)));
        resp.put("expected_prepayment_deduction_yuan", V21PricingCalculator.fenToYuan(calc.prepaymentDeductedFen()));
        resp.put("expected_additional_payable_yuan", V21PricingCalculator.fenToYuan(calc.additionalPayableFen()));
        return resp;
    }

    /**
     * Confirms settlement payment for an order and atomically deducts any applicable prepayment balance
     * under a PESSIMISTIC_WRITE row lock on the prepayment partner, writing an immutable ledger entry.
     */
    @Transactional
    public Map<String, Object> confirmPayment(String orderId, ConfirmOrderPaymentRequest req, CryptoService.TokenClaims actor) {
        BillingOrder order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的结算订单");
        }
        if ("paid".equalsIgnoreCase(order.getPaymentStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "该订单已完成结算确认，请勿重复核销");
        }
        if (V21PricingCalculator.ORDER_REFUNDED.equals(order.getStatus())
                || V21PricingCalculator.ORDER_VOIDED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "已作废或已退款订单不可确认收款");
        }

        String now = auditChainService.nowIso();
        boolean usePrepay = req.usePrepayment() == null || req.usePrepayment();
        long deductedFen = 0L;
        long additionalPayableFen = order.getYuanqeeSettlementFen();
        long balanceAfterFen = 0L;
        ChannelPrepaymentLedgerEntry ledgerEntry = null;

        if (order.getPrepaymentPartnerId() != null) {
            ChannelPartner prepayPartner = partnerRepo.findByIdForUpdate(order.getPrepaymentPartnerId())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "预付款归属伙伴不存在"));
            long availableFen = prepayPartner.getPrepaymentBalanceFen();
            if (usePrepay && availableFen > 0 && order.getYuanqeeSettlementFen() > 0) {
                deductedFen = Math.min(availableFen, order.getYuanqeeSettlementFen());
                additionalPayableFen = order.getYuanqeeSettlementFen() - deductedFen;
                balanceAfterFen = availableFen - deductedFen;

                prepayPartner.setPrepaymentBalanceFen(balanceAfterFen);
                prepayPartner.setPrepaymentDeductedTotalFen(prepayPartner.getPrepaymentDeductedTotalFen() + deductedFen);
                prepayPartner.setUpdatedAt(now);
                partnerRepo.saveAndFlush(prepayPartner);

                ledgerEntry = new ChannelPrepaymentLedgerEntry();
                ledgerEntry.setTenantId(TenantScopeGuard.normalizeTenantId(prepayPartner.getTenantId()));
                ledgerEntry.setPartnerId(prepayPartner.getPartnerId());
                ledgerEntry.setEntryType("order_deduct");
                ledgerEntry.setDeltaFen(-deductedFen);
                ledgerEntry.setBalanceBeforeFen(availableFen);
                ledgerEntry.setBalanceAfterFen(balanceAfterFen);
                ledgerEntry.setOrderId(order.getOrderId());
                ledgerEntry.setSchoolCode(order.getSchoolCode());
                ledgerEntry.setReferenceNo(req.paymentVoucherRef().trim());
                ledgerEntry.setDetail("订单 " + order.getOrderId() + "（" + order.getSchoolName()
                        + "）结算抵扣预付款 -" + V21PricingCalculator.fenToYuan(deductedFen)
                        + " 元（余额 " + V21PricingCalculator.fenToYuan(balanceAfterFen) + " 元）");
                ledgerEntry.setActor(actor.username());
                ledgerEntry.setCreatedAt(now);
                ledgerRepo.save(ledgerEntry);
            } else {
                balanceAfterFen = availableFen;
            }
        }

        order.setPrepaymentDeductedFen(deductedFen);
        order.setAdditionalPayableFen(additionalPayableFen);
        order.setPrepaymentBalanceAfterFen(balanceAfterFen);
        order.setPaymentStatus("paid");
        order.setStatus(V21PricingCalculator.ORDER_PAID);
        order.setPaymentVoucherRef(req.paymentVoucherRef().trim());
        order.setPaidAt(now);
        if (!StringSupport.trimToEmpty(req.invoiceTitle()).isEmpty()) order.setInvoiceTitle(req.invoiceTitle().trim());
        if (!StringSupport.trimToEmpty(req.invoiceNo()).isEmpty()) order.setInvoiceNo(req.invoiceNo().trim());
        if (!StringSupport.trimToEmpty(req.note()).isEmpty()) {
            String note = "[结算确认] " + req.note().trim();
            order.setNotes(order.getNotes() == null ? note : (order.getNotes() + "\n" + note));
        }
        order.setUpdatedAt(now);
        orderRepo.saveAndFlush(order);

        auditChainService.logAudit(order.getOrgId(), order.getSchoolName(), actor.username(), actor.role(),
                "confirm_billing_payment",
                "确认订单 " + orderId + " 结算到账（元企结算=" + V21PricingCalculator.fenToYuan(order.getYuanqeeSettlementFen())
                        + "元，预付款抵扣=" + V21PricingCalculator.fenToYuan(deductedFen)
                        + "元，另付=" + V21PricingCalculator.fenToYuan(additionalPayableFen)
                        + "元，抵扣后余额=" + V21PricingCalculator.fenToYuan(balanceAfterFen) + "元）");
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("order", serializeOrder(order, loadPartnerMapForOrder(order)));
        if (ledgerEntry != null) {
            resp.put("prepayment_ledger_entry", partnerService.serializeLedgerEntry(ledgerEntry));
        }
        return resp;
    }

    @Transactional
    public Map<String, Object> reviewOrder(String orderId, ReviewOrderRequest req, CryptoService.TokenClaims actor) {
        BillingOrder order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的结算订单");
        }
        if (V21PricingCalculator.ORDER_REFUNDED.equals(order.getStatus())
                || V21PricingCalculator.ORDER_VOIDED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "已作废或已退款订单不可执行复核");
        }
        String now = auditChainService.nowIso();
        String stage = req.reviewStage().trim().toLowerCase(Locale.ROOT);
        if ("business".equals(stage)) {
            order.setBusinessReviewedBy(actor.username());
            order.setBusinessReviewedAt(now);
        } else if ("finance".equals(stage)) {
            order.setFinanceReviewedBy(actor.username());
            order.setFinanceReviewedAt(now);
        } else {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不支持的复核环节：" + stage);
        }
        if (!StringSupport.trimToEmpty(req.note()).isEmpty()) {
            String prefix = "business".equals(stage) ? "[商务复核] " : "[财务复核] ";
            String entry = prefix + req.note().trim();
            order.setNotes(order.getNotes() == null ? entry : (order.getNotes() + "\n" + entry));
        }
        order.setUpdatedAt(now);
        orderRepo.save(order);

        auditChainService.logAudit(order.getOrgId(), order.getSchoolName(), actor.username(), actor.role(),
                "review_billing_order", "完成订单 " + orderId + " 的" + ("business".equals(stage) ? "商务复核" : "财务复核"));
        return Map.of("ok", true, "order", serializeOrder(order, loadPartnerMapForOrder(order)));
    }

    /**
     * Activates a paid V2.1 order:
     * 1. Links or creates the school's Organization with school_code & channel attribution
     * 2. Issues a signed 1-year EDU-S1 (subscription) 45-seat license & optionally queues PUSH_LICENSE
     * 3. Converts any linked deal registration (releasing active_protection_school_key)
     * 4. Computes quota assessment eligibility with same-school-once-per-year DB deduplication
     */
    @Transactional
    public Map<String, Object> activateOrder(String orderId, ActivateOrderRequest req, CryptoService.TokenClaims actor) {
        BillingOrder order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的结算订单");
        }
        if (!"paid".equalsIgnoreCase(order.getPaymentStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "必须先完成结算收款确认（confirmPayment）后方可正式开通学校授权");
        }
        if (V21PricingCalculator.ORDER_ACTIVATED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "该订单已正式开通授权（授权编号 " + order.getLicenseId() + "）");
        }
        if (V21PricingCalculator.ORDER_REFUNDED.equals(order.getStatus())
                || V21PricingCalculator.ORDER_VOIDED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "已作废或已退款订单不可开通授权");
        }

        String now = auditChainService.nowIso();
        LocalDate today = LocalDate.now();
        String targetOrgId = (req != null && !StringSupport.trimToEmpty(req.orgId()).isEmpty())
                ? req.orgId().trim()
                : order.getOrgId();

        Organization org = null;
        if (targetOrgId != null && !targetOrgId.isBlank()) {
            org = orgRepo.findByIdForUpdate(targetOrgId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "指定的合作单位不存在：" + targetOrgId));
            if (!TenantContext.matchesCurrentTenant(org.getTenantId())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权绑定其他租户的合作单位开通授权");
            }
        }
        if (org == null && req != null && !StringSupport.trimToEmpty(req.serverSerial()).isEmpty()) {
            String serial = req.serverSerial().trim().toUpperCase(Locale.ROOT);
            Optional<Organization> bySerial = orgRepo.findFirstByServerSerialHashInForUpdate(
                    cryptoService.blindIndexCandidates("server_serial", serial)
            );
            if (bySerial.isPresent()) {
                if (!TenantContext.matchesCurrentTenant(bySerial.get().getTenantId())) {
                    throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：该设备序列号归属其他租户，不可跨租户绑定");
                }
                org = bySerial.get();
            }
        }
        // For renewal orders where org_id / serial weren't explicitly provided, auto-match existing org by school_code within current tenant
        if (org == null && V21PricingCalculator.BUSINESS_RENEWAL.equals(order.getBusinessType())
                && order.getSchoolCode() != null && !order.getSchoolCode().isBlank()) {
            String orderSc = order.getSchoolCode().trim();
            org = orgRepo.findAllByOrderByCreatedAtDesc().stream()
                    .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId()))
                    .filter(o -> orderSc.equalsIgnoreCase(o.getSchoolCode()))
                    .findFirst()
                    .orElse(null);
        }
        boolean createdNewOrg = false;
        if (org == null) {
            String writeTenantId = TenantScopeGuard.normalizeTenantId(order.getTenantId());
            if (scopeGuard != null) {
                scopeGuard.assertQuotaForNewOrg(writeTenantId);
            }
            String serial = (req != null && !StringSupport.trimToEmpty(req.serverSerial()).isEmpty())
                    ? req.serverSerial().trim().toUpperCase(Locale.ROOT)
                    : ("YQSRV-" + UUID.randomUUID().toString().replace("-", "").substring(0, 4).toUpperCase(Locale.ROOT)
                    + "-" + String.format("%04d", new Random().nextInt(9000) + 1000));
            String orgCode = "ORG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase(Locale.ROOT);
            org = new Organization();
            org.setOrgId("org_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
            org.setTenantId(writeTenantId);
            org.setOrgCode(orgCode);
            org.setSchoolName(order.getSchoolName());
            org.setOrgType("primary_school");
            org.setRegion(joinRegion(order.getProvince(), order.getCity(), order.getDistrict()));
            org.setCountryCode("CN");
            org.setSchoolCode(order.getSchoolCode());
            org.setChannelPartnerId(order.getSigningPartnerId());
            org.setCityAgentId(order.getCityAgentId());
            org.setVenueName(req != null && !StringSupport.trimToEmpty(req.venueName()).isEmpty()
                    ? req.venueName().trim() : "信息科技教室 1");
            org.setServerSerial(serial);
            org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
            org.setDeviceAuthMode("hybrid");
            org.setContactName(req != null ? StringSupport.trimToEmpty(req.contactName()) : "");
            org.setContactPhone(req != null ? StringSupport.trimToEmpty(req.contactPhone()) : "");
            org.setNetworkStatus("offline");
            org.setClientVersion("3.0.0");
            org.setStatus("active");
            org.setNotes("由 V2.1 订单 " + order.getOrderId() + " 正式开通（学校编码 " + order.getSchoolCode() + "）");
            org.setCreatedAt(now);
            org.setUpdatedAt(now);
            orgRepo.saveAndFlush(org);
            createdNewOrg = true;
        } else {
            org.setSchoolCode(order.getSchoolCode());
            if (order.getSigningPartnerId() != null) org.setChannelPartnerId(order.getSigningPartnerId());
            if (order.getCityAgentId() != null) org.setCityAgentId(order.getCityAgentId());
            org.setUpdatedAt(now);
            orgRepo.saveAndFlush(org);
        }

        // Seamless renewal extension: when activating a renewal order without explicit custom dates,
        // start from max(today, existing active license expireAt/serviceEndDate) so early renewals never lose remaining days!
        LocalDate defaultStart = today;
        if (V21PricingCalculator.BUSINESS_RENEWAL.equals(order.getBusinessType())
                && !createdNewOrg
                && licenseRepo != null) {
            Optional<LicenseRecord> currentLic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(org.getOrgId());
            if (currentLic.isPresent() && !"revoked".equalsIgnoreCase(currentLic.get().getStatus())) {
                String existingEndStr = (currentLic.get().getExpireAt() != null && !currentLic.get().getExpireAt().isBlank())
                        ? currentLic.get().getExpireAt()
                        : currentLic.get().getServiceEndDate();
                if (existingEndStr != null && existingEndStr.length() >= 10) {
                    try {
                        LocalDate existingEnd = LocalDate.parse(existingEndStr.substring(0, 10));
                        if (existingEnd.isAfter(today)) {
                            defaultStart = existingEnd;
                        }
                    } catch (Exception ignored) {}
                }
            }
        }
        String explicitStart = req != null ? req.serviceStartDate() : null;
        String explicitEnd = req != null ? req.serviceEndDate() : null;
        LocalDate svcStart = (explicitStart != null && !explicitStart.isBlank())
                ? parseDateOrDefault(explicitStart, defaultStart)
                : (V21PricingCalculator.BUSINESS_RENEWAL.equals(order.getBusinessType()) && defaultStart.isAfter(today)
                        ? defaultStart
                        : parseDateOrDefault(order.getServiceStartDate(), defaultStart));
        LocalDate svcEnd = (explicitEnd != null && !explicitEnd.isBlank())
                ? parseDateOrDefault(explicitEnd, svcStart.plusYears(1))
                : (V21PricingCalculator.BUSINESS_RENEWAL.equals(order.getBusinessType()) && defaultStart.isAfter(today)
                        ? svcStart.plusYears(1)
                        : parseDateOrDefault(order.getServiceEndDate(), svcStart.plusYears(1)));
        if (!svcEnd.isAfter(svcStart)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "服务结束日期必须晚于开始日期");
        }

        List<String> packIds = parseStringList(order.getCoursePacksJson());
        if (packIds.isEmpty()) {
            packIds = List.of("base_v2");
        }
        String locale = (req != null && !StringSupport.trimToEmpty(req.locale()).isEmpty())
                ? req.locale().trim() : "zh-CN";
        String tierLabel = V21PricingCalculator.BUSINESS_RENEWAL.equals(order.getBusinessType())
                ? "小学版年度教学服务 · 续费 (V2.1 / EDU-S1)"
                : "小学版年度教学服务 (V2.1 / EDU-S1)";

        LicenseRecord lic = licenseVoucherService.issueLicense(
                org,
                "subscription",
                order.getStudentSeats(),
                order.getTeacherAccounts(),
                packIds,
                svcStart.toString(),
                svcEnd.toString(),
                svcEnd.toString(),
                null,
                "CN",
                locale,
                tierLabel,
                actor.username(),
                actor.role()
        );

        CloudControlCommand pushCmd = null;
        if (req != null && Boolean.TRUE.equals(req.autoPush())) {
            pushCmd = deviceHeartbeatService.dispatchControlCommand(
                    org, "PUSH_LICENSE", Map.of("order_id", order.getOrderId(), "license_id", lic.getLicenseId()), actor.username()
            );
        }

        // Convert linked registration if present
        if (order.getRegistrationId() != null && !order.getRegistrationId().isBlank()) {
            registrationRepo.findByIdForUpdate(order.getRegistrationId()).ifPresent(reg -> {
                if (V21PricingCalculator.ACTIVE_REGISTRATION_STATUSES.contains(reg.getStatus())) {
                    reg.setStatus(V21PricingCalculator.REG_CONVERTED);
                    reg.setActiveProtectionSchoolKey(null);
                    reg.setOrgId(order.getOrgId() != null ? order.getOrgId() : lic.getOrgId());
                    reg.setUpdatedAt(now);
                    registrationRepo.save(reg);
                }
            });
        }

        // Determine city agent quota assessment eligibility (same school counts at most ONCE per assessment year)
        boolean countsTowardQuota = false;
        String quotaDedupKey = null;
        String quotaExclusionReason = null;
        String assessmentYear = (order.getAssessmentYear() != null && !order.getAssessmentYear().isBlank())
                ? order.getAssessmentYear()
                : ("Y" + svcStart.getYear());

        if (order.getCityAgentId() != null && !order.getCityAgentId().isBlank()) {
            ChannelPartner cityAgent = partnerRepo.findById(order.getCityAgentId()).orElse(null);
            if (cityAgent == null || !"active".equalsIgnoreCase(cityAgent.getStatus())
                    || !V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(cityAgent.getPartnerType())) {
                quotaExclusionReason = "城市独家代理非生效状态，不计入独家考核";
            } else if (V21PricingCalculator.BUSINESS_RENEWAL.equals(order.getBusinessType())
                    && !cityAgent.isRenewalCountsTowardQuota()) {
                quotaExclusionReason = "按代理协议约定，续费单默认不计入新签考核任务";
            } else {
                String candidateKey = V21PricingCalculator.buildQuotaDedupKey(
                        cityAgent.getPartnerId(), assessmentYear, order.getSchoolCode()
                );
                if (orderRepo.findByQuotaDedupKey(candidateKey).isPresent()) {
                    quotaExclusionReason = "同一学校（" + order.getSchoolCode() + "）在考核年度 " + assessmentYear + " 内仅统计 1 次";
                } else {
                    countsTowardQuota = true;
                    quotaDedupKey = candidateKey;
                }
            }
        }

        order.setOrgId(org.getOrgId());
        order.setLicenseId(lic.getLicenseId());
        order.setActivatedAt(now);
        order.setServiceStartDate(svcStart.toString());
        order.setServiceEndDate(svcEnd.toString());
        order.setAssessmentYear(assessmentYear);
        order.setCountsTowardQuota(countsTowardQuota);
        order.setQuotaDedupKey(quotaDedupKey);
        order.setStatus(V21PricingCalculator.ORDER_ACTIVATED);
        order.setUpdatedAt(now);
        orderRepo.saveAndFlush(order);

        auditChainService.logAudit(org.getOrgId(), order.getSchoolName(), actor.username(), actor.role(),
                "activate_billing_order",
                "正式开通 V2.1 订单 " + orderId + "（签发 1 年期 EDU-S1 授权 " + lic.getLicenseId()
                        + "，服务期 " + svcStart + " 至 " + svcEnd
                        + "，计入城市考核=" + countsTowardQuota + "）");
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("order", serializeOrder(order, loadPartnerMapForOrder(order)));
        resp.put("license", licenseVoucherService.serializeLicense(lic));
        resp.put("org_id", org.getOrgId());
        resp.put("server_serial", org.getServerSerial());
        if (createdNewOrg) {
            resp.put("device_secret", org.getDeviceSecret());
        }
        if (pushCmd != null) {
            resp.put("command_id", pushCmd.getCommandId());
        }
        if (quotaExclusionReason != null) {
            resp.put("quota_exclusion_reason", quotaExclusionReason);
        }
        return resp;
    }

    @Transactional
    public Map<String, Object> recordAcceptance(String orderId, RecordAcceptanceRequest req, CryptoService.TokenClaims actor) {
        BillingOrder order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的结算订单");
        }
        if (!V21PricingCalculator.ORDER_ACTIVATED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅已开通授权的订单可登记首课交付验收");
        }
        String now = auditChainService.nowIso();
        order.setFirstLessonAcceptedAt(
                !StringSupport.trimToEmpty(req.acceptedAt()).isEmpty() ? req.acceptedAt().trim() : now
        );
        order.setAcceptanceNote(req.acceptanceNote().trim());
        order.setUpdatedAt(now);
        orderRepo.save(order);

        auditChainService.logAudit(order.getOrgId(), order.getSchoolName(), actor.username(), actor.role(),
                "accept_billing_order", "登记订单 " + orderId + " 首课交付验收：" + req.acceptanceNote().trim());
        return Map.of("ok", true, "order", serializeOrder(order, loadPartnerMapForOrder(order)));
    }

    /**
     * Voids or refunds an order:
     * - Atomically reverses any deducted prepayment back to the partner's balance with an `order_refund` ledger row
     * - Clears `counts_toward_quota` & `quota_dedup_key` so assessment statistics remain exact
     * - Optionally revokes the issued EDU-S1 license
     */
    @Transactional
    public Map<String, Object> voidOrRefundOrder(String orderId, VoidRefundOrderRequest req, CryptoService.TokenClaims actor) {
        BillingOrder order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权操作其他租户的结算订单");
        }
        if (V21PricingCalculator.ORDER_REFUNDED.equals(order.getStatus())
                || V21PricingCalculator.ORDER_VOIDED.equals(order.getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "该订单已处于作废或退款终态");
        }

        String now = auditChainService.nowIso();
        String reason = req.reason().trim();
        ChannelPrepaymentLedgerEntry refundEntry = null;

        if (order.getPrepaymentDeductedFen() > 0 && order.getPrepaymentPartnerId() != null) {
            ChannelPartner prepayPartner = partnerRepo.findByIdForUpdate(order.getPrepaymentPartnerId())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "预付款归属伙伴不存在"));
            long refundFen = order.getPrepaymentDeductedFen();
            long before = prepayPartner.getPrepaymentBalanceFen();
            long after = before + refundFen;
            prepayPartner.setPrepaymentBalanceFen(after);
            prepayPartner.setPrepaymentDeductedTotalFen(
                    Math.max(0L, prepayPartner.getPrepaymentDeductedTotalFen() - refundFen)
            );
            prepayPartner.setUpdatedAt(now);
            partnerRepo.saveAndFlush(prepayPartner);

            refundEntry = new ChannelPrepaymentLedgerEntry();
            refundEntry.setTenantId(TenantScopeGuard.normalizeTenantId(prepayPartner.getTenantId()));
            refundEntry.setPartnerId(prepayPartner.getPartnerId());
            refundEntry.setEntryType("order_refund");
            refundEntry.setDeltaFen(refundFen);
            refundEntry.setBalanceBeforeFen(before);
            refundEntry.setBalanceAfterFen(after);
            refundEntry.setOrderId(order.getOrderId());
            refundEntry.setSchoolCode(order.getSchoolCode());
            refundEntry.setDetail("订单 " + orderId + " 退款/作废回冲预付款 +" + V21PricingCalculator.fenToYuan(refundFen)
                    + " 元（原因：" + reason + "）");
            refundEntry.setActor(actor.username());
            refundEntry.setCreatedAt(now);
            ledgerRepo.save(refundEntry);
        }

        if (Boolean.TRUE.equals(req.revokeLicense()) && order.getLicenseId() != null && !order.getLicenseId().isBlank()) {
            licenseVoucherService.revokeLicense(
                    order.getLicenseId(),
                    new RevokeLicenseRequest("结算订单退款/作废：" + reason),
                    actor
            );
        }

        boolean wasPaid = "paid".equalsIgnoreCase(order.getPaymentStatus());
        order.setStatus(wasPaid ? V21PricingCalculator.ORDER_REFUNDED : V21PricingCalculator.ORDER_VOIDED);
        order.setPaymentStatus(wasPaid ? "refunded" : "unpaid");
        order.setCountsTowardQuota(false);
        order.setQuotaDedupKey(null);
        String note = "[" + (wasPaid ? "退款" : "作废") + "] " + reason;
        order.setNotes(order.getNotes() == null ? note : (order.getNotes() + "\n" + note));
        order.setUpdatedAt(now);
        orderRepo.saveAndFlush(order);

        auditChainService.logAudit(order.getOrgId(), order.getSchoolName(), actor.username(), actor.role(),
                "void_refund_billing_order",
                (wasPaid ? "退款" : "作废") + "订单 " + orderId
                        + (refundEntry != null ? "（已回冲预付款 +" + V21PricingCalculator.fenToYuan(refundEntry.getDeltaFen()) + "元）" : "")
                        + "；原因：" + reason);
        redisMiddleware.evictBusinessCaches();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("order", serializeOrder(order, loadPartnerMapForOrder(order)));
        if (refundEntry != null) {
            resp.put("prepayment_refund_entry", partnerService.serializeLedgerEntry(refundEntry));
        }
        return resp;
    }

    /**
     * Generates the exact structured settlement record matching V2.1 Appendix Page 6
     * ("单校报备与结算记录表（推荐模板）").
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getSettlementSheet(String orderId) {
        BillingOrder order = orderRepo.findById(orderId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "结算订单不存在"));
        if (!TenantContext.matchesCurrentTenant(order.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权查看其他租户的结算附表");
        }
        Map<String, ChannelPartner> partners = loadPartnerMapForOrder(order);
        SchoolRegistration reg = order.getRegistrationId() != null
                ? registrationRepo.findById(order.getRegistrationId()).orElse(null)
                : null;

        Map<String, Object> basicInfo = new LinkedHashMap<>();
        basicInfo.put("order_id", order.getOrderId());
        basicInfo.put("school_code", order.getSchoolCode());
        basicInfo.put("school_name", order.getSchoolName());
        basicInfo.put("province", order.getProvince());
        basicInfo.put("city", order.getCity());
        basicInfo.put("district", order.getDistrict());
        basicInfo.put("reporting_partner_id", order.getReportingPartnerId());
        basicInfo.put("reporting_partner_name", partnerName(partners, order.getReportingPartnerId()));
        basicInfo.put("signing_partner_id", order.getSigningPartnerId());
        basicInfo.put("signing_partner_name", partnerName(partners, order.getSigningPartnerId()));
        basicInfo.put("city_agent_id", order.getCityAgentId());
        basicInfo.put("city_agent_name", partnerName(partners, order.getCityAgentId()));
        basicInfo.put("upstream_supplier_type", order.getUpstreamSupplierType());
        basicInfo.put("upstream_supplier_name",
                V21PricingCalculator.SUPPLIER_CITY_AGENT.equals(order.getUpstreamSupplierType())
                        ? partnerName(partners, order.getUpstreamSupplierPartnerId())
                        : "元企科技");
        basicInfo.put("registration_id", order.getRegistrationId());
        basicInfo.put("reported_date", reg != null ? reg.getReportedDate() : null);
        basicInfo.put("protection_end_date", reg != null ? reg.getProtectionEndDate() : null);
        basicInfo.put("business_type", order.getBusinessType());
        basicInfo.put("deal_mode", order.getDealMode());
        basicInfo.put("contract_no", order.getContractNo());

        Map<String, Object> settlementInfo = new LinkedHashMap<>();
        settlementInfo.put("list_price_yuan", V21PricingCalculator.fenToYuan(order.getListPriceFen()));
        settlementInfo.put("school_payment_yuan", V21PricingCalculator.fenToYuan(order.getSchoolPaymentFen()));
        settlementInfo.put("partner_purchase_price_yuan", V21PricingCalculator.fenToYuan(order.getPartnerPurchasePriceFen()));
        settlementInfo.put("yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(order.getYuanqeeSettlementFen()));
        settlementInfo.put("prepayment_deducted_yuan", V21PricingCalculator.fenToYuan(order.getPrepaymentDeductedFen()));
        settlementInfo.put("additional_payable_yuan", V21PricingCalculator.fenToYuan(order.getAdditionalPayableFen()));
        settlementInfo.put("prepayment_balance_after_yuan", V21PricingCalculator.fenToYuan(order.getPrepaymentBalanceAfterFen()));
        settlementInfo.put("city_agent_margin_yuan", V21PricingCalculator.fenToYuan(order.getCityAgentMarginFen()));
        settlementInfo.put("partner_margin_yuan", V21PricingCalculator.fenToYuan(order.getPartnerMarginFen()));
        settlementInfo.put("payment_status", order.getPaymentStatus());
        settlementInfo.put("payment_voucher_ref", order.getPaymentVoucherRef());
        settlementInfo.put("paid_at", order.getPaidAt());
        settlementInfo.put("invoice_title", order.getInvoiceTitle());
        settlementInfo.put("invoice_no", order.getInvoiceNo());

        Map<String, Object> deliveryAndAssessment = new LinkedHashMap<>();
        deliveryAndAssessment.put("org_id", order.getOrgId());
        deliveryAndAssessment.put("license_id", order.getLicenseId());
        deliveryAndAssessment.put("student_seats", order.getStudentSeats());
        deliveryAndAssessment.put("teacher_accounts", order.getTeacherAccounts());
        deliveryAndAssessment.put("pack_ids", parseStringList(order.getCoursePacksJson()));
        deliveryAndAssessment.put("activated_at", order.getActivatedAt());
        deliveryAndAssessment.put("service_start_date", order.getServiceStartDate());
        deliveryAndAssessment.put("service_end_date", order.getServiceEndDate());
        deliveryAndAssessment.put("first_lesson_accepted_at", order.getFirstLessonAcceptedAt());
        deliveryAndAssessment.put("acceptance_note", order.getAcceptanceNote());
        deliveryAndAssessment.put("assessment_city", order.getAssessmentCity());
        deliveryAndAssessment.put("assessment_year", order.getAssessmentYear());
        deliveryAndAssessment.put("counts_toward_quota", order.isCountsTowardQuota());
        deliveryAndAssessment.put("renewal_owner_partner_id", order.getRenewalOwnerPartnerId());
        deliveryAndAssessment.put("renewal_owner_partner_name", partnerName(partners, order.getRenewalOwnerPartnerId()));
        deliveryAndAssessment.put("business_reviewed_by", order.getBusinessReviewedBy());
        deliveryAndAssessment.put("business_reviewed_at", order.getBusinessReviewedAt());
        deliveryAndAssessment.put("finance_reviewed_by", order.getFinanceReviewedBy());
        deliveryAndAssessment.put("finance_reviewed_at", order.getFinanceReviewedAt());

        Map<String, Object> sheet = new LinkedHashMap<>();
        sheet.put("ok", true);
        sheet.put("template", "YQ_ARENA_V2.1_APPENDIX_SETTLEMENT_SHEET");
        sheet.put("status", order.getStatus());
        sheet.put("basic_info", basicInfo);
        sheet.put("settlement_info", settlementInfo);
        sheet.put("delivery_and_assessment", deliveryAndAssessment);
        return sheet;
    }

    @Transactional(readOnly = true)
    public byte[] exportOrdersCsv(String status, String city, String assessmentYear) {
        String cityCore = city != null && !city.isBlank() ? V21PricingCalculator.normalizeCityCore(city) : "";
        Map<String, ChannelPartner> partners = loadAllPartnerMap();
        List<BillingOrder> rows = orderRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId()))
                .filter(o -> status == null || status.isBlank() || "all".equalsIgnoreCase(status)
                        || status.equalsIgnoreCase(o.getStatus()))
                .filter(o -> cityCore.isEmpty() || cityCore.equals(V21PricingCalculator.normalizeCityCore(o.getCity())))
                .filter(o -> assessmentYear == null || assessmentYear.isBlank()
                        || assessmentYear.trim().equalsIgnoreCase(o.getAssessmentYear()))
                .toList();

        StringBuilder sb = new StringBuilder("\uFEFF");
        sb.append("订单编号,学校唯一编码,学校名称,省份,城市,区县,业务类型,成交模式,订单状态,合同编号,")
                .append("报备伙伴,签约伙伴,所属城市独家代理,供货上游,")
                .append("标准价(元),学校成交价(元),普通伙伴采购价(元),元企结算价(元),预付款抵扣(元),本单另付(元),抵扣后预付款余额(元),市代理毛利(元),普通伙伴毛利(元),")
                .append("付款状态,到账时间,授权编号,开通时间,服务开始,服务结束,归属考核城市,归属考核年度,是否计入考核,续费归属伙伴,商务复核人,财务复核人\n");

        for (BillingOrder o : rows) {
            sb.append(StringSupport.csvCell(o.getOrderId())).append(',')
                    .append(StringSupport.csvCell(o.getSchoolCode())).append(',')
                    .append(StringSupport.csvCell(o.getSchoolName())).append(',')
                    .append(StringSupport.csvCell(o.getProvince())).append(',')
                    .append(StringSupport.csvCell(o.getCity())).append(',')
                    .append(StringSupport.csvCell(o.getDistrict())).append(',')
                    .append(StringSupport.csvCell(o.getBusinessType())).append(',')
                    .append(StringSupport.csvCell(o.getDealMode())).append(',')
                    .append(StringSupport.csvCell(o.getStatus())).append(',')
                    .append(StringSupport.csvCell(o.getContractNo())).append(',')
                    .append(StringSupport.csvCell(partnerName(partners, o.getReportingPartnerId()))).append(',')
                    .append(StringSupport.csvCell(partnerName(partners, o.getSigningPartnerId()))).append(',')
                    .append(StringSupport.csvCell(partnerName(partners, o.getCityAgentId()))).append(',')
                    .append(StringSupport.csvCell(
                            V21PricingCalculator.SUPPLIER_CITY_AGENT.equals(o.getUpstreamSupplierType())
                                    ? partnerName(partners, o.getUpstreamSupplierPartnerId()) : "元企科技")).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getListPriceFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getSchoolPaymentFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getPartnerPurchasePriceFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getYuanqeeSettlementFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getPrepaymentDeductedFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getAdditionalPayableFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getPrepaymentBalanceAfterFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getCityAgentMarginFen())).append(',')
                    .append(V21PricingCalculator.fenToYuan(o.getPartnerMarginFen())).append(',')
                    .append(StringSupport.csvCell(o.getPaymentStatus())).append(',')
                    .append(StringSupport.csvCell(o.getPaidAt())).append(',')
                    .append(StringSupport.csvCell(o.getLicenseId())).append(',')
                    .append(StringSupport.csvCell(o.getActivatedAt())).append(',')
                    .append(StringSupport.csvCell(o.getServiceStartDate())).append(',')
                    .append(StringSupport.csvCell(o.getServiceEndDate())).append(',')
                    .append(StringSupport.csvCell(o.getAssessmentCity())).append(',')
                    .append(StringSupport.csvCell(o.getAssessmentYear())).append(',')
                    .append(o.isCountsTowardQuota() ? "是" : "否").append(',')
                    .append(StringSupport.csvCell(partnerName(partners, o.getRenewalOwnerPartnerId()))).append(',')
                    .append(StringSupport.csvCell(o.getBusinessReviewedBy())).append(',')
                    .append(StringSupport.csvCell(o.getFinanceReviewedBy())).append('\n');
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getBillingSummary() {
        List<ChannelPartner> partners = partnerRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(p -> TenantContext.matchesCurrentTenant(p.getTenantId())).toList();
        List<SchoolRegistration> regs = registrationRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(r -> TenantContext.matchesCurrentTenant(r.getTenantId())).toList();
        List<BillingOrder> orders = orderRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId())).toList();
        LocalDate today = LocalDate.now();
        String in7Days = today.plusDays(7).toString();
        String in30Days = today.plusDays(30).toString();

        int activeCityAgents = 0;
        int ordinaryPartners = 0;
        long totalPrepaymentBalanceFen = 0L;
        List<Map<String, Object>> cityAgentAssessments = new ArrayList<>();

        for (ChannelPartner p : partners) {
            totalPrepaymentBalanceFen += p.getPrepaymentBalanceFen();
            if (V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(p.getPartnerType())
                    && "active".equalsIgnoreCase(p.getStatus())) {
                activeCityAgents++;
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("partner_id", p.getPartnerId());
                item.put("partner_name", p.getPartnerName());
                item.put("city", p.getCity());
                item.put("assessment", partnerService.buildAssessmentSnapshot(p, null));
                cityAgentAssessments.add(item);
            } else if (V21PricingCalculator.PARTNER_TYPE_ORDINARY.equals(p.getPartnerType())) {
                ordinaryPartners++;
            }
        }

        int protectedRegs = 0;
        int expiringRegs7d = 0;
        for (SchoolRegistration r : regs) {
            if (V21PricingCalculator.PROTECTED_REGISTRATION_STATUSES.contains(r.getStatus())) {
                protectedRegs++;
                if (r.getProtectionEndDate() != null
                        && r.getProtectionEndDate().compareTo(today.toString()) >= 0
                        && r.getProtectionEndDate().compareTo(in7Days) <= 0) {
                    expiringRegs7d++;
                }
            }
        }

        int paidOrders = 0;
        int activatedOrders = 0;
        long totalSchoolPaymentFen = 0L;
        long totalYuanqeeSettlementFen = 0L;
        long totalPrepaymentDeductedFen = 0L;
        long totalAdditionalPayableFen = 0L;
        long totalCityAgentMarginFen = 0L;
        long totalPartnerMarginFen = 0L;

        for (BillingOrder o : orders) {
            if (V21PricingCalculator.ORDER_REFUNDED.equals(o.getStatus())
                    || V21PricingCalculator.ORDER_VOIDED.equals(o.getStatus())) {
                continue;
            }
            if ("paid".equalsIgnoreCase(o.getPaymentStatus())) {
                paidOrders++;
                totalSchoolPaymentFen += o.getSchoolPaymentFen();
                totalYuanqeeSettlementFen += o.getYuanqeeSettlementFen();
                totalPrepaymentDeductedFen += o.getPrepaymentDeductedFen();
                totalAdditionalPayableFen += o.getAdditionalPayableFen();
                totalCityAgentMarginFen += o.getCityAgentMarginFen();
                totalPartnerMarginFen += o.getPartnerMarginFen();
            }
            if (V21PricingCalculator.ORDER_ACTIVATED.equals(o.getStatus())) {
                activatedOrders++;
            }
        }

        List<BillingOrder> upcomingRenewals = orderRepo.findByStatusAndServiceEndDateBetweenOrderByServiceEndDateAsc(
                V21PricingCalculator.ORDER_ACTIVATED, today.toString(), in30Days
        ).stream().filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId())).toList();
        Map<String, ChannelPartner> partnerMap = loadAllPartnerMap();

        Map<String, Object> kpis = new LinkedHashMap<>();
        kpis.put("policy_version", V21PricingCalculator.POLICY_VERSION);
        kpis.put("active_city_agents", activeCityAgents);
        kpis.put("ordinary_partners", ordinaryPartners);
        kpis.put("total_prepayment_pool_yuan", V21PricingCalculator.fenToYuan(totalPrepaymentBalanceFen));
        kpis.put("protected_registrations", protectedRegs);
        kpis.put("registrations_expiring_7d", expiringRegs7d);
        kpis.put("total_orders", orders.size());
        kpis.put("paid_orders", paidOrders);
        kpis.put("activated_orders", activatedOrders);
        kpis.put("upcoming_renewals_30d", upcomingRenewals.size());
        kpis.put("total_school_payment_yuan", V21PricingCalculator.fenToYuan(totalSchoolPaymentFen));
        kpis.put("total_yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(totalYuanqeeSettlementFen));
        kpis.put("total_prepayment_deducted_yuan", V21PricingCalculator.fenToYuan(totalPrepaymentDeductedFen));
        kpis.put("total_additional_payable_yuan", V21PricingCalculator.fenToYuan(totalAdditionalPayableFen));
        kpis.put("total_city_agent_margin_yuan", V21PricingCalculator.fenToYuan(totalCityAgentMarginFen));
        kpis.put("total_partner_margin_yuan", V21PricingCalculator.fenToYuan(totalPartnerMarginFen));

        return Map.of(
                "ok", true,
                "kpis", kpis,
                "city_agent_assessments", cityAgentAssessments,
                "upcoming_renewals", upcomingRenewals.stream().map(o -> serializeOrder(o, partnerMap)).toList()
        );
    }

    private ResolvedDealContext resolveDealContext(
            String city,
            String district,
            String signingPartnerId,
            String explicitCityAgentId,
            String requestedDealMode
    ) {
        ChannelPartner signingPartner = null;
        if (signingPartnerId != null && !signingPartnerId.isBlank()) {
            signingPartner = partnerRepo.findById(signingPartnerId.trim())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "签约合作伙伴不存在：" + signingPartnerId));
            if (!partnerService.canUsePartnerInCurrentTenant(signingPartner)) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权使用其他租户的合作伙伴签单");
            }
            if (!partnerService.isTransactable(signingPartner)) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "合作伙伴「" + signingPartner.getPartnerName() + "」当前状态（" + signingPartner.getStatus() + "）不可签单");
            }
        }

        ChannelPartner cityAgent = null;
        if (explicitCityAgentId != null && !explicitCityAgentId.isBlank()) {
            cityAgent = partnerRepo.findById(explicitCityAgentId.trim())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "指定的城市独家代理不存在：" + explicitCityAgentId));
            if (!partnerService.canUsePartnerInCurrentTenant(cityAgent)) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权拦截：无权关联其他租户的城市独家代理");
            }
        } else if (signingPartner != null
                && V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(signingPartner.getPartnerType())
                && "active".equalsIgnoreCase(signingPartner.getStatus())) {
            cityAgent = signingPartner;
        } else {
            cityAgent = partnerService.findActiveCityAgentForCity(city, district).orElse(null);
        }

        String dealMode;
        String upstreamSupplierType;
        String upstreamSupplierPartnerId = null;
        ChannelPartner prepaymentPartner = null;
        long ordinaryUnit = V21PricingCalculator.ORDINARY_PARTNER_UNIT_PRICE_FEN;
        long cityAgentUnit = V21PricingCalculator.CITY_AGENT_UNIT_PRICE_FEN;

        if (V21PricingCalculator.DEAL_MODE_YUANQEE_DIRECT.equalsIgnoreCase(requestedDealMode)) {
            dealMode = V21PricingCalculator.DEAL_MODE_YUANQEE_DIRECT;
            signingPartner = null;
            upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
        } else if (signingPartner == null) {
            if (cityAgent != null && "active".equalsIgnoreCase(cityAgent.getStatus())
                    && V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(cityAgent.getPartnerType())) {
                dealMode = V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DIRECT;
                signingPartner = cityAgent;
                upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
                prepaymentPartner = cityAgent;
                cityAgentUnit = cityAgent.getUnitPurchasePriceFen();
            } else {
                dealMode = V21PricingCalculator.DEAL_MODE_YUANQEE_DIRECT;
                upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
            }
        } else if (V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(signingPartner.getPartnerType())
                && "active".equalsIgnoreCase(signingPartner.getStatus())) {
            dealMode = V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DIRECT;
            cityAgent = signingPartner;
            upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
            prepaymentPartner = signingPartner;
            cityAgentUnit = signingPartner.getUnitPurchasePriceFen();
        } else {
            ordinaryUnit = signingPartner.getUnitPurchasePriceFen();
            if (cityAgent != null && "active".equalsIgnoreCase(cityAgent.getStatus())
                    && V21PricingCalculator.PARTNER_TYPE_CITY_EXCLUSIVE.equals(cityAgent.getPartnerType())
                    && !cityAgent.getPartnerId().equals(signingPartner.getPartnerId())) {
                dealMode = V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DISTRIBUTION;
                upstreamSupplierType = V21PricingCalculator.SUPPLIER_CITY_AGENT;
                upstreamSupplierPartnerId = cityAgent.getPartnerId();
                prepaymentPartner = cityAgent;
                cityAgentUnit = cityAgent.getUnitPurchasePriceFen();
            } else {
                dealMode = V21PricingCalculator.DEAL_MODE_NON_EXCLUSIVE_ORDINARY;
                cityAgent = null;
                upstreamSupplierType = V21PricingCalculator.SUPPLIER_YUANQEE;
                // A downgraded former city agent retains prepayment balance deductible on ordinary orders!
                if (signingPartner.getPrepaymentBalanceFen() > 0) {
                    prepaymentPartner = signingPartner;
                }
            }
        }

        if (requestedDealMode != null && !requestedDealMode.isBlank() && !requestedDealMode.trim().equalsIgnoreCase(dealMode)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "请求的成交模式（" + requestedDealMode + "）与当前城市独家归属/伙伴角色不匹配（应为 " + dealMode + "）");
        }

        return new ResolvedDealContext(
                dealMode, signingPartner, cityAgent,
                upstreamSupplierType, upstreamSupplierPartnerId, prepaymentPartner,
                ordinaryUnit, cityAgentUnit
        );
    }

    public Map<String, Object> serializeOrder(BillingOrder o, Map<String, ChannelPartner> partnerMap) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("order_id", o.getOrderId());
        m.put("contract_no", o.getContractNo());
        m.put("business_type", o.getBusinessType());
        m.put("deal_mode", o.getDealMode());
        m.put("status", o.getStatus());
        m.put("school_code", o.getSchoolCode());
        m.put("school_name", o.getSchoolName());
        m.put("province", o.getProvince());
        m.put("city", o.getCity());
        m.put("district", o.getDistrict());
        m.put("org_id", o.getOrgId());
        m.put("registration_id", o.getRegistrationId());
        m.put("reporting_partner_id", o.getReportingPartnerId());
        m.put("reporting_partner_name", partnerName(partnerMap, o.getReportingPartnerId()));
        m.put("signing_partner_id", o.getSigningPartnerId());
        m.put("signing_partner_name", partnerName(partnerMap, o.getSigningPartnerId()));
        m.put("city_agent_id", o.getCityAgentId());
        m.put("city_agent_name", partnerName(partnerMap, o.getCityAgentId()));
        m.put("upstream_supplier_type", o.getUpstreamSupplierType());
        m.put("upstream_supplier_partner_id", o.getUpstreamSupplierPartnerId());
        m.put("renewal_owner_partner_id", o.getRenewalOwnerPartnerId());
        m.put("prepayment_partner_id", o.getPrepaymentPartnerId());

        m.put("list_price_fen", o.getListPriceFen());
        m.put("list_price_yuan", V21PricingCalculator.fenToYuan(o.getListPriceFen()));
        m.put("school_payment_fen", o.getSchoolPaymentFen());
        m.put("school_payment_yuan", V21PricingCalculator.fenToYuan(o.getSchoolPaymentFen()));
        m.put("partner_purchase_price_fen", o.getPartnerPurchasePriceFen());
        m.put("partner_purchase_price_yuan", V21PricingCalculator.fenToYuan(o.getPartnerPurchasePriceFen()));
        m.put("yuanqee_settlement_fen", o.getYuanqeeSettlementFen());
        m.put("yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(o.getYuanqeeSettlementFen()));
        m.put("prepayment_deducted_fen", o.getPrepaymentDeductedFen());
        m.put("prepayment_deducted_yuan", V21PricingCalculator.fenToYuan(o.getPrepaymentDeductedFen()));
        m.put("additional_payable_fen", o.getAdditionalPayableFen());
        m.put("additional_payable_yuan", V21PricingCalculator.fenToYuan(o.getAdditionalPayableFen()));
        m.put("prepayment_balance_after_fen", o.getPrepaymentBalanceAfterFen());
        m.put("prepayment_balance_after_yuan", V21PricingCalculator.fenToYuan(o.getPrepaymentBalanceAfterFen()));
        m.put("city_agent_margin_fen", o.getCityAgentMarginFen());
        m.put("city_agent_margin_yuan", V21PricingCalculator.fenToYuan(o.getCityAgentMarginFen()));
        m.put("partner_margin_fen", o.getPartnerMarginFen());
        m.put("partner_margin_yuan", V21PricingCalculator.fenToYuan(o.getPartnerMarginFen()));

        m.put("payment_status", o.getPaymentStatus());
        m.put("payment_voucher_ref", o.getPaymentVoucherRef());
        m.put("paid_at", o.getPaidAt());
        m.put("invoice_title", o.getInvoiceTitle());
        m.put("invoice_no", o.getInvoiceNo());
        m.put("student_seats", o.getStudentSeats());
        m.put("teacher_accounts", o.getTeacherAccounts());
        m.put("pack_ids", parseStringList(o.getCoursePacksJson()));
        m.put("license_id", o.getLicenseId());
        m.put("activated_at", o.getActivatedAt());
        m.put("service_start_date", o.getServiceStartDate());
        m.put("service_end_date", o.getServiceEndDate());
        m.put("first_lesson_accepted_at", o.getFirstLessonAcceptedAt());
        m.put("acceptance_note", o.getAcceptanceNote());
        m.put("assessment_city", o.getAssessmentCity());
        m.put("assessment_year", o.getAssessmentYear());
        m.put("counts_toward_quota", o.isCountsTowardQuota());
        m.put("business_reviewed_by", o.getBusinessReviewedBy());
        m.put("business_reviewed_at", o.getBusinessReviewedAt());
        m.put("finance_reviewed_by", o.getFinanceReviewedBy());
        m.put("finance_reviewed_at", o.getFinanceReviewedAt());
        m.put("notes", o.getNotes());
        m.put("created_by", o.getCreatedBy());
        m.put("created_at", o.getCreatedAt());
        m.put("updated_at", o.getUpdatedAt());
        return m;
    }

    private void putBreakdownFields(Map<String, Object> out, SettlementBreakdown calc) {
        out.put("list_price_fen", calc.listPriceFen());
        out.put("list_price_yuan", V21PricingCalculator.fenToYuan(calc.listPriceFen()));
        out.put("school_payment_fen", calc.schoolPaymentFen());
        out.put("school_payment_yuan", V21PricingCalculator.fenToYuan(calc.schoolPaymentFen()));
        out.put("partner_purchase_price_fen", calc.partnerPurchasePriceFen());
        out.put("partner_purchase_price_yuan", V21PricingCalculator.fenToYuan(calc.partnerPurchasePriceFen()));
        out.put("yuanqee_settlement_fen", calc.yuanqeeSettlementFen());
        out.put("yuanqee_settlement_yuan", V21PricingCalculator.fenToYuan(calc.yuanqeeSettlementFen()));
        out.put("prepayment_deducted_fen", calc.prepaymentDeductedFen());
        out.put("prepayment_deducted_yuan", V21PricingCalculator.fenToYuan(calc.prepaymentDeductedFen()));
        out.put("additional_payable_fen", calc.additionalPayableFen());
        out.put("additional_payable_yuan", V21PricingCalculator.fenToYuan(calc.additionalPayableFen()));
        out.put("prepayment_balance_after_fen", calc.prepaymentBalanceAfterFen());
        out.put("prepayment_balance_after_yuan", V21PricingCalculator.fenToYuan(calc.prepaymentBalanceAfterFen()));
        out.put("city_agent_margin_fen", calc.cityAgentMarginFen());
        out.put("city_agent_margin_yuan", V21PricingCalculator.fenToYuan(calc.cityAgentMarginFen()));
        out.put("partner_margin_fen", calc.partnerMarginFen());
        out.put("partner_margin_yuan", V21PricingCalculator.fenToYuan(calc.partnerMarginFen()));
    }

    private Map<String, ChannelPartner> loadAllPartnerMap() {
        Map<String, ChannelPartner> map = new HashMap<>();
        for (ChannelPartner p : partnerRepo.findAll()) {
            map.put(p.getPartnerId(), p);
        }
        return map;
    }

    private Map<String, ChannelPartner> loadPartnerMapForOrder(BillingOrder o) {
        Map<String, ChannelPartner> map = new HashMap<>();
        Set<String> ids = new HashSet<>();
        if (o.getReportingPartnerId() != null) ids.add(o.getReportingPartnerId());
        if (o.getSigningPartnerId() != null) ids.add(o.getSigningPartnerId());
        if (o.getCityAgentId() != null) ids.add(o.getCityAgentId());
        if (o.getUpstreamSupplierPartnerId() != null) ids.add(o.getUpstreamSupplierPartnerId());
        if (o.getRenewalOwnerPartnerId() != null) ids.add(o.getRenewalOwnerPartnerId());
        if (!ids.isEmpty()) {
            for (ChannelPartner p : partnerRepo.findAllById(ids)) {
                map.put(p.getPartnerId(), p);
            }
        }
        return map;
    }

    private static String partnerName(Map<String, ChannelPartner> partners, String partnerId) {
        if (partnerId == null) return null;
        ChannelPartner p = partners.get(partnerId);
        return p != null ? p.getPartnerName() : null;
    }

    private List<String> parseStringList(String json) {
        try {
            if (json == null || json.isBlank()) return List.of();
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    private static LocalDate parseDateOrDefault(String raw, LocalDate fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            return LocalDate.parse(raw.trim());
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "日期格式须为 YYYY-MM-DD：" + raw);
        }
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
