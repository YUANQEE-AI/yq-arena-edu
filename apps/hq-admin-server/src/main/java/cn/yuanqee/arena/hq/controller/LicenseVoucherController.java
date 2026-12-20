package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.MeterLedgerRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.PointVoucherRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
public class LicenseVoucherController {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final PointVoucherRepository voucherRepo;
    private final MeterLedgerRepository ledgerRepo;
    private final HqPlatformService platformService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;

    public LicenseVoucherController(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            HqPlatformService platformService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.voucherRepo = voucherRepo;
        this.ledgerRepo = ledgerRepo;
        this.platformService = platformService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
    }

    @GetMapping("/licenses")
    public Map<String, Object> listLicenses(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String licenseType,
            @RequestParam(required = false, defaultValue = "false") boolean includeHistory
    ) {
        List<LicenseRecord> rows = (orgId != null && !orgId.isBlank())
                ? licenseRepo.findByOrgIdOrderByIssuedAtDesc(orgId)
                : licenseRepo.findAllByOrderByIssuedAtDesc();
        List<Map<String, Object>> list = rows.stream()
                .filter(l -> includeHistory || l.isCurrent())
                .filter(l -> licenseType == null || licenseType.isBlank() || "all".equals(licenseType) || licenseType.equalsIgnoreCase(l.getLicenseType()))
                .map(platformService::serializeLicense)
                .toList();
        return Map.of("ok", true, "licenses", list);
    }

    @PostMapping("/licenses")
    @SuppressWarnings("unchecked")
    public ResponseEntity<Map<String, Object>> issueLicense(
            HttpServletRequest req,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String orgId = str(body.get("org_id"));
        Organization org = orgRepo.findById(orgId).orElse(null);
        if (org == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "请选择有效的合作单位"));
        }

        String licenseType = str(body.get("license_type"));
        if (licenseType.isEmpty()) licenseType = "perpetual";
        int studentSeats = toInt(body.get("student_seats"), 45);
        int teacherAccounts = toInt(body.get("teacher_accounts"), 5);
        List<String> packIds = body.get("pack_ids") instanceof List<?> rawList
                ? rawList.stream().map(String::valueOf).toList()
                : List.of("base_v2");
        String serviceStart = str(body.get("service_start_date"));
        String serviceEnd = str(body.get("service_end_date"));
        String expireAt = str(body.get("expire_at"));
        String watermarkText = str(body.get("watermark_text"));
        String countryCode = str(body.get("country_code"));
        String locale = str(body.get("locale"));
        String tierLabel = str(body.get("tier_label"));

        LicenseRecord rec = platformService.issueLicense(
                org, licenseType, studentSeats, teacherAccounts, packIds,
                serviceStart, serviceEnd, expireAt, watermarkText, countryCode, locale, tierLabel,
                actor.username()
        );
        return ResponseEntity.ok(Map.of("ok", true, "license", platformService.serializeLicense(rec)));
    }

    @PutMapping("/licenses/{licenseId}")
    public ResponseEntity<Map<String, Object>> updateLicense(
            HttpServletRequest req,
            @PathVariable String licenseId,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        LicenseRecord rec = licenseRepo.findById(licenseId).orElse(null);
        if (rec == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "授权记录不存在"));
        }

        if (body.containsKey("student_seats")) {
            rec.setStudentSeats(Math.max(10, Math.min(120, toInt(body.get("student_seats"), rec.getStudentSeats()))));
        }
        if (body.containsKey("teacher_accounts")) {
            rec.setTeacherAccounts(Math.max(1, Math.min(50, toInt(body.get("teacher_accounts"), rec.getTeacherAccounts()))));
        }
        if (body.containsKey("service_end_date") && !str(body.get("service_end_date")).isEmpty()) {
            rec.setServiceEndDate(str(body.get("service_end_date")));
        }
        if (body.containsKey("expire_at")) {
            String exp = str(body.get("expire_at"));
            rec.setExpireAt(exp.isEmpty() ? null : exp);
        }
        if (body.containsKey("pack_ids") && body.get("pack_ids") instanceof List<?> rawList) {
            List<Map<String, String>> packObjs = rawList.stream().map(id -> {
                Map<String, String> item = new LinkedHashMap<>();
                item.put("pack_id", String.valueOf(id));
                item.put("version", "2.0.0");
                return item;
            }).toList();
            try {
                rec.setAuthorizedPacksJson(objectMapper.writeValueAsString(packObjs));
            } catch (Exception ignored) {}
        }

        LicenseRecord saved = platformService.resignLicense(
                rec, actor.username(), "renew_license",
                "续期/调整授权 " + licenseId + "（" + rec.getStudentSeats() + " 席，服务期至 " + rec.getServiceEndDate() + "）"
        );
        return ResponseEntity.ok(Map.of("ok", true, "license", platformService.serializeLicense(saved)));
    }

    @PostMapping("/licenses/{licenseId}/revoke")
    public ResponseEntity<Map<String, Object>> revokeLicense(
            HttpServletRequest req,
            @PathVariable String licenseId,
            @RequestBody(required = false) Map<String, String> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        LicenseRecord rec = licenseRepo.findById(licenseId).orElse(null);
        if (rec == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "授权记录不存在"));
        }
        String reason = body != null && body.get("reason") != null && !body.get("reason").isBlank()
                ? body.get("reason").trim()
                : "总部管理员手动吊销";
        rec.setStatus("revoked");
        rec.setRevokedReason(reason);
        rec.setUpdatedAt(platformService.nowIso());
        licenseRepo.save(rec);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor.username(), actor.role(),
                "revoke_license", "吊销授权 " + licenseId + "（原因：" + reason + "）");
        return ResponseEntity.ok(Map.of("ok", true, "license", platformService.serializeLicense(rec)));
    }

    @PostMapping("/licenses/{licenseId}/restore")
    public ResponseEntity<Map<String, Object>> restoreLicense(
            HttpServletRequest req,
            @PathVariable String licenseId
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        LicenseRecord rec = licenseRepo.findById(licenseId).orElse(null);
        if (rec == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "授权记录不存在"));
        }
        rec.setStatus("active");
        rec.setRevokedReason(null);
        rec.setUpdatedAt(platformService.nowIso());
        licenseRepo.save(rec);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor.username(), actor.role(),
                "restore_license", "恢复授权 " + licenseId + " 为生效状态");
        return ResponseEntity.ok(Map.of("ok", true, "license", platformService.serializeLicense(rec)));
    }

    @GetMapping("/licenses/{licenseId}/download")
    public ResponseEntity<byte[]> downloadLicense(@PathVariable String licenseId) {
        LicenseRecord rec = licenseRepo.findById(licenseId).orElse(null);
        if (rec == null) {
            return ResponseEntity.notFound().build();
        }
        String filename = rec.getLicenseId() + "_" + rec.getServerSerial() + ".yqlic.json";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .contentType(MediaType.APPLICATION_JSON)
                .body(rec.getSignedJson().getBytes(StandardCharsets.UTF_8));
    }

    @GetMapping("/vouchers")
    public Map<String, Object> listVouchers(@RequestParam(required = false) String orgId) {
        List<PointVoucher> vouchers = (orgId != null && !orgId.isBlank())
                ? voucherRepo.findByOrgIdOrderByIssuedAtDesc(orgId)
                : voucherRepo.findAllByOrderByIssuedAtDesc();
        List<Organization> orgs = orgRepo.findAllByOrderByCreatedAtDesc();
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
        return Map.of(
                "ok", true,
                "vouchers", vouchers,
                "balances", balances,
                "ledger", (orgId != null && !orgId.isBlank())
                        ? ledgerRepo.findTop100ByOrgIdOrderByCreatedAtDesc(orgId)
                        : ledgerRepo.findTop200ByOrderByCreatedAtDesc()
        );
    }

    @PostMapping("/vouchers/issue")
    public ResponseEntity<Map<String, Object>> issueVoucher(
            HttpServletRequest req,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String orgId = str(body.get("org_id"));
        Organization org = orgRepo.findById(orgId).orElse(null);
        if (org == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "请选择有效单位"));
        }
        int points = toInt(body.get("points"), 100);
        if (points <= 0 || points > 100_000) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "充值点数须在 1–100000 之间"));
        }
        PointVoucher v = platformService.issueVoucher(
                org, points, str(body.get("tier_label")), str(body.get("note")), actor.username()
        );
        return ResponseEntity.ok(Map.of("ok", true, "voucher", v, "point_balance", org.getPointBalance()));
    }

    @GetMapping("/vouchers/{voucherId}/download")
    public ResponseEntity<byte[]> downloadVoucher(@PathVariable String voucherId) {
        PointVoucher v = voucherRepo.findById(voucherId).orElse(null);
        if (v == null) {
            return ResponseEntity.notFound().build();
        }
        String filename = v.getVoucherId() + "_" + v.getServerSerial() + ".yqvoucher.json";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .contentType(MediaType.APPLICATION_JSON)
                .body(v.getSignedJson().getBytes(StandardCharsets.UTF_8));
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
