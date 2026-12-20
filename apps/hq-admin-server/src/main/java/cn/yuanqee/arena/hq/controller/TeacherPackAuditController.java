package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.entity.*;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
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
    public ResponseEntity<Map<String, Object>> createTeacher(
            HttpServletRequest req,
            @RequestBody Map<String, String> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String orgId = body.getOrDefault("org_id", "").trim();
        String username = body.getOrDefault("username", "").trim();
        String displayName = body.getOrDefault("display_name", "").trim();
        String password = body.getOrDefault("password", "");
        String subject = body.getOrDefault("subject", "信息科技 / 科创").trim();
        String phone = body.getOrDefault("phone", "").trim();

        Organization org = orgRepo.findById(orgId).orElse(null);
        if (org == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "请选择所属学校/单位"));
        }
        if (username.isEmpty() || displayName.isEmpty() || password.length() < 6) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "请填写登录账号、姓名与至少 6 位密码"));
        }
        if (teacherRepo.findByOrgIdAndUsernameHash(orgId, cryptoService.blindIndex("school_teacher", username)).isPresent()) {
            return ResponseEntity.status(409).body(Map.of("ok", false, "message", "该学校下已存在相同登录账号"));
        }

        int quota = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(orgId)
                .map(LicenseRecord::getTeacherAccounts).orElse(5);
        long activeCount = teacherRepo.countByOrgIdAndActiveTrue(orgId);
        if (activeCount >= quota) {
            return ResponseEntity.status(403).body(Map.of(
                    "ok", false,
                    "code", "E108",
                    "message", "该单位已启用教师数已达授权上限（" + activeCount + "/" + quota + "），请先扩容授权席位"
            ));
        }

        String now = platformService.nowIso();
        SchoolTeacher t = new SchoolTeacher();
        t.setUid("t_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10));
        t.setOrgId(org.getOrgId());
        t.setSchoolName(org.getSchoolName());
        t.setUsername(username);
        t.setDisplayName(displayName);
        t.setSubject(subject.isEmpty() ? "信息科技 / 科创" : subject);
        t.setPhone(phone);
        t.setPasswordHash(cryptoService.hashPassword(password));
        t.setActive(true);
        t.setCreatedAt(now);
        t.setUpdatedAt(now);
        teacherRepo.save(t);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(org.getOrgId(), org.getSchoolName(), actor.username(), actor.role(),
                "create_teacher", "为单位「" + org.getSchoolName() + "」新建教师账号：" + username + "（" + displayName + "）");
        return ResponseEntity.ok(Map.of("ok", true, "uid", t.getUid()));
    }

    @PatchMapping("/teachers/{uid}")
    public ResponseEntity<Map<String, Object>> updateTeacher(
            HttpServletRequest req,
            @PathVariable String uid,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        SchoolTeacher t = teacherRepo.findById(uid).orElse(null);
        if (t == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "教师账号不存在"));
        }

        if (body.get("active") instanceof Boolean active) {
            if (active && !t.isActive()) {
                int quota = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(t.getOrgId())
                        .map(LicenseRecord::getTeacherAccounts).orElse(5);
                long activeCount = teacherRepo.countByOrgIdAndActiveTrue(t.getOrgId());
                if (activeCount >= quota) {
                    return ResponseEntity.status(403).body(Map.of("ok", false, "code", "E108", "message", "该单位已启用教师数已达授权上限"));
                }
            }
            t.setActive(active);
        }
        if (body.get("reset_password") instanceof String pwd && !pwd.isBlank()) {
            if (pwd.length() < 6) {
                return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "新密码至少 6 位"));
            }
            t.setPasswordHash(cryptoService.hashPassword(pwd));
        }
        t.setUpdatedAt(platformService.nowIso());
        teacherRepo.save(t);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(t.getOrgId(), t.getSchoolName(), actor.username(), actor.role(),
                "update_teacher", "更新单位「" + t.getSchoolName() + "」教师账号 " + t.getUsername()
                        + "（状态：" + (t.isActive() ? "启用" : "停用") + "）");
        return ResponseEntity.ok(Map.of("ok", true));
    }

    @DeleteMapping("/teachers/{uid}")
    public ResponseEntity<Map<String, Object>> deleteTeacher(
            HttpServletRequest req,
            @PathVariable String uid
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        SchoolTeacher t = teacherRepo.findById(uid).orElse(null);
        if (t == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "教师账号不存在"));
        }
        teacherRepo.delete(t);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(t.getOrgId(), t.getSchoolName(), actor.username(), actor.role(),
                "delete_teacher", "删除单位「" + t.getSchoolName() + "」教师账号：" + t.getUsername());
        return ResponseEntity.ok(Map.of("ok", true));
    }

    // ==================== 课程包发布与批量授权下发 ====================

    @GetMapping("/packs")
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
    public ResponseEntity<Map<String, Object>> createOrUpdatePack(
            HttpServletRequest req,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String packId = str(body.get("pack_id"));
        String name = str(body.get("name"));
        String version = str(body.get("version"));
        if (packId.isEmpty() || name.isEmpty() || version.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "请填写课程包编号、名称与版本号"));
        }
        CoursePackRelease p = packRepo.findById(packId).orElseGet(CoursePackRelease::new);
        p.setPackId(packId);
        p.setName(name);
        p.setPackType(str(body.get("pack_type")).isEmpty() ? "expansion" : str(body.get("pack_type")));
        p.setVersion(version);
        p.setUnitCount(toInt(body.get("unit_count"), 8));
        p.setGradeBand(str(body.get("grade_band")).isEmpty() ? "小学高段 / 初中" : str(body.get("grade_band")));
        p.setDescription(str(body.get("description")));
        p.setStatus(str(body.get("status")).isEmpty() ? "published" : str(body.get("status")));
        p.setPublishedAt(platformService.nowIso());
        packRepo.save(p);
        redisMiddleware.evictBusinessCaches();

        platformService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "publish_pack", "发布/更新课程包 " + name + "（" + packId + " v" + version + "）");
        return ResponseEntity.ok(Map.of("ok", true, "pack", p));
    }

    @PostMapping("/packs/{packId}/grant")
    public ResponseEntity<Map<String, Object>> grantPackToOrgs(
            HttpServletRequest req,
            @PathVariable String packId,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        CoursePackRelease pack = packRepo.findById(packId).orElse(null);
        if (pack == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "课程包不存在"));
        }
        List<String> targetOrgIds = body.get("org_ids") instanceof List<?> rawList
                ? rawList.stream().map(String::valueOf).toList()
                : List.of();
        if (targetOrgIds.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "请至少选择一所授权单位"));
        }

        int updated = 0;
        for (String orgId : targetOrgIds) {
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
        return ResponseEntity.ok(Map.of("ok", true, "updated_orgs", updated, "message", "已成功为 " + updated + " 所单位开通课程包权限并重签授权"));
    }

    // ==================== 全局安全审计与 CSV 导出 ====================

    @GetMapping("/audit-logs")
    public Map<String, Object> listAuditLogs(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String q
    ) {
        List<AuditLog> rows = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                ? auditRepo.findTop200ByOrgIdOrderByCreatedAtDesc(orgId)
                : auditRepo.findTop300ByOrderByCreatedAtDesc();
        String kw = q != null ? q.trim().toLowerCase() : "";
        List<AuditLog> filtered = rows.stream()
                .filter(l -> kw.isEmpty()
                        || (l.getSchoolName() != null && l.getSchoolName().toLowerCase().contains(kw))
                        || l.getActor().toLowerCase().contains(kw)
                        || l.getAction().toLowerCase().contains(kw)
                        || l.getDetail().toLowerCase().contains(kw))
                .toList();
        return Map.of("ok", true, "logs", filtered);
    }

    @GetMapping("/audit-logs/export")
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
        String escaped = s.replace("\"", "\"\"");
        return "\"" + escaped + "\"";
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o).trim();
    }

    private static int toInt(Object o, int fallback) {
        if (o == null) return fallback;
        try {
            return Integer.parseInt(String.valueOf(o).trim());
        } catch (Exception e) {
            return fallback;
        }
    }
}
