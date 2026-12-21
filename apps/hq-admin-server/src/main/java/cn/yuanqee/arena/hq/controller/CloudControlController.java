package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.dto.HqDtos.DispatchCommandRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "云端远程控制、加密存储与 Redis 中间件", description = "云控指令派发回执、PostgreSQL 非明文文件库、在线密钥轮换与 Redis 监控")
public class CloudControlController {

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final CloudControlCommandRepository commandRepo;
    private final EncryptedDataFileRepository fileRepo;
    private final EncryptedFileVaultService fileVault;
    private final HqPlatformService platformService;
    private final RedisMiddlewareService redisMiddleware;
    private final JdbcTemplate jdbcTemplate;

    public CloudControlController(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            CloudControlCommandRepository commandRepo,
            EncryptedDataFileRepository fileRepo,
            EncryptedFileVaultService fileVault,
            HqPlatformService platformService,
            RedisMiddlewareService redisMiddleware,
            JdbcTemplate jdbcTemplate
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.commandRepo = commandRepo;
        this.fileRepo = fileRepo;
        this.fileVault = fileVault;
        this.platformService = platformService;
        this.redisMiddleware = redisMiddleware;
        this.jdbcTemplate = jdbcTemplate;
    }

    @GetMapping("/control/overview")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取纳管校端控制态与分页控制指令队列")
    public Map<String, Object> controlOverview(
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "50") int size
    ) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(200, size));
        List<Organization> orgs = orgRepo.findAllByOrderByCreatedAtDesc();
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findAllByOrderByIssuedAtDesc()) {
            if (lic.isCurrent() && !currentByOrg.containsKey(lic.getOrgId())) {
                currentByOrg.put(lic.getOrgId(), lic);
            }
        }
        Page<CloudControlCommand> cmdPage = commandRepo.findAllByOrderByIssuedAtDesc(PageRequest.of(safePage, safeSize));
        List<CloudControlCommand> commands = cmdPage.getContent();

        long pendingCount = commandRepo.countByStatusIn(List.of("pending", "delivered"));
        long ackedCount = commandRepo.countByStatusIn(List.of("acked"));
        long lockedOrgs = orgs.stream().filter(o -> o.isCloudLocked() || !"active".equalsIgnoreCase(o.getStatus())).count();
        long onlineOrgs = orgs.stream().filter(o -> "online".equalsIgnoreCase(o.getNetworkStatus())).count();

        List<Map<String, Object>> nodes = orgs.stream().map(o -> {
            LicenseRecord lic = currentByOrg.get(o.getOrgId());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("org_id", o.getOrgId());
            m.put("org_code", o.getOrgCode());
            m.put("school_name", o.getSchoolName());
            m.put("venue_name", o.getVenueName());
            m.put("server_serial", o.getServerSerial());
            m.put("device_auth_mode", o.getDeviceAuthMode());
            m.put("network_status", o.getNetworkStatus());
            m.put("client_version", o.getClientVersion());
            m.put("online_seats", o.getOnlineSeats());
            m.put("status", o.getStatus());
            m.put("cloud_locked", o.isCloudLocked());
            m.put("cloud_lock_reason", o.getCloudLockReason());
            m.put("cloud_announcement", o.getCloudAnnouncement());
            m.put("last_heartbeat_at", o.getLastHeartbeatAt());
            m.put("last_control_sync_at", o.getLastControlSyncAt());
            m.put("sku", lic != null ? lic.getSku() : "—");
            m.put("student_seats", lic != null ? lic.getStudentSeats() : 0);
            m.put("license_status", lic != null ? String.valueOf(platformService.evaluateLicense(lic).get("effective_status")) : "unlicensed");
            return m;
        }).toList();

        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("total_nodes", orgs.size());
        stats.put("online_nodes", onlineOrgs);
        stats.put("locked_nodes", lockedOrgs);
        stats.put("pending_commands", pendingCount);
        stats.put("acked_commands", ackedCount);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("stats", stats);
        resp.put("nodes", nodes);
        resp.put("commands", commands.stream().map(platformService::serializeCommand).toList());
        resp.put("pagination", new PageMeta(cmdPage.getNumber(), cmdPage.getSize(), cmdPage.getTotalElements(), cmdPage.getTotalPages()));
        return resp;
    }

    @PostMapping("/control/commands")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Idempotent(prefix = "dispatch_cmd", ttlSeconds = 5, message = "控制指令已派发，请勿重复提交")
    @AuditAction(action = "dispatch_cmd")
    @Operation(summary = "单校或批量派发云端远程控制指令")
    public Map<String, Object> dispatchCommands(
            HttpServletRequest req,
            @Valid @RequestBody DispatchCommandRequest body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String commandType = body.commandType().trim();
        Map<String, Object> payload = body.payload() != null ? body.payload() : Map.of();

        List<String> targetOrgIds = new ArrayList<>();
        if (body.orgIds() != null && !body.orgIds().isEmpty()) {
            for (String item : body.orgIds()) {
                if (item != null && !item.isBlank()) targetOrgIds.add(item.trim());
            }
        } else if (body.orgId() != null && !body.orgId().isBlank()) {
            targetOrgIds.add(body.orgId().trim());
        } else if (Boolean.TRUE.equals(body.allOrgs())) {
            orgRepo.findAll().forEach(o -> targetOrgIds.add(o.getOrgId()));
        }

        if (targetOrgIds.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "请选择至少一所目标学校");
        }

        List<Map<String, Object>> dispatched = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        for (String orgId : targetOrgIds) {
            Organization org = orgRepo.findById(orgId).orElse(null);
            if (org == null) {
                errors.add("单位不存在：" + orgId);
                continue;
            }
            try {
                CloudControlCommand cmd = platformService.dispatchControlCommand(org, commandType, payload, actor.username());
                dispatched.add(platformService.serializeCommand(cmd));
            } catch (IllegalArgumentException ex) {
                errors.add(org.getSchoolName() + "：" + ex.getMessage());
            }
        }

        if (dispatched.isEmpty() && !errors.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, String.join("；", errors));
        }
        return Map.of(
                "ok", true,
                "dispatched_count", dispatched.size(),
                "commands", dispatched,
                "errors", errors,
                "message", "已成功下发 " + dispatched.size() + " 条云端控制指令"
        );
    }

    @PostMapping("/control/commands/{commandId}/cancel")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "撤销尚未执行的待送达云控指令")
    public Map<String, Object> cancelCommand(
            HttpServletRequest req,
            @PathVariable String commandId
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        CloudControlCommand cmd = commandRepo.findById(commandId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "控制指令不存在"));
        if ("acked".equals(cmd.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "该指令已被校端执行完成，无法撤销");
        }
        cmd.setStatus("cancelled");
        cmd.setAckedAt(platformService.nowIso());
        cmd.setAckMessage("由总部管理员 " + actor.username() + " 撤销");
        commandRepo.save(cmd);
        platformService.logAudit(cmd.getOrgId(), cmd.getSchoolName(), actor.username(), actor.role(),
                "cancel_control_command", "撤销待执行云控指令 " + cmd.getCommandId() + "（" + cmd.getCommandType() + "）");
        redisMiddleware.evictBusinessCaches();
        redisMiddleware.publishControlEvent("COMMAND_CANCELLED", cmd.getOrgId(), cmd.getCommandId(), cmd.getSchoolName() + " · 撤销指令");
        return Map.of("ok", true, "command", platformService.serializeCommand(cmd));
    }

    // ==================== 加密数据库、密钥轮换与 Redis 状态 ====================

    @GetMapping("/vault/status")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取加密 PostgreSQL、Flyway 迁移、密文文件库与 Redis 遥测状态")
    public Map<String, Object> vaultStatus() {
        String dbEngine = "PostgreSQL 16 (Docker)";
        boolean pgcryptoEnabled = false;
        String flywayVersion = "V2";
        try {
            String ver = jdbcTemplate.queryForObject("SELECT version()", String.class);
            if (ver != null) {
                dbEngine = ver.length() > 64 ? ver.substring(0, 64) : ver;
            }
            Integer extCnt = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM pg_extension WHERE extname = 'pgcrypto'", Integer.class
            );
            pgcryptoEnabled = extCnt != null && extCnt > 0;
        } catch (Exception ignored) {
            dbEngine = "H2 (PostgreSQL Compatibility Test Mode)";
        }
        try {
            String fv = jdbcTemplate.queryForObject(
                    "SELECT version FROM flyway_schema_history WHERE success = TRUE ORDER BY installed_rank DESC LIMIT 1",
                    String.class
            );
            if (fv != null && !fv.isBlank()) flywayVersion = "V" + fv;
        } catch (Exception ignored) {}

        List<Map<String, Object>> files = fileVault.listFileSummaries();
        long totalEncryptedBytes = files.stream()
                .mapToLong(f -> ((Number) f.get("encrypted_bytes")).longValue())
                .sum();

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ok", true);
        m.put("database_engine", dbEngine);
        m.put("pgcrypto_enabled", pgcryptoEnabled);
        m.put("flyway_schema_version", flywayVersion);
        m.put("cipher_suite", "AES-256-GCM 多版本密钥环 + HMAC-SHA256 盲索引");
        m.put("key_version", fileVault.getActiveKeyVersion());
        m.put("key_rotation_ready", fileVault.hasPreviousKey());
        m.put("key_fingerprint", fileVault.getKeyFingerprint());
        m.put("disk_plaintext_files", 0);
        m.put("encrypted_tables", 10);
        m.put("total_vault_files", files.size());
        m.put("total_encrypted_bytes", totalEncryptedBytes);
        m.put("signing_key_files", fileRepo.countByFileCategory("signing_key"));
        m.put("license_files", fileRepo.countByFileCategory("license_bundle"));
        m.put("voucher_files", fileRepo.countByFileCategory("voucher_bundle"));
        m.put("files", files);
        m.put("redis", redisMiddleware.getTelemetry());
        return m;
    }

    @PostMapping("/vault/redis/flush-cache")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "手动清空 Redis 业务缓存")
    public Map<String, Object> flushRedisCache(HttpServletRequest req) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        long evicted = redisMiddleware.evictBusinessCaches();
        platformService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "flush_redis_cache", "手动清理 Redis 业务缓存（移除 " + evicted + " 项大盘缓存键）");
        return Map.of("ok", true, "evicted", evicted, "message", "已清空 Redis 业务缓存");
    }

    @PostMapping("/vault/rotate-encryption")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "rotate_enc", ttlSeconds = 15, message = "密钥重加密正在执行，请勿重复触发")
    @AuditAction(action = "rotate_enc")
    @Operation(summary = "在线全库重加密迁移至当前激活主密钥版本（仅超级管理员）")
    public Map<String, Object> rotateEncryption(HttpServletRequest req) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        return platformService.rotateAllEncryptedData(actor.username());
    }

    @GetMapping("/vault/files/{fileId}/download")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "解密下载密文文件库中的授权/点卡凭证（严格禁止下载签名私钥）")
    public ResponseEntity<byte[]> downloadVaultFile(@PathVariable String fileId) {
        EncryptedDataFile meta = fileVault.findMeta(fileId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "加密文件不存在"));
        if ("signing_key".equals(meta.getFileCategory())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "签名密钥仅限内存验签，严格禁止导出下载");
        }
        byte[] plain = fileVault.loadDecryptedBytes(fileId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "加密文件内容丢失"));
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + meta.getFileName() + "\"")
                .contentType(MediaType.parseMediaType(meta.getMimeType()))
                .body(plain);
    }
}
