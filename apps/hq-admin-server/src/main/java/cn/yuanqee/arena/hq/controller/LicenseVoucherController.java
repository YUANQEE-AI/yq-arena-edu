package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.dto.HqDtos.*;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.MeterLedgerRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.PointVoucherRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "多单位授权与点卡池", description = "四大商业模式授权签发、续期、吊销、离线凭证下载及 EDU-Y1 点卡池管理")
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
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询多单位系统授权列表（支持分页与筛选）")
    public Map<String, Object> listLicenses(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false) String licenseType,
            @RequestParam(required = false, defaultValue = "false") boolean includeHistory,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "200") int size
    ) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        List<LicenseRecord> rows = (orgId != null && !orgId.isBlank())
                ? licenseRepo.findByOrgIdOrderByIssuedAtDesc(orgId)
                : licenseRepo.findAllByOrderByIssuedAtDesc();
        List<Map<String, Object>> filtered = rows.stream()
                .filter(l -> includeHistory || l.isCurrent())
                .filter(l -> licenseType == null || licenseType.isBlank() || "all".equals(licenseType) || licenseType.equalsIgnoreCase(l.getLicenseType()))
                .map(platformService::serializeLicense)
                .toList();
        int from = Math.min(safePage * safeSize, filtered.size());
        int to = Math.min(from + safeSize, filtered.size());
        int totalPages = (int) Math.ceil((double) filtered.size() / safeSize);
        return Map.of(
                "ok", true,
                "licenses", filtered.subList(from, to),
                "pagination", new PageMeta(safePage, safeSize, filtered.size(), totalPages)
        );
    }

    @PostMapping("/licenses")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "issue_license", ttlSeconds = 8, message = "授权签发请求已提交，请勿重复操作")
    @AuditAction(action = "issue_license")
    @Operation(summary = "为合作单位签发新授权并密文归档至加密文件库")
    public Map<String, Object> issueLicense(
            HttpServletRequest req,
            @Valid @RequestBody IssueLicenseRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(body.orgId().trim())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择有效的合作单位"));

        String licenseType = str(body.licenseType()).isEmpty() ? "perpetual" : str(body.licenseType());
        int studentSeats = body.studentSeats() != null ? body.studentSeats() : 45;
        int teacherAccounts = body.teacherAccounts() != null ? body.teacherAccounts() : 5;
        List<String> packIds = (body.packIds() != null && !body.packIds().isEmpty()) ? body.packIds() : List.of("base_v2");

        LicenseRecord rec = platformService.issueLicense(
                org, licenseType, studentSeats, teacherAccounts, packIds,
                str(body.serviceStartDate()), str(body.serviceEndDate()), str(body.expireAt()),
                str(body.watermarkText()), str(body.countryCode()), str(body.locale()), str(body.tierLabel()),
                actor.username()
        );
        return Map.of("ok", true, "license", platformService.serializeLicense(rec));
    }

    @PutMapping("/licenses/{licenseId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "update_license", ttlSeconds = 5, message = "授权续期/变更已提交，请勿重复操作")
    @AuditAction(action = "update_license")
    @Operation(summary = "续期或扩容授权并自动重签凭证")
    public Map<String, Object> updateLicense(
            HttpServletRequest req,
            @PathVariable String licenseId,
            @Valid @RequestBody UpdateLicenseRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        LicenseRecord rec = licenseRepo.findById(licenseId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "授权记录不存在"));

        if (body.studentSeats() != null) {
            rec.setStudentSeats(Math.max(10, Math.min(500, body.studentSeats())));
        }
        if (body.teacherAccounts() != null) {
            rec.setTeacherAccounts(Math.max(1, Math.min(100, body.teacherAccounts())));
        }
        if (!str(body.serviceEndDate()).isEmpty()) {
            rec.setServiceEndDate(str(body.serviceEndDate()));
        }
        if (body.expireAt() != null) {
            String exp = str(body.expireAt());
            rec.setExpireAt(exp.isEmpty() ? null : exp);
        }
        if (body.packIds() != null) {
            List<Map<String, String>> packObjs = body.packIds().stream().map(id -> {
                Map<String, String> item = new LinkedHashMap<>();
                item.put("pack_id", id);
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
        return Map.of("ok", true, "license", platformService.serializeLicense(saved));
    }

    @PostMapping("/licenses/{licenseId}/revoke")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "吊销授权")
    public Map<String, Object> revokeLicense(
            HttpServletRequest req,
            @PathVariable String licenseId,
            @RequestBody(required = false) RevokeLicenseRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        LicenseRecord rec = licenseRepo.findById(licenseId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "授权记录不存在"));
        String reason = (body != null && !str(body.reason()).isEmpty()) ? str(body.reason()) : "总部管理员手动吊销";
        rec.setStatus("revoked");
        rec.setRevokedReason(reason);
        rec.setUpdatedAt(platformService.nowIso());
        licenseRepo.save(rec);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor.username(), actor.role(),
                "revoke_license", "吊销授权 " + licenseId + "（原因：" + reason + "）");
        return Map.of("ok", true, "license", platformService.serializeLicense(rec));
    }

    @PostMapping("/licenses/{licenseId}/restore")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "恢复已吊销授权")
    public Map<String, Object> restoreLicense(
            HttpServletRequest req,
            @PathVariable String licenseId
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        LicenseRecord rec = licenseRepo.findById(licenseId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "授权记录不存在"));
        rec.setStatus("active");
        rec.setRevokedReason(null);
        rec.setUpdatedAt(platformService.nowIso());
        licenseRepo.save(rec);
        redisMiddleware.evictBusinessCaches();
        platformService.logAudit(rec.getOrgId(), rec.getSchoolName(), actor.username(), actor.role(),
                "restore_license", "恢复授权 " + licenseId + " 为生效状态");
        return Map.of("ok", true, "license", platformService.serializeLicense(rec));
    }

    @GetMapping("/licenses/{licenseId}/download")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "下载数字签名离线授权凭证文件")
    public ResponseEntity<byte[]> downloadLicense(@PathVariable String licenseId) {
        LicenseRecord rec = licenseRepo.findById(licenseId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "授权记录不存在"));
        String filename = rec.getLicenseId() + "_" + rec.getServerSerial() + ".yqlic.json";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .contentType(MediaType.APPLICATION_JSON)
                .body(rec.getSignedJson().getBytes(StandardCharsets.UTF_8));
    }

    @GetMapping("/vouchers")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询全平台点卡签发记录、余额与流水账本")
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
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "issue_voucher", ttlSeconds = 10, message = "点卡签发请求已提交，请勿重复充值")
    @AuditAction(action = "issue_voucher")
    @Operation(summary = "为单位签发计次点卡并实时记入点数流水账本")
    public Map<String, Object> issueVoucher(
            HttpServletRequest req,
            @Valid @RequestBody IssueVoucherRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        Organization org = orgRepo.findById(body.orgId().trim())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "请选择有效单位"));
        PointVoucher v = platformService.issueVoucher(
                org, body.points(), str(body.tierLabel()), str(body.note()), actor.username()
        );
        return Map.of("ok", true, "voucher", v, "point_balance", org.getPointBalance());
    }

    @GetMapping("/vouchers/{voucherId}/download")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "下载计次点卡签名凭证")
    public ResponseEntity<byte[]> downloadVoucher(@PathVariable String voucherId) {
        PointVoucher v = voucherRepo.findById(voucherId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "点卡记录不存在"));
        String filename = v.getVoucherId() + "_" + v.getServerSerial() + ".yqvoucher.json";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .contentType(MediaType.APPLICATION_JSON)
                .body(v.getSignedJson().getBytes(StandardCharsets.UTF_8));
    }

    private static String str(String s) {
        return s == null ? "" : s.trim();
    }
}
