package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.dto.HqDtos.*;
import cn.yuanqee.arena.hq.entity.*;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "各校教师账号、课程包发布与安全审计", description = "跨校教师名额治理、课程包批量追加授权与分页安全审计导出")
public class TeacherPackAuditController {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final AuditLogRepository auditRepo;
    private final CryptoService cryptoService;
    private final HqPlatformService platformService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;

    public TeacherPackAuditController(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            AuditLogRepository auditRepo,
            CryptoService cryptoService,
            HqPlatformService platformService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.auditRepo = auditRepo;
        this.cryptoService = cryptoService;
        this.platformService = platformService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
    }

    // ==================== 各校教师账号统一管理 ====================

    @GetMapping("/teachers")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询各校教师账号列表与单位名额上限")
    public Map<String, Object> listTeachers(@RequestParam(required = false) String orgId) {
        List<SchoolTeacher> rows = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                ? teacherRepo.findByOrgIdOrderByCreatedAtAsc(orgId)
                : teacherRepo.findAllByOrderByCreatedAtDesc();

        Map<String, Integer> quotaByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findAllByOrderByIssuedAtDesc()) {
            if (lic.isCurrent() && !quotaByOrg.containsKey(lic.getOrgId())) {
                quotaByOrg.put(lic.getOrgId(), lic.getTeacherAccounts());
            }
        }

        List<Map<String, Object>> list = rows.stream().map(t -> {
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
        return Map.of("ok", true, "teachers", list, "quotas", quotaByOrg);
    }

    @PostMapping("/teachers")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "为单位新建教师账号（受授权教师名额约束）")
    public Map<String, Object> createTeacher(
            HttpServletRequest req,
            @Valid @RequestBody CreateTeacherRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String orgId = body.orgId().trim();
        String username = body.username().trim();
        String displayName = body.displayName().trim();

        Organization org = orgRepo.findById(orgId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择所属学校/单位"));

        if (teacherRepo.findByOrgIdAndUsernameHash(orgId, cryptoService.blindIndex("school_teacher", username)).isPresent()) {
            throw new BusinessException(ErrorCode.CONFLICT, "该学校下已存在相同登录账号");
        }

        int quota = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId)
                .map(LicenseRecord::getTeacherAccounts).orElse(5);
        long activeCount = teacherRepo.countByOrgIdAndActiveTrue(orgId);
        if (activeCount >= quota) {
            throw new BusinessException(ErrorCode.TEACHER_QUOTA_EXCEEDED,
                    "该单位已启用教师数已达授权上限（" + activeCount + "/" + quota + "），请先扩容授权席位");
        }

        String now = platformService.nowIso();
        SchoolTeacher t = new SchoolTeacher();
        t.setUid("t_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        t.setOrgId(org.getOrgId());
        t.setSchoolName(org.getSchoolName());
        t.setUsername(username);
        t.setDisplayName(displayName);
        t.setSubject(str(body.subject()).isEmpty() ? "信息科技 / 科创" : str(body.subject()));
        t.setPhone(str(body.phone()));
        t.setPasswordHash(cryptoService.hashPassword(body.password()));
        t.setActive(true);
        t.setCreatedAt(now);
        t.setUpdatedAt(now);
        teacherRepo.save(t);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "create_teacher", "为单位「" + org.getSchoolName() + "」新建教师账号：" + username + "（" + displayName + "）");
        return Map.of("ok", true, "uid", t.getUid());
    }

    @PatchMapping("/teachers/{uid}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "启停教师账号或重置密码")
    public Map<String, Object> updateTeacher(
            HttpServletRequest req,
            @PathVariable String uid,
            @RequestBody UpdateTeacherRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        SchoolTeacher t = teacherRepo.findById(uid)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "教师账号不存在"));

        if (body.active() != null) {
            if (body.active() && !t.isActive()) {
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
        t.setUpdatedAt(platformService.nowIso());
        teacherRepo.save(t);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(t.getOrgId(), t.getSchoolName(), actor.username(), actor.role(),
                "update_teacher", "更新单位「" + t.getSchoolName() + "」教师账号 " + t.getUsername()
                        + "（状态：" + (t.isActive() ? "启用" : "停用") + "）");
        return Map.of("ok", true);
    }

    @DeleteMapping("/teachers/{uid}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "删除教师账号")
    public Map<String, Object> deleteTeacher(
            HttpServletRequest req,
            @PathVariable String uid
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        SchoolTeacher t = teacherRepo.findById(uid)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "教师账号不存在"));
        teacherRepo.delete(t);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(t.getOrgId(), t.getSchoolName(), actor.username(), actor.role(),
                "delete_teacher", "删除单位「" + t.getSchoolName() + "」教师账号：" + t.getUsername());
        return Map.of("ok", true);
    }

    // ==================== 课程包发布与批量授权下发 ====================

    @GetMapping("/packs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询总部课程包清单与已授权学校覆盖情况")
    public Map<String, Object> listPacks() {
        List<CoursePackRelease> packs = packRepo.findAllByOrderByPublishedAtDesc();
        List<LicenseRecord> currentLicenses = licenseRepo.findAllByOrderByIssuedAtDesc().stream()
                .filter(LicenseRecord::isCurrent).toList();

        List<Map<String, Object>> enriched = packs.stream().map(p -> {
            List<String> grantedOrgIds = new ArrayList<>();
            List<String> grantedSchools = new ArrayList<>();
            for (LicenseRecord lic : currentLicenses) {
                boolean has = platformService.parsePacksJson(lic.getAuthorizedPacksJson()).stream()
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

    @PostMapping("/packs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "发布或更新总部课程包")
    public Map<String, Object> createOrUpdatePack(
            HttpServletRequest req,
            @Valid @RequestBody SavePackRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        CoursePackRelease p = packRepo.findById(body.packId().trim()).orElseGet(CoursePackRelease::new);
        p.setPackId(body.packId().trim());
        p.setName(body.name().trim());
        p.setPackType(str(body.packType()).isEmpty() ? "expansion" : str(body.packType()));
        p.setVersion(body.version().trim());
        p.setUnitCount(body.unitCount() != null ? body.unitCount() : 8);
        p.setGradeBand(str(body.gradeBand()).isEmpty() ? "小学高段 / 初中" : str(body.gradeBand()));
        p.setDescription(str(body.description()));
        p.setStatus(str(body.status()).isEmpty() ? "published" : str(body.status()));
        p.setPublishedAt(platformService.nowIso());
        packRepo.save(p);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "publish_pack", "发布/更新课程包 " + p.getName() + "（" + p.getPackId() + " v" + p.getVersion() + "）");
        return Map.of("ok", true, "pack", p);
    }

    @PostMapping("/packs/{packId}/grant")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "向多所学校批量追加课程包授权并自动重签凭证")
    public Map<String, Object> grantPackToOrgs(
            HttpServletRequest req,
            @PathVariable String packId,
            @Valid @RequestBody GrantPackRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        CoursePackRelease pack = packRepo.findById(packId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "课程包不存在"));

        int updated = 0;
        for (String orgId : body.orgIds()) {
            LicenseRecord lic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId).orElse(null);
            if (lic == null) continue;
            List<Map<String, String>> packs = new ArrayList<>(platformService.parsePacksJson(lic.getAuthorizedPacksJson()));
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
                platformService.resignLicense(lic, actor.username(), "grant_pack",
                        "向「" + lic.getSchoolName() + "」追加授权课程包：" + pack.getName() + "（v" + pack.getVersion() + "）");
                updated++;
            }
        }
        return Map.of("ok", true, "updated_orgs", updated, "message", "已成功为 " + updated + " 所单位开通课程包权限并重签授权");
    }

    // ==================== 全局安全审计与分页导出 ====================

    @GetMapping("/audit-logs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页检索全局安全审计日志")
    public Map<String, Object> listAuditLogs(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "100") int size
    ) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        String kw = q != null ? q.trim().toLowerCase() : "";

        if (kw.isEmpty()) {
            Page<AuditLog> pg = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                    ? auditRepo.findByOrgIdOrderByCreatedAtDesc(orgId, PageRequest.of(safePage, safeSize))
                    : auditRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(safePage, safeSize));
            return Map.of(
                    "ok", true,
                    "logs", pg.getContent(),
                    "pagination", new PageMeta(pg.getNumber(), pg.getSize(), pg.getTotalElements(), pg.getTotalPages())
            );
        }

        List<AuditLog> rows = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                ? auditRepo.findTop200ByOrgIdOrderByCreatedAtDesc(orgId)
                : auditRepo.findTop300ByOrderByCreatedAtDesc();
        List<AuditLog> filtered = rows.stream()
                .filter(l -> (l.getSchoolName() != null && l.getSchoolName().toLowerCase().contains(kw))
                        || l.getActor().toLowerCase().contains(kw)
                        || l.getAction().toLowerCase().contains(kw)
                        || l.getDetail().toLowerCase().contains(kw))
                .toList();
        int from = Math.min(safePage * safeSize, filtered.size());
        int to = Math.min(from + safeSize, filtered.size());
        int totalPages = (int) Math.ceil((double) filtered.size() / safeSize);
        return Map.of(
                "ok", true,
                "logs", filtered.subList(from, to),
                "pagination", new PageMeta(safePage, safeSize, filtered.size(), totalPages)
        );
    }

    @GetMapping("/audit-logs/verify-chain")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "校验安全审计日志 SHA-256 防篡改哈希链完整性")
    public Map<String, Object> verifyAuditChain() {
        return platformService.verifyAuditChain();
    }

    @GetMapping("/audit-logs/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "导出全平台安全审计日志 CSV")
    public ResponseEntity<byte[]> exportAuditLogsCsv() {
        List<AuditLog> rows = auditRepo.findTop300ByOrderByCreatedAtDesc();
        StringBuilder sb = new StringBuilder("\uFEFF日志编号,时间,所属单位,操作人,角色,动作,详情\r\n");
        for (AuditLog l : rows) {
            sb.append(csv(l.getLogId())).append(',')
              .append(csv(l.getCreatedAt())).append(',')
              .append(csv(l.getSchoolName())).append(',')
              .append(csv(l.getActor())).append(',')
              .append(csv(l.getRole())).append(',')
              .append(csv(l.getAction())).append(',')
              .append(csv(l.getDetail())).append("\r\n");
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"yq_hq_audit_logs.csv\"")
                .header(HttpHeaders.CONTENT_TYPE, "text/csv; charset=utf-8")
                .body(sb.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static String csv(String s) {
        if (s == null) return "";
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    private static String str(String s) {
        return s == null ? "" : s.trim();
    }
}
