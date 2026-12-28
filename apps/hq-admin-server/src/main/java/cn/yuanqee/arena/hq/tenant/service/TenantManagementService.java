package cn.yuanqee.arena.hq.tenant.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.billing.entity.ChannelPrepaymentLedgerEntry;
import cn.yuanqee.arena.hq.billing.payment.entity.PaymentTransaction;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentTransactionRepository;
import cn.yuanqee.arena.hq.billing.repository.BillingOrderRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.billing.repository.ChannelPrepaymentLedgerRepository;
import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.entity.LicenseApplication;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.repository.LicenseApplicationRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.PostgresRlsBootstrap;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.tenant.dto.TenantDtos.*;
import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import cn.yuanqee.arena.hq.util.StringSupport;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;

/**
 * Multi-Tenant Workspace Management Service:
 *  - Default platform tenant bootstrap (tenant_platform)
 *  - Tenant lifecycle (create/edit/suspend/reactivate) with optional V2.1 ChannelPartner linkage
 *  - Per-tenant quota telemetry (orgs, student seats, admin accounts, cash collected)
 *  - Self-service tenant branding updates & per-tenant RBAC administrator pool management
 */
@Service
public class TenantManagementService {

    private final TenantRepository tenantRepo;
    private final HqAdminUserRepository adminRepo;
    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final LicenseApplicationRepository appRepo;
    private final ChannelPartnerRepository partnerRepo;
    private final ChannelPrepaymentLedgerRepository prepayLedgerRepo;
    private final BillingOrderRepository orderRepo;
    private final PaymentTransactionRepository txRepo;
    private final JdbcTemplate jdbcTemplate;
    private final CryptoService cryptoService;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;
    private final TenantScopeGuard scopeGuard;
    private final PostgresRlsBootstrap rlsBootstrap;
    private final boolean seedDemo;

    public TenantManagementService(
            TenantRepository tenantRepo,
            HqAdminUserRepository adminRepo,
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            LicenseApplicationRepository appRepo,
            ChannelPartnerRepository partnerRepo,
            ChannelPrepaymentLedgerRepository prepayLedgerRepo,
            BillingOrderRepository orderRepo,
            PaymentTransactionRepository txRepo,
            JdbcTemplate jdbcTemplate,
            CryptoService cryptoService,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            TenantScopeGuard scopeGuard,
            PostgresRlsBootstrap rlsBootstrap,
            @Value("${yq.hq.seed-demo:false}") boolean seedDemo
    ) {
        this.tenantRepo = tenantRepo;
        this.adminRepo = adminRepo;
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.appRepo = appRepo;
        this.partnerRepo = partnerRepo;
        this.prepayLedgerRepo = prepayLedgerRepo;
        this.orderRepo = orderRepo;
        this.txRepo = txRepo;
        this.jdbcTemplate = jdbcTemplate;
        this.cryptoService = cryptoService;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
        this.scopeGuard = scopeGuard;
        this.rlsBootstrap = rlsBootstrap;
        this.seedDemo = seedDemo;
    }

    @Transactional
    public Tenant ensureDefaultPlatformTenant() {
        return TenantContext.runAsSystem(() -> tenantRepo.findById(TenantContext.DEFAULT_TENANT_ID).orElseGet(() -> {
            String now = auditChainService.nowIso();
            Tenant t = new Tenant();
            t.setTenantId(TenantContext.DEFAULT_TENANT_ID);
            t.setTenantCode("YUANQEE-HQ");
            t.setTenantName("元企科技总部（平台主租户）");
            t.setTenantType(Tenant.TYPE_PLATFORM);
            t.setStatus("active");
            t.setBrandName("YQ Arena 总部总管理端");
            t.setBrandSubtitle("具身智能教育实训平台 · 多租户运营中台");
            t.setBrandPrimaryColor("#0E3386");
            t.setProvince("广东省");
            t.setCity("珠海市");
            t.setContactName("元企科技运营中心");
            t.setMaxOrgs(10000);
            t.setMaxStudentSeats(1000000);
            t.setMaxAdminUsers(200);
            t.setAllowCustomPaymentChannels(true);
            t.setFallbackToPlatformPayment(false);
            t.setNotes("系统默认主租户，承载平台直营学校及历史迁入业务数据");
            t.setCreatedBy("system");
            t.setCreatedAt(now);
            t.setUpdatedAt(now);
            return tenantRepo.saveAndFlush(t);
        }));
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getCurrentWorkspace(CryptoService.TokenClaims actor) {
        boolean platformScope = TenantContext.isPlatformScope();
        String activeId = TenantContext.currentTenantId();
        String homeId = TenantContext.currentHomeTenantId();
        boolean globalView = TenantContext.isGlobalView();

        Tenant homeTenant = tenantRepo.findById(homeId).orElseGet(this::fallbackPlatformTenantView);
        Tenant activeTenant = globalView
                ? homeTenant
                : tenantRepo.findById(activeId).orElse(homeTenant);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("platform_scope", platformScope);
        resp.put("global_view", globalView);
        resp.put("active_tenant_id", globalView ? "all" : activeTenant.getTenantId());
        resp.put("home_tenant_id", homeTenant.getTenantId());
        resp.put("active_tenant", serializeTenantWithUsage(activeTenant));
        resp.put("linked_partner_summary", buildLinkedPartnerSummary(activeTenant));
        resp.put("isolation", rlsBootstrap.describeStatus());

        if (platformScope) {
            List<Map<String, Object>> switchable = tenantRepo.findAllByOrderByCreatedAtAsc().stream()
                    .map(this::serializeTenantBrief)
                    .toList();
            resp.put("available_tenants", switchable);
        } else {
            resp.put("available_tenants", List.of(serializeTenantBrief(homeTenant)));
        }
        return resp;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listTenants() {
        scopeGuard.assertPlatformAdmin();
        return TenantContext.runAsSystem(() -> {
            List<Tenant> tenants = tenantRepo.findAllByOrderByCreatedAtAsc();
            List<Organization> allOrgs = orgRepo.findAll();
            List<LicenseRecord> activeLics = licenseRepo.findByCurrentTrueOrderByIssuedAtDesc();
            List<HqAdminUser> allAdmins = adminRepo.findAll();
            List<PaymentTransaction> allTxs = txRepo.findAll();
            Map<String, ChannelPartner> partnerMap = new HashMap<>();
            for (ChannelPartner p : partnerRepo.findAll()) {
                partnerMap.put(p.getPartnerId(), p);
            }
            Set<String> liveOnlineOrgIds = redisMiddleware.getLiveOnlineOrgIds();

            Map<String, Integer> orgCountByTenant = new HashMap<>();
            Map<String, Integer> onlineOrgByTenant = new HashMap<>();
            for (Organization o : allOrgs) {
                String tid = TenantScopeGuard.normalizeTenantId(o.getTenantId());
                orgCountByTenant.merge(tid, 1, Integer::sum);
                if ("online".equalsIgnoreCase(o.getNetworkStatus()) || liveOnlineOrgIds.contains(o.getOrgId())) {
                    onlineOrgByTenant.merge(tid, 1, Integer::sum);
                }
            }
            Map<String, Integer> seatByTenant = new HashMap<>();
            for (LicenseRecord l : activeLics) {
                if ("active".equalsIgnoreCase(l.getStatus())) {
                    seatByTenant.merge(TenantScopeGuard.normalizeTenantId(l.getTenantId()), l.getStudentSeats(), Integer::sum);
                }
            }
            Map<String, Integer> adminByTenant = new HashMap<>();
            for (HqAdminUser u : allAdmins) {
                adminByTenant.merge(TenantScopeGuard.normalizeTenantId(u.getTenantId()), 1, Integer::sum);
            }
            Map<String, Long> cashByTenant = new HashMap<>();
            for (PaymentTransaction tx : allTxs) {
                if ("succeeded".equals(tx.getStatus()) || "refunded".equals(tx.getStatus())) {
                    cashByTenant.merge(TenantScopeGuard.normalizeTenantId(tx.getTenantId()), tx.getAmountFen(), Long::sum);
                }
            }

            List<Map<String, Object>> items = new ArrayList<>();
            int activeCount = 0;
            for (Tenant t : tenants) {
                if ("active".equalsIgnoreCase(t.getStatus())) activeCount++;
                Map<String, Object> m = serializeTenantBase(t);
                String tid = t.getTenantId();
                if (t.getLinkedPartnerId() != null && partnerMap.containsKey(t.getLinkedPartnerId())) {
                    m.put("linked_partner_name", partnerMap.get(t.getLinkedPartnerId()).getPartnerName());
                }
                Map<String, Object> usage = new LinkedHashMap<>();
                usage.put("orgs", orgCountByTenant.getOrDefault(tid, 0));
                usage.put("online_orgs", onlineOrgByTenant.getOrDefault(tid, 0));
                usage.put("student_seats", seatByTenant.getOrDefault(tid, 0));
                usage.put("admin_users", adminByTenant.getOrDefault(tid, 0));
                usage.put("cash_in_yuan", V21PricingCalculator.fenToYuan(cashByTenant.getOrDefault(tid, 0L)));
                m.put("usage", usage);
                items.add(m);
            }

            Map<String, Object> kpis = new LinkedHashMap<>();
            kpis.put("total_tenants", tenants.size());
            kpis.put("active_tenants", activeCount);
            kpis.put("suspended_tenants", tenants.size() - activeCount);
            kpis.put("total_orgs", allOrgs.size());
            kpis.put("total_admins", allAdmins.size());

            return Map.of(
                    "ok", true,
                    "kpis", kpis,
                    "isolation", rlsBootstrap.describeStatus(),
                    "tenants", items
            );
        });
    }

    @Transactional
    public Map<String, Object> createTenant(CreateTenantRequest req, CryptoService.TokenClaims actor) {
        scopeGuard.assertPlatformAdmin();
        return TenantContext.runAsSystem(() -> {
            String code = req.tenantCode().trim().toUpperCase(Locale.ROOT);
            if (tenantRepo.findByTenantCodeIgnoreCase(code).isPresent()) {
                throw new BusinessException(ErrorCode.CONFLICT, "租户编码已存在：" + code);
            }
            String linkedPartnerId = blankToNull(req.linkedPartnerId());
            if (linkedPartnerId != null && partnerRepo.findById(linkedPartnerId).isEmpty()) {
                throw new BusinessException(ErrorCode.NOT_FOUND, "关联渠道伙伴不存在：" + linkedPartnerId);
            }

            boolean createInitialAdmin = req.initialAdminUsername() != null && !req.initialAdminUsername().isBlank();
            if (createInitialAdmin) {
                if (req.initialAdminPassword() == null || req.initialAdminPassword().isBlank()) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "同时创建租户初始管理员时必须填写初始密码");
                }
                enforcePasswordMinLength(req.initialAdminPassword());
                String uName = req.initialAdminUsername().trim();
                if (adminRepo.findFirstByUsernameHashIn(cryptoService.blindIndexCandidates("admin_user", uName)).isPresent()) {
                    throw new BusinessException(ErrorCode.CONFLICT, "管理员登录账号已存在：" + uName);
                }
            }

            String now = auditChainService.nowIso();
            Tenant t = new Tenant();
            t.setTenantId("ten_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
            t.setTenantCode(code);
            t.setTenantName(req.tenantName().trim());
            t.setTenantType((req.tenantType() != null && !req.tenantType().isBlank())
                    ? req.tenantType().trim() : Tenant.TYPE_CITY_AGENT);
            t.setStatus("active");
            t.setLinkedPartnerId(linkedPartnerId);
            t.setBrandName((req.brandName() != null && !req.brandName().isBlank())
                    ? req.brandName().trim() : (req.tenantName().trim() + " 管理后台"));
            t.setBrandSubtitle(blankToNull(req.brandSubtitle()));
            t.setBrandLogoUrl(blankToNull(req.brandLogoUrl()));
            t.setBrandPrimaryColor((req.brandPrimaryColor() != null && !req.brandPrimaryColor().isBlank())
                    ? req.brandPrimaryColor().trim() : "#0E3386");
            t.setProvince(blankToNull(req.province()));
            t.setCity(blankToNull(req.city()));
            t.setContactName(blankToNull(req.contactName()));
            t.setContactPhone(blankToNull(req.contactPhone()));
            t.setContactEmail(blankToNull(req.contactEmail()));
            t.setMaxOrgs(req.maxOrgs() != null ? req.maxOrgs() : 50);
            t.setMaxStudentSeats(req.maxStudentSeats() != null ? req.maxStudentSeats() : 2500);
            t.setMaxAdminUsers(req.maxAdminUsers() != null ? req.maxAdminUsers() : 10);
            t.setAllowCustomPaymentChannels(req.allowCustomPaymentChannels() == null || req.allowCustomPaymentChannels());
            t.setFallbackToPlatformPayment(req.fallbackToPlatformPayment() == null || req.fallbackToPlatformPayment());
            t.setNotes(blankToNull(req.notes()));
            t.setCreatedBy(actor.username());
            t.setCreatedAt(now);
            t.setUpdatedAt(now);
            tenantRepo.saveAndFlush(t);

            Map<String, Object> createdAdmin = null;
            if (createInitialAdmin) {
                HqAdminUser u = new HqAdminUser();
                u.setUid("tadm_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
                u.setTenantId(t.getTenantId());
                u.setPlatformScope(false);
                u.setUsername(req.initialAdminUsername().trim());
                u.setDisplayName(
                        (req.initialAdminDisplayName() != null && !req.initialAdminDisplayName().isBlank())
                                ? req.initialAdminDisplayName().trim()
                                : (t.getTenantName() + " 管理员")
                );
                u.setRole(HqRole.SUPER_ADMIN.code());
                u.setPasswordHash(cryptoService.hashPassword(req.initialAdminPassword()));
                u.setActive(true);
                u.setMustChangePassword(false);
                u.setCreatedAt(now);
                u.setUpdatedAt(now);
                adminRepo.saveAndFlush(u);
                createdAdmin = Map.of("uid", u.getUid(), "username", u.getUsername(), "role", u.getRole());
            }

            auditChainService.logAudit(null, t.getTenantName(), actor.username(), actor.role(),
                    "create_tenant",
                    "创建业务租户 " + t.getTenantCode() + "（" + t.getTenantName() + "，类型=" + t.getTenantType()
                            + "，配额=" + t.getMaxOrgs() + "校/" + t.getMaxStudentSeats() + "席）");
            redisMiddleware.evictBusinessCaches();

            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("tenant", serializeTenantWithUsage(t));
            if (createdAdmin != null) {
                resp.put("initial_admin", createdAdmin);
            }
            return resp;
        });
    }

    @Transactional
    public Map<String, Object> updateTenant(String tenantId, UpdateTenantRequest req, CryptoService.TokenClaims actor) {
        boolean isPlatform = TenantContext.isPlatformScope();
        if (!isPlatform && !TenantScopeGuard.sameTenant(tenantId, TenantContext.currentHomeTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "无权修改其他租户的配置信息");
        }
        return TenantContext.runAsSystem(() -> {
            Tenant t = scopeGuard.requireTenant(tenantId);
            if (req.tenantName() != null && !req.tenantName().isBlank()) {
                t.setTenantName(req.tenantName().trim());
            }
            if (req.brandName() != null && !req.brandName().isBlank()) {
                t.setBrandName(req.brandName().trim());
            }
            if (req.brandSubtitle() != null) t.setBrandSubtitle(blankToNull(req.brandSubtitle()));
            if (req.brandLogoUrl() != null) t.setBrandLogoUrl(blankToNull(req.brandLogoUrl()));
            if (req.brandPrimaryColor() != null && !req.brandPrimaryColor().isBlank()) {
                t.setBrandPrimaryColor(req.brandPrimaryColor().trim());
            }
            if (req.province() != null) t.setProvince(blankToNull(req.province()));
            if (req.city() != null) t.setCity(blankToNull(req.city()));
            if (req.contactName() != null) t.setContactName(blankToNull(req.contactName()));
            if (req.contactPhone() != null) t.setContactPhone(blankToNull(req.contactPhone()));
            if (req.contactEmail() != null) t.setContactEmail(blankToNull(req.contactEmail()));
            if (req.notes() != null) t.setNotes(blankToNull(req.notes()));

            // Quota, type, partner linkage & payment policy controls are restricted to Platform Super Admin
            if (isPlatform) {
                if (req.tenantType() != null && !req.tenantType().isBlank()
                        && !TenantContext.DEFAULT_TENANT_ID.equals(t.getTenantId())) {
                    t.setTenantType(req.tenantType().trim());
                }
                if (req.linkedPartnerId() != null) {
                    String pid = blankToNull(req.linkedPartnerId());
                    if (pid != null && partnerRepo.findById(pid).isEmpty()) {
                        throw new BusinessException(ErrorCode.NOT_FOUND, "关联渠道伙伴不存在：" + pid);
                    }
                    t.setLinkedPartnerId(pid);
                }
                if (req.maxOrgs() != null) t.setMaxOrgs(req.maxOrgs());
                if (req.maxStudentSeats() != null) t.setMaxStudentSeats(req.maxStudentSeats());
                if (req.maxAdminUsers() != null) t.setMaxAdminUsers(req.maxAdminUsers());
                if (req.allowCustomPaymentChannels() != null) {
                    t.setAllowCustomPaymentChannels(req.allowCustomPaymentChannels());
                }
                if (req.fallbackToPlatformPayment() != null) {
                    t.setFallbackToPlatformPayment(req.fallbackToPlatformPayment());
                }
            }

            t.setUpdatedAt(auditChainService.nowIso());
            tenantRepo.saveAndFlush(t);
            auditChainService.logAudit(null, t.getTenantName(), actor.username(), actor.role(),
                    "update_tenant", "更新租户「" + t.getTenantName() + "」品牌/配额与收款策略");
            redisMiddleware.evictBusinessCaches();
            return Map.of("ok", true, "tenant", serializeTenantWithUsage(t));
        });
    }

    @Transactional
    public Map<String, Object> updateTenantStatus(String tenantId, TenantStatusRequest req, CryptoService.TokenClaims actor) {
        scopeGuard.assertPlatformAdmin();
        if (TenantContext.DEFAULT_TENANT_ID.equals(tenantId)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "默认平台主租户不可暂停或归档");
        }
        return TenantContext.runAsSystem(() -> {
            Tenant t = scopeGuard.requireTenant(tenantId);
            String nextStatus = req.status().trim().toLowerCase(Locale.ROOT);
            t.setStatus(nextStatus);
            t.setUpdatedAt(auditChainService.nowIso());
            tenantRepo.saveAndFlush(t);

            // If suspended/archived, immediately revoke all active admin sessions inside that tenant
            if (!"active".equals(nextStatus)) {
                for (HqAdminUser u : adminRepo.findByTenantIdOrderByCreatedAtAsc(tenantId)) {
                    redisMiddleware.revokeAllUserSessions(u.getUid());
                }
            }

            auditChainService.logAudit(null, t.getTenantName(), actor.username(), actor.role(),
                    "update_tenant_status",
                    "变更租户「" + t.getTenantName() + "」状态为 " + nextStatus
                            + (req.reason() != null && !req.reason().isBlank() ? ("（原因：" + req.reason().trim() + "）") : ""));
            redisMiddleware.evictBusinessCaches();
            return Map.of("ok", true, "tenant", serializeTenantWithUsage(t));
        });
    }

    // ===== Per-Tenant RBAC Administrator Pool =====

    @Transactional(readOnly = true)
    public Map<String, Object> listTenantAdmins(String tenantId) {
        assertCanManageTenant(tenantId);
        return TenantContext.runAsSystem(() -> {
            scopeGuard.requireTenant(tenantId);
            List<Map<String, Object>> users = adminRepo.findByTenantIdOrderByCreatedAtAsc(tenantId).stream()
                    .map(u -> {
                        HqRole r = HqRole.fromCode(u.getRole());
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("uid", u.getUid());
                        m.put("tenant_id", u.getTenantId());
                        m.put("platform_scope", u.isPlatformScope());
                        m.put("username", u.getUsername());
                        m.put("display_name", u.getDisplayName());
                        m.put("role", r.code());
                        m.put("role_label", r.label());
                        m.put("active", u.isActive());
                        m.put("mfa_enabled", u.isMfaEnabled());
                        m.put("created_at", u.getCreatedAt());
                        m.put("updated_at", u.getUpdatedAt());
                        return m;
                    }).toList();
            return Map.of("ok", true, "tenant_id", tenantId, "users", users);
        });
    }

    @Transactional
    public Map<String, Object> createTenantAdmin(
            String tenantId,
            CreateTenantAdminRequest req,
            CryptoService.TokenClaims actor
    ) {
        assertCanManageTenant(tenantId);
        if (!HqRole.isValidCode(req.role())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "无效角色，仅支持 super_admin / license_manager / ops_operator / auditor");
        }
        enforcePasswordMinLength(req.password());

        return TenantContext.runAsSystem(() -> {
            Tenant t = scopeGuard.requireTenant(tenantId);
            scopeGuard.assertQuotaForNewAdmin(tenantId);
            String username = req.username().trim();
            if (adminRepo.findFirstByUsernameHashIn(cryptoService.blindIndexCandidates("admin_user", username)).isPresent()) {
                throw new BusinessException(ErrorCode.CONFLICT, "登录账号已被占用：" + username);
            }
            HqRole role = HqRole.fromCode(req.role());
            String now = auditChainService.nowIso();
            HqAdminUser u = new HqAdminUser();
            u.setUid("tadm_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
            u.setTenantId(t.getTenantId());
            // Only platform super admins creating a super_admin inside tenant_platform can grant platformScope
            u.setPlatformScope(TenantContext.DEFAULT_TENANT_ID.equals(t.getTenantId())
                    && HqRole.SUPER_ADMIN == role && TenantContext.isPlatformScope());
            u.setUsername(username);
            u.setDisplayName(req.displayName().trim());
            u.setRole(role.code());
            u.setPasswordHash(cryptoService.hashPassword(req.password()));
            u.setActive(true);
            u.setMustChangePassword(false);
            u.setCreatedAt(now);
            u.setUpdatedAt(now);
            adminRepo.saveAndFlush(u);

            auditChainService.logAudit(null, t.getTenantName(), actor.username(), actor.role(),
                    "create_tenant_admin",
                    "在租户「" + t.getTenantName() + "」创建管理员账号 " + username + "（角色：" + role.label() + "）");
            return Map.of("ok", true, "uid", u.getUid(), "tenant_id", t.getTenantId(), "role", role.code(), "role_label", role.label());
        });
    }

    @Transactional
    public Map<String, Object> updateTenantAdmin(
            String tenantId,
            String uid,
            UpdateTenantAdminRequest req,
            CryptoService.TokenClaims actor
    ) {
        assertCanManageTenant(tenantId);
        if (actor.uid().equals(uid) && Boolean.FALSE.equals(req.active())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不可停用当前登录的管理员账号");
        }
        return TenantContext.runAsSystem(() -> {
            Tenant t = scopeGuard.requireTenant(tenantId);
            HqAdminUser u = adminRepo.findByUidForUpdate(uid)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "管理员账号不存在"));
            if (!TenantScopeGuard.sameTenant(u.getTenantId(), tenantId)) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "目标管理员不属于当前租户");
            }
            boolean revoke = false;
            if (req.displayName() != null && !req.displayName().isBlank()) {
                u.setDisplayName(req.displayName().trim());
            }
            if (req.role() != null && !req.role().isBlank()) {
                if (!HqRole.isValidCode(req.role())) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "无效角色类型");
                }
                String nextRole = HqRole.normalizeCode(req.role());
                if (actor.uid().equals(uid) && !HqRole.SUPER_ADMIN.code().equals(nextRole)) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "不可降级自身管理员角色");
                }
                if (!nextRole.equals(u.getRole())) {
                    u.setRole(nextRole);
                    revoke = true;
                }
            }
            if (req.active() != null && req.active() != u.isActive()) {
                u.setActive(req.active());
                if (!req.active()) revoke = true;
            }
            if (req.resetPassword() != null && !req.resetPassword().isBlank()) {
                enforcePasswordMinLength(req.resetPassword());
                u.setPasswordHash(cryptoService.hashPassword(req.resetPassword()));
                u.setFailedAttempts(0);
                u.setLockedUntil(null);
                revoke = true;
            }
            String now = auditChainService.nowIso();
            if (revoke) {
                u.setTokenVersion(u.getTokenVersion() + 1L);
                u.setTokensInvalidBefore(now);
            }
            u.setUpdatedAt(now);
            adminRepo.saveAndFlush(u);
            if (revoke) {
                redisMiddleware.revokeAllUserSessions(u.getUid());
            }
            auditChainService.logAudit(null, t.getTenantName(), actor.username(), actor.role(),
                    "update_tenant_admin", "更新租户「" + t.getTenantName() + "」管理员 " + u.getUsername());
            return Map.of("ok", true);
        });
    }

    public Map<String, Object> getIsolationStatus() {
        Map<String, Object> resp = new LinkedHashMap<>(rlsBootstrap.describeStatus());
        resp.put("ok", true);
        resp.put("active_tenant_id", TenantContext.isGlobalView() ? "all" : TenantContext.currentTenantId());
        resp.put("platform_scope", TenantContext.isPlatformScope());
        return resp;
    }

    /**
     * Read-through bridge for a sub-tenant linked to an upstream V2.1 ChannelPartner (which lives in tenant_platform).
     * Strictly scoped to the active tenant's own linked_partner_id — zero cross-partner visibility.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getCurrentLinkedPartnerOverview() {
        String activeId = TenantContext.isGlobalView()
                ? TenantContext.currentHomeTenantId()
                : TenantContext.currentTenantId();
        Tenant tenant = TenantContext.runAsSystem(() ->
                tenantRepo.findById(activeId).orElseGet(this::fallbackPlatformTenantView));
        Map<String, Object> summary = buildLinkedPartnerSummary(tenant);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("tenant_id", tenant.getTenantId());
        resp.put("linked", summary != null);
        resp.put("partner", summary);
        return resp;
    }

    private Map<String, Object> buildLinkedPartnerSummary(Tenant tenant) {
        if (tenant == null || tenant.getLinkedPartnerId() == null || tenant.getLinkedPartnerId().isBlank()) {
            return null;
        }
        String partnerId = tenant.getLinkedPartnerId().trim();
        return TenantContext.runAsSystem(() -> {
            Optional<ChannelPartner> opt = partnerRepo.findById(partnerId);
            if (opt.isEmpty()) return null;
            ChannelPartner p = opt.get();
            String currentYear = String.valueOf(LocalDate.now().getYear());
            long qualifiedAnnualSchools = orderRepo.findAll().stream()
                    .filter(o -> V21PricingCalculator.ORDER_ACTIVATED.equalsIgnoreCase(o.getStatus()))
                    .filter(BillingOrder::isCountsTowardQuota)
                    .filter(o -> currentYear.equals(o.getAssessmentYear()))
                    .filter(o -> partnerId.equals(o.getCityAgentId()) || partnerId.equals(o.getSigningPartnerId()))
                    .map(BillingOrder::getSchoolCode)
                    .filter(Objects::nonNull)
                    .distinct()
                    .count();

            List<Map<String, Object>> ledger = prepayLedgerRepo.findTop200ByPartnerIdOrderByIdDesc(partnerId).stream()
                    .limit(15)
                    .map(e -> {
                        Map<String, Object> row = new LinkedHashMap<>();
                        row.put("id", e.getId());
                        row.put("entry_type", e.getEntryType());
                        row.put("delta_yuan", V21PricingCalculator.fenToYuan(e.getDeltaFen()));
                        row.put("balance_after_yuan", V21PricingCalculator.fenToYuan(e.getBalanceAfterFen()));
                        row.put("order_id", e.getOrderId());
                        row.put("school_code", e.getSchoolCode());
                        row.put("detail", e.getDetail());
                        row.put("created_at", e.getCreatedAt());
                        return row;
                    })
                    .toList();

            Map<String, Object> m = new LinkedHashMap<>();
            m.put("partner_id", p.getPartnerId());
            m.put("partner_code", p.getPartnerCode());
            m.put("partner_name", p.getPartnerName());
            m.put("partner_type", p.getPartnerType());
            m.put("status", p.getStatus());
            m.put("province", p.getProvince());
            m.put("city", p.getCity());
            m.put("discount_bps", p.getDiscountBps());
            m.put("unit_purchase_price_yuan", V21PricingCalculator.fenToYuan(p.getUnitPurchasePriceFen()));
            m.put("initial_prepayment_yuan", V21PricingCalculator.fenToYuan(p.getInitialPrepaymentFen()));
            m.put("prepayment_balance_yuan", V21PricingCalculator.fenToYuan(p.getPrepaymentBalanceFen()));
            m.put("prepayment_deducted_total_yuan", V21PricingCalculator.fenToYuan(p.getPrepaymentDeductedTotalFen()));
            m.put("prepayment_expire_at", p.getPrepaymentExpireAt());
            m.put("auth_start_date", p.getAuthStartDate());
            m.put("auth_end_date", p.getAuthEndDate());
            m.put("target_90d_schools", p.getTarget90dSchools());
            m.put("target_180d_schools", p.getTarget180dSchools());
            m.put("annual_target_schools", p.getAnnualTargetSchools());
            m.put("assessment_year", currentYear);
            m.put("qualified_annual_schools", qualifiedAnnualSchools);
            m.put("recent_ledger", ledger);
            return m;
        });
    }

    /**
     * Platform Super-Admin atomic reassignment of an existing school organization and all its child operational records
     * (licenses, teachers, vouchers, meter ledger, control commands, encrypted files, license applications) to a target tenant.
     */
    @Transactional
    public Map<String, Object> assignOrganizationToTenant(
            String targetTenantId,
            String orgId,
            CryptoService.TokenClaims actor
    ) {
        scopeGuard.assertPlatformAdmin();
        return TenantContext.runAsSystem(() -> {
            Tenant target = scopeGuard.requireTenant(targetTenantId);
            if (!"active".equalsIgnoreCase(target.getStatus())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "目标租户未处于启用状态，无法划入学校");
            }
            Organization org = orgRepo.findByIdForUpdate(orgId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "学校/合作单位不存在：" + orgId));
            String fromTenantId = TenantScopeGuard.normalizeTenantId(org.getTenantId());
            if (TenantScopeGuard.sameTenant(fromTenantId, targetTenantId)) {
                return Map.of("ok", true, "unchanged", true, "org_id", orgId, "tenant_id", targetTenantId,
                        "message", "该单位已归属目标租户，无需重复划转");
            }

            // Verify target tenant quotas (org count + active license seats)
            scopeGuard.assertQuotaForNewOrg(targetTenantId);
            int orgActiveSeats = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId)
                    .filter(l -> "active".equalsIgnoreCase(l.getStatus()))
                    .map(LicenseRecord::getStudentSeats)
                    .orElse(0);
            if (orgActiveSeats > 0) {
                scopeGuard.assertQuotaForSeats(targetTenantId, orgActiveSeats);
            }

            int updatedLicenses = jdbcTemplate.update("UPDATE hq_licenses SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            int updatedTeachers = jdbcTemplate.update("UPDATE hq_school_teachers SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            int updatedVouchers = jdbcTemplate.update("UPDATE hq_vouchers SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            int updatedLedger = jdbcTemplate.update("UPDATE hq_meter_ledger SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            int updatedCommands = jdbcTemplate.update("UPDATE hq_control_commands SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            int updatedFiles = jdbcTemplate.update("UPDATE hq_encrypted_files SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            int updatedApps = jdbcTemplate.update("UPDATE hq_license_applications SET tenant_id = ? WHERE org_id = ?", targetTenantId, orgId);
            jdbcTemplate.update("UPDATE hq_organizations SET tenant_id = ?, updated_at = ? WHERE org_id = ?",
                    targetTenantId, auditChainService.nowIso(), orgId);

            TenantContext.runInTenant(targetTenantId, () ->
                    auditChainService.logAudit(orgId, org.getSchoolName(), actor.username(), actor.role(),
                            "assign_org_tenant",
                            "平台超管将学校「" + org.getSchoolName() + "」从租户 " + fromTenantId
                                    + " 划转至租户「" + target.getTenantName() + "」（" + targetTenantId + "）"));
            redisMiddleware.evictBusinessCaches();

            Map<String, Object> migrated = new LinkedHashMap<>();
            migrated.put("licenses", updatedLicenses);
            migrated.put("teachers", updatedTeachers);
            migrated.put("vouchers", updatedVouchers);
            migrated.put("meter_ledger", updatedLedger);
            migrated.put("control_commands", updatedCommands);
            migrated.put("encrypted_files", updatedFiles);
            migrated.put("license_applications", updatedApps);

            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("unchanged", false);
            resp.put("org_id", orgId);
            resp.put("school_name", org.getSchoolName());
            resp.put("from_tenant_id", fromTenantId);
            resp.put("tenant_id", targetTenantId);
            resp.put("tenant_name", target.getTenantName());
            resp.put("migrated_children", migrated);
            resp.put("message", "已将「" + org.getSchoolName() + "」及关联授权、教师与凭证完整划转至「" + target.getTenantName() + "」");
            return resp;
        });
    }

    /**
     * Platform Super-Admin reassignment of a pending serial license application to a target tenant for approval.
     */
    @Transactional
    public Map<String, Object> assignApplicationToTenant(
            String targetTenantId,
            String applicationId,
            CryptoService.TokenClaims actor
    ) {
        scopeGuard.assertPlatformAdmin();
        return TenantContext.runAsSystem(() -> {
            Tenant target = scopeGuard.requireTenant(targetTenantId);
            if (!"active".equalsIgnoreCase(target.getStatus())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "目标租户未处于启用状态，无法分配审批单");
            }
            LicenseApplication app = appRepo.findByIdForUpdate(applicationId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "许可申请单不存在：" + applicationId));
            if (!"pending".equalsIgnoreCase(app.getStatus())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "仅待审批状态（pending）的许可申请支持改派租户");
            }
            String fromTenantId = TenantScopeGuard.normalizeTenantId(app.getTenantId());
            app.setTenantId(targetTenantId);
            app.setUpdatedAt(auditChainService.nowIso());
            appRepo.saveAndFlush(app);

            TenantContext.runInTenant(targetTenantId, () ->
                    auditChainService.logAudit(app.getOrgId(), app.getSchoolName(), actor.username(), actor.role(),
                            "assign_application_tenant",
                            "平台超管将序列号申请 " + applicationId + "（" + app.getSchoolName() + "）从 "
                                    + fromTenantId + " 分配至租户「" + target.getTenantName() + "」审批"));
            redisMiddleware.evictBusinessCaches();

            return Map.of(
                    "ok", true,
                    "application_id", applicationId,
                    "from_tenant_id", fromTenantId,
                    "tenant_id", targetTenantId,
                    "tenant_name", target.getTenantName(),
                    "message", "已将申请单 " + applicationId + " 分配至「" + target.getTenantName() + "」审批"
            );
        });
    }

    private void assertCanManageTenant(String tenantId) {
        if (TenantContext.isPlatformScope()) return;
        if (!TenantScopeGuard.sameTenant(tenantId, TenantContext.currentHomeTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权操作被拦截：无权管理其他租户的管理员账号");
        }
    }

    private Map<String, Object> serializeTenantWithUsage(Tenant t) {
        return TenantContext.runAsSystem(() -> {
            Map<String, Object> m = serializeTenantBase(t);
            String tid = t.getTenantId();
            long orgCount = orgRepo.countByTenantId(tid);
            int seatCount = licenseRepo.findByTenantIdAndCurrentTrueOrderByIssuedAtDesc(tid).stream()
                    .filter(l -> "active".equalsIgnoreCase(l.getStatus()))
                    .mapToInt(LicenseRecord::getStudentSeats)
                    .sum();
            long adminCount = adminRepo.countByTenantId(tid);
            long orderCount = orderRepo.findAll().stream()
                    .filter(o -> TenantScopeGuard.sameTenant(o.getTenantId(), tid))
                    .count();

            Map<String, Object> usage = new LinkedHashMap<>();
            usage.put("orgs", orgCount);
            usage.put("student_seats", seatCount);
            usage.put("admin_users", adminCount);
            usage.put("orders", orderCount);
            m.put("usage", usage);
            return m;
        });
    }

    public Map<String, Object> serializeTenantBrief(Tenant t) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("tenant_id", t.getTenantId());
        m.put("tenant_code", t.getTenantCode());
        m.put("tenant_name", t.getTenantName());
        m.put("tenant_type", t.getTenantType());
        m.put("status", t.getStatus());
        m.put("brand_name", t.getBrandName());
        m.put("brand_subtitle", t.getBrandSubtitle());
        m.put("brand_primary_color", t.getBrandPrimaryColor());
        return m;
    }

    private Map<String, Object> serializeTenantBase(Tenant t) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("tenant_id", t.getTenantId());
        m.put("tenant_code", t.getTenantCode());
        m.put("tenant_name", t.getTenantName());
        m.put("tenant_type", t.getTenantType());
        m.put("status", t.getStatus());
        m.put("linked_partner_id", t.getLinkedPartnerId());
        m.put("brand_name", t.getBrandName());
        m.put("brand_subtitle", t.getBrandSubtitle());
        m.put("brand_logo_url", t.getBrandLogoUrl());
        m.put("brand_primary_color", t.getBrandPrimaryColor());
        m.put("province", t.getProvince());
        m.put("city", t.getCity());
        m.put("contact_name", t.getContactName());
        m.put("contact_phone", t.getContactPhone());
        m.put("contact_email", t.getContactEmail());
        m.put("max_orgs", t.getMaxOrgs());
        m.put("max_student_seats", t.getMaxStudentSeats());
        m.put("max_admin_users", t.getMaxAdminUsers());
        m.put("allow_custom_payment_channels", t.isAllowCustomPaymentChannels());
        m.put("fallback_to_platform_payment", t.isFallbackToPlatformPayment());
        m.put("notes", t.getNotes());
        m.put("created_by", t.getCreatedBy());
        m.put("created_at", t.getCreatedAt());
        m.put("updated_at", t.getUpdatedAt());
        return m;
    }

    private Tenant fallbackPlatformTenantView() {
        Tenant t = new Tenant();
        t.setTenantId(TenantContext.DEFAULT_TENANT_ID);
        t.setTenantCode("YUANQEE-HQ");
        t.setTenantName("元企科技总部（平台主租户）");
        t.setTenantType(Tenant.TYPE_PLATFORM);
        t.setStatus("active");
        t.setBrandName("YQ Arena 总部总管理端");
        t.setBrandSubtitle("具身智能教育实训平台");
        t.setBrandPrimaryColor("#0E3386");
        return t;
    }

    private void enforcePasswordMinLength(String password) {
        int minLen = seedDemo ? 6 : 12;
        if (password == null || password.length() < minLen || password.length() > 128) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "初始密码长度须为 " + minLen + "-128 位" + (seedDemo ? "" : "（生产环境强口令要求）"));
        }
    }

    private static String blankToNull(String raw) {
        String s = StringSupport.trimToEmpty(raw);
        return s.isEmpty() ? null : s;
    }
}
