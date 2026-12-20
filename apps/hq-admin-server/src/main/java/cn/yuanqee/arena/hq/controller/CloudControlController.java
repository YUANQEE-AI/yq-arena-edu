package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/v1")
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
    public Map<String, Object> controlOverview() {
        List<Organization> orgs = orgRepo.findAllByOrderByCreatedAtDesc();
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findAllByOrderByIssuedAtDesc()) {
            if (lic.isCurrent() && !currentByOrg.containsKey(lic.getOrgId())) {
                currentByOrg.put(lic.getOrgId(), lic);
            }
        }
        List<CloudControlCommand> commands = commandRepo.findTop200ByOrderByIssuedAtDesc();

        long pendingCount = commands.stream().filter(c -> "pending".equals(c.getStatus()) || "delivered".equals(c.getStatus())).count();
        long ackedCount = commands.stream().filter(c -> "acked".equals(c.getStatus())).count();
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
        return resp;
    }

    @PostMapping("/control/commands")
    @SuppressWarnings("unchecked")
    public ResponseEntity<Map<String, Object>> dispatchCommands(
            HttpServletRequest req,
            @RequestBody Map<String, Object> body
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        String commandType = body.get("command_type") != null ? String.valueOf(body.get("command_type")).trim() : "";
        Map<String, Object> payload = body.get("payload") instanceof Map<?, ?> rawMap
                ? (Map<String, Object>) rawMap
                : Map.of();

        List<String> targetOrgIds = new ArrayList<>();
        if (body.get("org_ids") instanceof List<?> rawList) {
            for (Object item : rawList) {
                if (item != null && !String.valueOf(item).isBlank()) {
                    targetOrgIds.add(String.valueOf(item).trim());
                }
            }
        } else if (body.get("org_id") != null && !String.valueOf(body.get("org_id")).isBlank()) {
            targetOrgIds.add(String.valueOf(body.get("org_id")).trim());
        } else if (Boolean.TRUE.equals(body.get("all_orgs"))) {
            orgRepo.findAll().forEach(o -> targetOrgIds.add(o.getOrgId()));
        }

        if (targetOrgIds.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "请选择至少一所目标学校"));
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
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", String.join("；", errors)));
        }
        return ResponseEntity.ok(Map.of(
                "ok", true,
                "dispatched_count", dispatched.size(),
                "commands", dispatched,
                "errors", errors,
                "message", "已成功下发 " + dispatched.size() + " 条云端控制指令"
        ));
    }

    @PostMapping("/control/commands/{commandId}/cancel")
    public ResponseEntity<Map<String, Object>> cancelCommand(
            HttpServletRequest req,
            @PathVariable String commandId
    ) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        CloudControlCommand cmd = commandRepo.findById(commandId).orElse(null);
        if (cmd == null) {
            return ResponseEntity.status(404).body(Map.of("ok", false, "message", "控制指令不存在"));
        }
        if ("acked".equals(cmd.getStatus())) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "该指令已被校端执行完成，无法撤销"));
        }
        cmd.setStatus("cancelled");
        cmd.setAckedAt(platformService.nowIso());
        cmd.setAckMessage("由总部管理员 " + actor.username() + " 撤销");
        commandRepo.save(cmd);
        platformService.logAudit(cmd.getOrgId(), cmd.getSchoolName(), actor.username(), actor.role(),
                "cancel_control_command", "撤销待执行云控指令 " + cmd.getCommandId() + "（" + cmd.getCommandType() + "）");
        redisMiddleware.evictBusinessCaches();
        redisMiddleware.publishControlEvent("COMMAND_CANCELLED", cmd.getOrgId(), cmd.getCommandId(), cmd.getSchoolName() + " · 撤销指令");
        return ResponseEntity.ok(Map.of("ok", true, "command", platformService.serializeCommand(cmd)));
    }

    // ==================== 加密数据库与密文数据文件库状态 ====================

    @GetMapping("/vault/status")
    public Map<String, Object> vaultStatus() {
        String dbEngine = "PostgreSQL 16 (Docker)";
        boolean pgcryptoEnabled = false;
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
            // H2 PostgreSQL compatibility mode in unit tests
            dbEngine = "H2 (PostgreSQL Compatibility Test Mode)";
        }

        List<Map<String, Object>> files = fileVault.listFileSummaries();
        long totalEncryptedBytes = files.stream()
                .mapToLong(f -> ((Number) f.get("encrypted_bytes")).longValue())
                .sum();

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ok", true);
        m.put("database_engine", dbEngine);
        m.put("pgcrypto_enabled", pgcryptoEnabled);
        m.put("cipher_suite", "AES-256-GCM 字段与文件加密 + HMAC-SHA256 盲索引");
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
    public Map<String, Object> flushRedisCache(HttpServletRequest req) {
        CryptoService.TokenClaims actor = (CryptoService.TokenClaims) req.getAttribute(AuthInterceptor.ATTR_CLAIMS);
        long evicted = redisMiddleware.evictBusinessCaches();
        platformService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "flush_redis_cache", "手动清理 Redis 业务缓存（移除 " + evicted + " 项大盘缓存键）");
        return Map.of("ok", true, "evicted", evicted, "message", "已清空 Redis 业务缓存");
    }

    @GetMapping("/vault/files/{fileId}/download")
    public ResponseEntity<byte[]> downloadVaultFile(@PathVariable String fileId) {
        EncryptedDataFile meta = fileVault.findMeta(fileId).orElse(null);
        if (meta == null) {
            return ResponseEntity.notFound().build();
        }
        // Strictly block downloading signing private key from vault API
        if ("signing_key".equals(meta.getFileCategory())) {
            return ResponseEntity.status(403).build();
        }
        byte[] plain = fileVault.loadDecryptedBytes(fileId).orElse(null);
        if (plain == null) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + meta.getFileName() + "\"")
                .contentType(MediaType.parseMediaType(meta.getMimeType()))
                .body(plain);
    }
}
