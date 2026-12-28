package cn.yuanqee.arena.hq.config;

import cn.yuanqee.arena.hq.billing.dto.BillingDtos;
import cn.yuanqee.arena.hq.billing.repository.ChannelPartnerRepository;
import cn.yuanqee.arena.hq.billing.service.BillingOrderService;
import cn.yuanqee.arena.hq.billing.service.ChannelPartnerService;
import cn.yuanqee.arena.hq.billing.service.SchoolRegistrationService;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.*;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.security.HqRole;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.service.TenantManagementService;
import net.javacrumbs.shedlock.core.LockConfiguration;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Component
public class DataSeeder implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DataSeeder.class);

    private final HqAdminUserRepository adminRepo;
    private final OrganizationRepository orgRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final HqPlatformService platformService;
    private final LockProvider lockProvider;
    private final boolean seedDemo;
    private final String bootstrapAdminUsername;
    private final String bootstrapAdminPassword;
    private final boolean requireStrongBootstrapPassword;
    private final ChannelPartnerRepository channelPartnerRepo;
    private final ChannelPartnerService channelPartnerService;
    private final SchoolRegistrationService schoolRegistrationService;
    private final BillingOrderService billingOrderService;
    private final TenantManagementService tenantManagementService;

    public DataSeeder(
            HqAdminUserRepository adminRepo,
            OrganizationRepository orgRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            HqPlatformService platformService,
            LockProvider lockProvider,
            boolean seedDemo,
            String bootstrapAdminUsername,
            String bootstrapAdminPassword,
            boolean requireStrongBootstrapPassword
    ) {
        this(adminRepo, orgRepo, teacherRepo, packRepo, cryptoService, encryptionEngine, platformService,
                lockProvider, seedDemo, bootstrapAdminUsername, bootstrapAdminPassword, requireStrongBootstrapPassword,
                null, null, null, null, null);
    }

    @Autowired
    public DataSeeder(
            HqAdminUserRepository adminRepo,
            OrganizationRepository orgRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            HqPlatformService platformService,
            LockProvider lockProvider,
            @Value("${yq.hq.seed-demo:false}") boolean seedDemo,
            @Value("${yq.hq.bootstrap.super-admin-username:admin}") String bootstrapAdminUsername,
            @Value("${yq.hq.bootstrap.super-admin-password:}") String bootstrapAdminPassword,
            @Value("${yq.hq.bootstrap.require-strong-password:true}") boolean requireStrongBootstrapPassword,
            ChannelPartnerRepository channelPartnerRepo,
            ChannelPartnerService channelPartnerService,
            SchoolRegistrationService schoolRegistrationService,
            BillingOrderService billingOrderService,
            TenantManagementService tenantManagementService
    ) {
        this.adminRepo = adminRepo;
        this.orgRepo = orgRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.platformService = platformService;
        this.lockProvider = lockProvider;
        this.seedDemo = seedDemo;
        this.bootstrapAdminUsername = (bootstrapAdminUsername == null || bootstrapAdminUsername.isBlank())
                ? "admin" : bootstrapAdminUsername.trim();
        this.bootstrapAdminPassword = bootstrapAdminPassword != null ? bootstrapAdminPassword.trim() : "";
        this.requireStrongBootstrapPassword = requireStrongBootstrapPassword;
        this.channelPartnerRepo = channelPartnerRepo;
        this.channelPartnerService = channelPartnerService;
        this.schoolRegistrationService = schoolRegistrationService;
        this.billingOrderService = billingOrderService;
        this.tenantManagementService = tenantManagementService;
    }

    @Override
    public void run(String... args) {
        // Distributed startup lock prevents multi-replica HA nodes from racing on initial seeding
        Optional<SimpleLock> lockOpt = lockProvider.lock(new LockConfiguration(
                Instant.now(), "hq_data_seeder_init", Duration.ofSeconds(60), Duration.ofSeconds(2)
        ));
        if (lockOpt.isEmpty()) {
            log.info("Another HA replica is currently running DataSeeder; skipping duplicate startup seed");
            return;
        }
        SimpleLock lock = lockOpt.get();
        try {
            DataSourceRoutingContext.runOnPrimary(() -> TenantContext.runAsSystem(() -> {
                if (tenantManagementService != null) {
                    tenantManagementService.ensureDefaultPlatformTenant();
                }
                seedAdmins();
                seedCoursePacks();
                if (seedDemo && orgRepo.count() == 0) {
                    seedSampleOrganizations();
                }
                if (seedDemo && channelPartnerRepo != null && channelPartnerRepo.count() == 0) {
                    seedSampleV21BillingData();
                }
                backfillMissingDeviceSecrets();
            }));
        } finally {
            lock.unlock();
        }
    }

    private void seedAdmins() {
        String now = platformService.nowIso();
        if (seedDemo) {
            log.warn("YQ_HQ_SEED_DEMO=true: seeding demo RBAC accounts (DO NOT enable in production!)");
            ensureAdmin("hq_super_01", "admin", "总部超级管理员", HqRole.SUPER_ADMIN.code(), "admin123", false, now);
            ensureAdmin("hq_lic_02", "hqadmin", "商务授权专员", HqRole.LICENSE_MANAGER.code(), "hqadmin123", false, now);
            ensureAdmin("hq_ops_03", "opsadmin", "云控运维巡检员", HqRole.OPS_OPERATOR.code(), "opsadmin123", false, now);
            ensureAdmin("hq_aud_04", "auditor", "安全合规审计员", HqRole.AUDITOR.code(), "auditor123", false, now);
            return;
        }

        // Production mode: NEVER seed hardcoded weak credentials.
        if (adminRepo.count() == 0) {
            if (bootstrapAdminPassword.isEmpty()) {
                throw new IllegalStateException(
                        "Production bootstrap blocked: hq_admin_users is empty and YQ_HQ_SEED_DEMO=false. "
                                + "Set YQ_HQ_BOOTSTRAP_ADMIN_PASSWORD (min 12 chars) for initial SUPER_ADMIN setup."
                );
            }
            if (requireStrongBootstrapPassword && bootstrapAdminPassword.length() < 12) {
                throw new IllegalStateException(
                        "Production bootstrap blocked: YQ_HQ_BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters."
                );
            }
            ensureAdmin("hq_super_01", bootstrapAdminUsername, "总部超级管理员",
                    HqRole.SUPER_ADMIN.code(), bootstrapAdminPassword, true, now);
            log.info("Bootstrapped initial production SUPER_ADMIN account '{}' (must_change_password=true)", bootstrapAdminUsername);
        } else {
            // Normalize legacy role values without altering existing production passwords
            for (HqAdminUser existing : adminRepo.findAll()) {
                if ("hq_admin".equals(existing.getRole())) {
                    existing.setRole(HqRole.SUPER_ADMIN.code());
                    existing.setUpdatedAt(now);
                    adminRepo.save(existing);
                }
            }
        }
    }

    private void ensureAdmin(String uid, String username, String displayName, String role, String pwd, boolean mustChangePwd, String now) {
        var existing = adminRepo.findFirstByUsernameHashIn(cryptoService.blindIndexCandidates("admin_user", username));
        boolean shouldBePlatformSuper = HqRole.SUPER_ADMIN.code().equals(role);
        if (existing.isEmpty()) {
            HqAdminUser u = new HqAdminUser();
            u.setUid(uid);
            u.setTenantId(TenantContext.DEFAULT_TENANT_ID);
            u.setPlatformScope(shouldBePlatformSuper);
            u.setUsername(username);
            u.setDisplayName(displayName);
            u.setRole(role);
            u.setPasswordHash(cryptoService.hashPassword(pwd));
            u.setActive(true);
            u.setMustChangePassword(mustChangePwd);
            u.setCreatedAt(now);
            u.setUpdatedAt(now);
            adminRepo.save(u);
        } else {
            HqAdminUser u = existing.get();
            boolean changed = false;
            if ("hq_admin".equals(u.getRole())) {
                u.setRole(role);
                changed = true;
            }
            if (shouldBePlatformSuper && TenantContext.DEFAULT_TENANT_ID.equals(u.getTenantId()) && !u.isPlatformScope()) {
                u.setPlatformScope(true);
                changed = true;
            }
            if (changed) {
                u.setUpdatedAt(now);
                adminRepo.save(u);
            }
        }
    }

    private void backfillMissingDeviceSecrets() {
        String now = platformService.nowIso();
        for (Organization org : orgRepo.findAll()) {
            if (org.getDeviceSecret() == null || org.getDeviceSecret().isBlank()) {
                org.setDeviceSecret(encryptionEngine.generateDeviceSecret());
                if (org.getDeviceAuthMode() == null || org.getDeviceAuthMode().isBlank()) {
                    org.setDeviceAuthMode("hybrid");
                }
                org.setUpdatedAt(now);
                orgRepo.save(org);
            }
        }
    }

    private void seedCoursePacks() {
        if (packRepo.count() > 0) return;
        String now = platformService.nowIso();
        List<CoursePackRelease> packs = List.of(
                makePack("base_v2", "具身智能基础课程库 V2.0", "base", "2.0.0", 24, "小学3-6年级 / 初中",
                        "涵盖小区巡检、校园巡检、家庭客厅与仓储基础四足/机械臂 24 个核心实训单元。", now),
                makePack("arm_expansion", "SO-101 机械臂工业分拣进阶包", "expansion", "2.0.0", 8, "小学高段 / 初高中",
                        "涵盖桌面颜色视觉分类、逆运动学区间判定与多工位协同搬运 8 个进阶单元。", now),
                makePack("secondary_virtual_lab", "初高中无真机 3D 虚拟实验专题包", "virtual_lab", "2.0.0", 12, "初中7-9年级 / 高中",
                        "面向中学无真机机房，含 LiDAR 测距、双向 Python 对照、单步调试与多目标权重博弈专题。", now),
                makePack("park_expansion", "城市公园巡检与风火轮导航包", "expansion", "2.0.0", 8, "小学4-6年级 / 研学",
                        "户外公园水域避障、MicroDuck 仿生交互与风火轮差速巡航实训单元。", now),
                makePack("campus_custom", "校本专属 3D 校园数字孪生包", "custom", "1.2.0", 4, "全学段定制",
                        "按合作学校真实校园中庭与科创教室建模定制的校本实训场景包。", now)
        );
        packRepo.saveAll(packs);
    }

    private CoursePackRelease makePack(
            String id, String name, String type, String ver, int units, String band, String desc, String now
    ) {
        CoursePackRelease p = new CoursePackRelease();
        p.setPackId(id);
        p.setName(name);
        p.setPackType(type);
        p.setVersion(ver);
        p.setMinRuntimeVersion("1.0.0");
        p.setUnitCount(units);
        p.setGradeBand(band);
        p.setDescription(desc);
        p.setStatus("published");
        p.setPublishedAt(now);
        return p;
    }

    private void seedSampleOrganizations() {
        String now = platformService.nowIso();
        LocalDate today = LocalDate.now();

        Organization org1 = createOrg("org_zh_jida", "ORG-ZH-001", "香洲区暨大未来小学", "primary_school",
                "广东省珠海市香洲区", "信息科技教室 1", "YQSRV-24A7-0091", "陈老师", "138-0756-0101",
                "online", "2.0.0", 18, now, "香洲区合作小学（信息科技教室）");
        platformService.issueLicense(org1, "perpetual", 45, 5,
                List.of("base_v2", "arm_expansion", "park_expansion", "campus_custom"),
                today.minusMonths(2).toString(), today.plusMonths(10).toString(), null,
                null, "CN", "zh-CN", "科创教室 · 买断版 (EDU-H1)", "admin");
        addTeacher(org1, "teacher", "陈老师", "信息科技 / 科创主责", "138-0756-0101", "teacher123", now);
        addTeacher(org1, "lin_teacher", "林老师", "人工智能社团", "138-0756-0102", "teacher123", now);

        Organization org2 = createOrg("org_zh_jinzhong", "ORG-ZH-002", "金钟小学", "primary_school",
                "广东省珠海市香洲区", "人工智能创新实验室", "YQSRV-24B3-0108", "黄老师", "138-0756-0208",
                "online", "2.0.0", 32, now, "年度订阅合作校，覆盖三至六年级科创普及课");
        platformService.issueLicense(org2, "subscription", 45, 4,
                List.of("base_v2", "arm_expansion"),
                today.minusMonths(11).toString(), today.plusDays(18).toString(), today.plusDays(18).toString(),
                null, "CN", "zh-CN", "科创教室 · 年租订阅版 (EDU-S1)", "admin");
        addTeacher(org2, "huang_t", "黄老师", "信息科技", "138-0756-0208", "teacher123", now);

        Organization org3 = createOrg("org_zh_yzhong", "ORG-ZH-003", "珠海市第一中学附属实验学校", "secondary_school",
                "广东省珠海市香洲区", "中学具身智能虚拟实验室", "YQSRV-25C9-0215", "周主任", "139-0756-0315",
                "online", "2.0.0", 45, now, "中学双机房合作校，90 席并发");
        platformService.issueLicense(org3, "perpetual", 90, 10,
                List.of("base_v2", "arm_expansion", "secondary_virtual_lab", "park_expansion"),
                today.minusMonths(1).toString(), today.plusYears(2).toString(), null,
                null, "CN", "zh-CN", "中学双机房 · 买断版 (EDU-H1)", "admin");
        addTeacher(org3, "zhou_t", "周主任", "高中通用技术", "139-0756-0315", "teacher123", now);
        addTeacher(org3, "wu_t", "吴老师", "初中信息科技", "139-0756-0316", "teacher123", now);

        Organization org4 = createOrg("org_hq_study", "ORG-HQ-004", "横琴粤澳深度合作区科创研学中心", "study_center",
                "广东省珠海市横琴粤澳深度合作区", "研学实践大厅 A 区", "YQSRV-25D4-0392", "梁主管", "137-0756-0492",
                "online", "2.0.0", 26, now, "研学与课后服务计次合作单位");
        platformService.issueLicense(org4, "metered", 60, 6,
                List.of("base_v2", "park_expansion", "arm_expansion"),
                today.minusMonths(3).toString(), today.plusMonths(9).toString(), today.plusMonths(9).toString(),
                null, "CN", "zh-CN", "研学中心 · 计次点卡版 (EDU-Y1)", "admin");
        platformService.issueVoucher(org4, 500, "EDU-Y1 春季研学首充包", "春季研学营初始核销额度", "admin");
        addTeacher(org4, "liang_t", "梁主管", "研学导师", "137-0756-0492", "teacher123", now);

        Organization org5 = createOrg("org_sz_nanshan", "ORG-SZ-005", "深圳南山外国语学校（试点评估）", "secondary_school",
                "广东省深圳市南山区", "未来科技体验室", "YQSRV-26E1-0510", "郑老师", "136-0755-0510",
                "offline", "2.0.0", 0, now, "14 天试点评估");
        platformService.issueLicense(org5, "demo", 45, 2,
                List.of("base_v2", "secondary_virtual_lab"),
                today.toString(), today.plusDays(14).toString(), today.plusDays(14).toString(),
                "元企具身 · 南山试点专用", "CN", "zh-CN", "试点评估版 (DEMO-KIT)", "admin");
        addTeacher(org5, "zheng_t", "郑老师", "科创教研员", "136-0755-0510", "teacher123", now);
    }

    private Organization createOrg(
            String id, String code, String name, String type, String region, String venue,
            String serial, String contact, String phone, String netStatus, String ver,
            int onlineSeats, String now, String notes
    ) {
        Organization o = new Organization();
        o.setOrgId(id);
        o.setOrgCode(code);
        o.setSchoolName(name);
        o.setOrgType(type);
        o.setRegion(region);
        o.setCountryCode("CN");
        o.setVenueName(venue);
        o.setServerSerial(serial);
        o.setDeviceSecret(encryptionEngine.generateDeviceSecret());
        o.setDeviceAuthMode("hybrid");
        o.setContactName(contact);
        o.setContactPhone(phone);
        o.setNetworkStatus(netStatus);
        o.setClientVersion(ver);
        o.setOnlineSeats(onlineSeats);
        o.setLastHeartbeatAt("online".equals(netStatus) ? now : null);
        o.setStatus("active");
        o.setNotes(notes);
        o.setCreatedAt(now);
        o.setUpdatedAt(now);
        return orgRepo.save(o);
    }

    private void addTeacher(
            Organization org, String username, String displayName, String subject,
            String phone, String rawPwd, String now
    ) {
        SchoolTeacher t = new SchoolTeacher();
        t.setUid("t_" + org.getOrgId() + "_" + username);
        t.setOrgId(org.getOrgId());
        t.setSchoolName(org.getSchoolName());
        t.setUsername(username);
        t.setDisplayName(displayName);
        t.setSubject(subject);
        t.setPhone(phone);
        t.setPasswordHash(cryptoService.hashPassword(rawPwd));
        t.setActive(true);
        t.setCreatedAt(now);
        t.setUpdatedAt(now);
        teacherRepo.save(t);
    }

    @SuppressWarnings("unchecked")
    private void seedSampleV21BillingData() {
        CryptoService.TokenClaims demoActor = new CryptoService.TokenClaims(
                "hq_super_01", "admin", "总部超级管理员", HqRole.SUPER_ADMIN.code()
        );
        LocalDate today = LocalDate.now();

        Map<String, Object> cityAgentRes = channelPartnerService.createPartner(
                new BillingDtos.CreatePartnerRequest(
                        "珠海智教科技有限公司（示例城市独家代理）", "AGT-ZH001", "city_exclusive_agent",
                        "广东省", "珠海市", "香洲区", "city_wide", null, null,
                        "张总", "138-0756-8801", "zhuhai-agent@example.com",
                        new BigDecimal("35760.00"), "PREPAY-ZH-2026-001",
                        today.plusYears(1).toString(), today.toString(), today.plusYears(1).toString(),
                        1, 3, 8, false, "continue_until_exhausted",
                        "V2.1 示例城市独家代理：4折结算 11,920 元/校/年，首批预付 35,760 元（3 校额度）"
                ),
                demoActor
        );
        String cityAgentId = String.valueOf(((Map<String, Object>) cityAgentRes.get("partner")).get("partner_id"));

        Map<String, Object> ordinaryRes = channelPartnerService.createPartner(
                new BillingDtos.CreatePartnerRequest(
                        "香洲科创集成伙伴（示例普通合作伙伴）", "PTN-GD001", "ordinary_partner",
                        "广东省", "珠海市", "香洲区", null, null, null,
                        "刘经理", "139-0756-8802", "partner-gd@example.com",
                        BigDecimal.ZERO, null, null, null, null,
                        null, null, null, null, null,
                        "V2.1 示例普通合作伙伴：无代理费与年任务，7.5折采购 22,350 元/校/年"
                ),
                demoActor
        );
        String ordinaryId = String.valueOf(((Map<String, Object>) ordinaryRes.get("partner")).get("partner_id"));

        // 1. Sample protected registration (active 30d protection)
        schoolRegistrationService.submitRegistration(
                new BillingDtos.CreateRegistrationRequest(
                        "珠海市香洲区海湾实验小学", "广东省", "珠海市", "香洲区",
                        ordinaryId, cityAgentId, null,
                        "已完成校方教研组现场演示，正在走年度采购立项审批",
                        null, true
                ),
                demoActor
        );

        // 2. Sample settled & activated V2.1 order linked to existing Jinzhong Primary School org
        Map<String, Object> orderRes = billingOrderService.createOrder(
                new BillingDtos.CreateOrderRequest(
                        "YQ-V21-2026-0001", "new_sign", "exclusive_distribution",
                        null, "org_zh_jinzhong", "SCH-2026-JZ0001",
                        "金钟小学", "广东省", "珠海市", "香洲区",
                        ordinaryId, ordinaryId, cityAgentId, ordinaryId,
                        new BigDecimal("29800.00"), true,
                        "香洲区金钟小学", "INV-2026-0001",
                        45, 5, List.of("base_v2", "arm_expansion", "park_expansion"),
                        today.minusMonths(11).toString(), today.plusDays(18).toString(),
                        "Y" + today.getYear(), null,
                        "V2.1 示例分销成交：学校 29,800 -> 伙伴采 22,350 -> 元企结 11,920（预付款抵扣）"
                ),
                demoActor
        );
        String orderId = String.valueOf(((Map<String, Object>) orderRes.get("order")).get("order_id"));
        billingOrderService.confirmPayment(
                orderId,
                new BillingDtos.ConfirmOrderPaymentRequest("BANK-REF-20260001", null, null, true, "预付款首批抵扣第 1 校"),
                demoActor
        );
        billingOrderService.reviewOrder(orderId, new BillingDtos.ReviewOrderRequest("business", "商务核对单校归属与价格无误"), demoActor);
        billingOrderService.reviewOrder(orderId, new BillingDtos.ReviewOrderRequest("finance", "财务核对预付款抵扣流水无误"), demoActor);
        billingOrderService.activateOrder(
                orderId,
                new BillingDtos.ActivateOrderRequest("org_zh_jinzhong", null, null, null, null,
                        today.minusMonths(11).toString(), today.plusDays(18).toString(), false, "zh-CN"),
                demoActor
        );
    }
}
