package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.dto.HqDtos.CreateTeacherRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.GrantPackRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.dto.HqDtos.SavePackRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.UpdateTeacherRequest;
import cn.yuanqee.arena.hq.entity.CoursePackRelease;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.SchoolTeacher;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

/**
 * Cross-school teacher account quota governance and course pack publishing/batch granting.
 */
@Service
public class TeacherAndPackService {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final CryptoService cryptoService;
    private final RedisMiddlewareService redisMiddleware;
    private final AuditChainService auditChainService;
    private final LicenseVoucherService licenseVoucherService;
    private final DeviceHeartbeatService deviceHeartbeatService;
    private final LocalL1CacheService localL1Cache;
    private final ObjectMapper objectMapper;
    private final TenantScopeGuard scopeGuard;

    public TeacherAndPackService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            LocalL1CacheService localL1Cache,
            ObjectMapper objectMapper
    ) {
        this(orgRepo, licenseRepo, teacherRepo, packRepo, cryptoService, redisMiddleware, auditChainService,
                licenseVoucherService, deviceHeartbeatService, localL1Cache, objectMapper, null);
    }

    @Autowired
    public TeacherAndPackService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            LocalL1CacheService localL1Cache,
            ObjectMapper objectMapper,
            TenantScopeGuard scopeGuard
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.cryptoService = cryptoService;
        this.redisMiddleware = redisMiddleware;
        this.auditChainService = auditChainService;
        this.licenseVoucherService = licenseVoucherService;
        this.deviceHeartbeatService = deviceHeartbeatService;
        this.localL1Cache = localL1Cache;
        this.objectMapper = objectMapper;
        this.scopeGuard = scopeGuard;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listTeachers(String orgId) {
        return listTeachers(orgId, 0, 200);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> listTeachers(String orgId, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        List<SchoolTeacher> allMatched = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                ? teacherRepo.findByOrgIdOrderByCreatedAtAsc(orgId.trim(), PageRequest.of(0, 1000)).getContent()
                : teacherRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(0, 1000)).getContent();
        List<SchoolTeacher> scoped = allMatched.stream()
                .filter(t -> TenantContext.matchesCurrentTenant(t.getTenantId()))
                .toList();
        int from = Math.min(safePage * safeSize, scoped.size());
        int to = Math.min(from + safeSize, scoped.size());
        int totalPages = (int) Math.ceil((double) scoped.size() / safeSize);

        Map<String, Integer> quotaByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findByCurrentTrueOrderByIssuedAtDesc()) {
            if (TenantContext.matchesCurrentTenant(lic.getTenantId())) {
                quotaByOrg.putIfAbsent(lic.getOrgId(), lic.getTeacherAccounts());
            }
        }

        List<Map<String, Object>> list = scoped.subList(from, to).stream().map(t -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("uid", t.getUid());
            m.put("org_id", t.getOrgId());
            m.put("school_name", t.getSchoolName());
            m.put("username", t.getUsername());
            m.put("display_name", t.getDisplayName());
            m.put("subject", t.getSubject());
            m.put("phone", t.getPhone());
            m.put("active", t.isActive());
            m.put("org_quota", quotaByOrg.getOrDefault(t.getOrgId(), 5));
            m.put("created_at", t.getCreatedAt());
            m.put("updated_at", t.getUpdatedAt());
            return m;
        }).toList();
        return Map.of(
                "ok", true,
                "teachers", list,
                "quotas", quotaByOrg,
                "pagination", new PageMeta(safePage, safeSize, scoped.size(), totalPages)
        );
    }

    @Transactional
    public Map<String, Object> createTeacher(CreateTeacherRequest body, CryptoService.TokenClaims actor) {
        String orgId = body.orgId().trim();
        String username = body.username().trim();
        String displayName = body.displayName().trim();

        Organization org = orgRepo.findByIdForUpdate(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择所属学校/单位"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(org, "学校单位");
        }

        if (teacherRepo.findFirstByOrgIdAndUsernameHashIn(orgId, cryptoService.blindIndexCandidates("school_teacher", username)).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "该学校下已存在相同登录账号");
        }

        int quota = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId)
                .map(LicenseRecord::getTeacherAccounts).orElse(5);
        long activeCount = teacherRepo.countByOrgIdAndActiveTrue(orgId);
        if (activeCount >= quota) {
            throw new BusinessException(ErrorCode.TEACHER_QUOTA_EXCEEDED,
                    "该单位已启用教师数已达授权上限（" + activeCount + "/" + quota + "），请先扩容授权席位");
        }

        String now = auditChainService.nowIso();
        SchoolTeacher t = new SchoolTeacher();
        t.setUid("t_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        t.setTenantId(TenantScopeGuard.normalizeTenantId(org.getTenantId()));
        t.setOrgId(org.getOrgId());
        t.setSchoolName(org.getSchoolName());
        t.setUsername(username);
        t.setDisplayName(displayName);
        t.setSubject(StringSupport.trimToEmpty(body.subject()).isEmpty() ? "信息科技 / 科创" : StringSupport.trimToEmpty(body.subject()));
        t.setPhone(StringSupport.trimToEmpty(body.phone()));
        t.setPasswordHash(cryptoService.hashPassword(body.password()));
        t.setActive(true);
        t.setCreatedAt(now);
        t.setUpdatedAt(now);
        teacherRepo.saveAndFlush(t);
        deviceHeartbeatService.dispatchControlCommand(org, "SYNC_TEACHERS", Map.of("reason", "create_teacher", "username", username), actor.username(), actor.role());
        redisMiddleware.evictBusinessCaches();

        auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "create_teacher", "为单位「" + org.getSchoolName() + "」新建教师账号：" + username + "（" + displayName + "）");
        return Map.of("ok", true, "uid", t.getUid());
    }

    @Transactional
    public Map<String, Object> updateTeacher(String uid, UpdateTeacherRequest body, CryptoService.TokenClaims actor) {
        SchoolTeacher t = teacherRepo.findById(uid)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "教师账号不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(t, "教师账号");
        }

        if (body.active() != null) {
            if (body.active() && !t.isActive()) {
                orgRepo.findByIdForUpdate(t.getOrgId());
                int quota = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(t.getOrgId())
                        .map(LicenseRecord::getTeacherAccounts).orElse(5);
                long activeCount = teacherRepo.countByOrgIdAndActiveTrue(t.getOrgId());
                if (activeCount >= quota) {
                    throw new BusinessException(ErrorCode.TEACHER_QUOTA_EXCEEDED, "该单位已启用教师数已达授权上限");
                }
            }
            t.setActive(body.active());
        }
        if (body.resetPassword() != null && !body.resetPassword().isBlank()) {
            if (body.resetPassword().length() < 6) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "新密码至少 6 位");
            }
            t.setPasswordHash(cryptoService.hashPassword(body.resetPassword()));
        }
        t.setUpdatedAt(auditChainService.nowIso());
        teacherRepo.saveAndFlush(t);
        orgRepo.findById(t.getOrgId()).ifPresent(org ->
                deviceHeartbeatService.dispatchControlCommand(org, "SYNC_TEACHERS", Map.of("reason", "update_teacher", "username", t.getUsername()), actor.username(), actor.role()));
        redisMiddleware.evictBusinessCaches();

        auditChainService.logAudit(t.getOrgId(), t.getSchoolName(), actor.username(), actor.role(),
                "update_teacher", "更新单位「" + t.getSchoolName() + "」教师账号 " + t.getUsername()
                        + "（状态：" + (t.isActive() ? "启用" : "停用") + "）");
        return Map.of("ok", true);
    }

    @Transactional
    public Map<String, Object> deleteTeacher(String uid, CryptoService.TokenClaims actor) {
        SchoolTeacher t = teacherRepo.findById(uid)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "教师账号不存在"));
        if (scopeGuard != null) {
            scopeGuard.assertAccess(t, "教师账号");
        }
        teacherRepo.delete(t);
        teacherRepo.flush();
        orgRepo.findById(t.getOrgId()).ifPresent(org ->
                deviceHeartbeatService.dispatchControlCommand(org, "SYNC_TEACHERS", Map.of("reason", "delete_teacher", "username", t.getUsername()), actor.username(), actor.role()));
        redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(t.getOrgId(), t.getSchoolName(), actor.username(), actor.role(),
                "delete_teacher", "删除单位「" + t.getSchoolName() + "」教师账号：" + t.getUsername());
        return Map.of("ok", true);
    }

    public Map<String, Object> listPacks() {
        return localL1Cache.getOrLoadPacks(this::loadPacksFromDb);
    }

    private Map<String, Object> loadPacksFromDb() {
        List<CoursePackRelease> packs = packRepo.findAllByOrderByPublishedAtDesc();
        List<LicenseRecord> currentLicenses = licenseRepo.findByCurrentTrueOrderByIssuedAtDesc().stream()
                .filter(l -> TenantContext.matchesCurrentTenant(l.getTenantId()))
                .toList();

        List<Map<String, Object>> enriched = packs.stream().map(p -> {
            List<String> grantedOrgIds = new ArrayList<>();
            List<String> grantedSchools = new ArrayList<>();
            for (LicenseRecord lic : currentLicenses) {
                boolean has = licenseVoucherService.parsePacksJson(lic.getAuthorizedPacksJson()).stream()
                        .anyMatch(item -> p.getPackId().equals(item.get("pack_id")));
                if (has) {
                    grantedOrgIds.add(lic.getOrgId());
                    grantedSchools.add(lic.getSchoolName());
                }
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("pack_id", p.getPackId());
            m.put("name", p.getName());
            m.put("pack_type", p.getPackType());
            m.put("version", p.getVersion());
            m.put("min_runtime_version", p.getMinRuntimeVersion());
            m.put("unit_count", p.getUnitCount());
            m.put("grade_band", p.getGradeBand());
            m.put("description", p.getDescription());
            m.put("status", p.getStatus());
            m.put("published_at", p.getPublishedAt());
            m.put("granted_org_ids", grantedOrgIds);
            m.put("granted_schools", grantedSchools);
            return m;
        }).toList();
        return Map.of("ok", true, "packs", enriched);
    }

    @Transactional
    public Map<String, Object> createOrUpdatePack(SavePackRequest body, CryptoService.TokenClaims actor) {
        if (scopeGuard != null) {
            scopeGuard.assertPlatformAdmin();
        }
        CoursePackRelease p = packRepo.findById(body.packId().trim()).orElseGet(CoursePackRelease::new);
        p.setPackId(body.packId().trim());
        p.setName(body.name().trim());
        p.setPackType(StringSupport.trimToEmpty(body.packType()).isEmpty() ? "expansion" : StringSupport.trimToEmpty(body.packType()));
        p.setVersion(body.version().trim());
        p.setUnitCount(body.unitCount() != null ? body.unitCount() : 8);
        p.setGradeBand(StringSupport.trimToEmpty(body.gradeBand()).isEmpty() ? "小学高段 / 初中" : StringSupport.trimToEmpty(body.gradeBand()));
        p.setDescription(StringSupport.trimToEmpty(body.description()));
        p.setStatus(StringSupport.trimToEmpty(body.status()).isEmpty() ? "published" : StringSupport.trimToEmpty(body.status()));
        p.setPublishedAt(auditChainService.nowIso());
        packRepo.save(p);
        redisMiddleware.evictBusinessCaches();

        auditChainService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "publish_pack", "发布/更新课程包 " + p.getName() + "（" + p.getPackId() + " v" + p.getVersion() + "）");
        return Map.of("ok", true, "pack", p);
    }

    public Map<String, Object> grantPackToOrgs(String packId, GrantPackRequest body, CryptoService.TokenClaims actor) {
        return DataSourceRoutingContext.executeOnPrimary(() -> {
            CoursePackRelease pack = packRepo.findById(packId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "课程包不存在"));

            int updated = 0;
            for (String orgId : body.orgIds()) {
                LicenseRecord lic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
                // P3-13: Skip missing or revoked licenses when batch-granting course packs
                if (lic == null || !"active".equalsIgnoreCase(lic.getStatus())) continue;
                if (scopeGuard != null) {
                    scopeGuard.assertAccess(lic, "单位授权");
                }
                List<Map<String, String>> packs = new ArrayList<>(licenseVoucherService.parsePacksJson(lic.getAuthorizedPacksJson()));
                boolean exists = packs.stream().anyMatch(x -> packId.equals(x.get("pack_id")));
                if (!exists) {
                    Map<String, String> item = new LinkedHashMap<>();
                    item.put("pack_id", pack.getPackId());
                    item.put("version", pack.getVersion());
                    item.put("name", pack.getName());
                    packs.add(item);
                    try {
                        lic.setAuthorizedPacksJson(objectMapper.writeValueAsString(packs));
                    } catch (Exception ignored) {}
                    licenseVoucherService.resignLicense(lic, actor.username(), actor.role(), "grant_pack",
                            "向「" + lic.getSchoolName() + "」追加授权课程包：" + pack.getName() + "（v" + pack.getVersion() + "）");
                    updated++;
                }
            }
            return Map.of("ok", true, "updated_orgs", updated, "message", "已成功为 " + updated + " 所单位开通课程包权限并重签授权");
        });
    }
}
