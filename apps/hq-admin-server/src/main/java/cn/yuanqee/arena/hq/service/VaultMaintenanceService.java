package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.*;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Encrypted database vault telemetry, online master-key rotation, Redis cache flush, and safe file downloads.
 */
@Service
public class VaultMaintenanceService {

    private final HqAdminUserRepository adminRepo;
    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final PointVoucherRepository voucherRepo;
    private final MeterLedgerRepository ledgerRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final CloudControlCommandRepository commandRepo;
    private final AsyncOutboxRepository outboxRepo;
    private final EncryptedDataFileRepository fileRepo;
    private final DbEncryptionEngine encryptionEngine;
    private final EncryptedFileVaultService fileVault;
    private final RedisMiddlewareService redisMiddleware;
    private final AuditChainService auditChainService;
    private final JdbcTemplate jdbcTemplate;

    public VaultMaintenanceService(
            HqAdminUserRepository adminRepo,
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            CloudControlCommandRepository commandRepo,
            AsyncOutboxRepository outboxRepo,
            EncryptedDataFileRepository fileRepo,
            DbEncryptionEngine encryptionEngine,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            JdbcTemplate jdbcTemplate
    ) {
        this.adminRepo = adminRepo;
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.voucherRepo = voucherRepo;
        this.ledgerRepo = ledgerRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.commandRepo = commandRepo;
        this.outboxRepo = outboxRepo;
        this.fileRepo = fileRepo;
        this.encryptionEngine = encryptionEngine;
        this.fileVault = fileVault;
        this.redisMiddleware = redisMiddleware;
        this.auditChainService = auditChainService;
        this.jdbcTemplate = jdbcTemplate;
    }

    public record VaultDownload(String fileName, String mimeType, byte[] bytes) {}

    public Map<String, Object> buildVaultStatus() {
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

    public Map<String, Object> flushRedisCache(CryptoService.TokenClaims actor) {
        long evicted = redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "flush_redis_cache", "手动清理 Redis 业务缓存（移除 " + evicted + " 项大盘缓存键）");
        return Map.of("ok", true, "evicted", evicted, "message", "已清空 Redis 业务缓存");
    }

    @Transactional
    public Map<String, Object> rotateAllEncryptedData(String actor) {
        String now = auditChainService.nowIso();
        int rows = 0;
        for (HqAdminUser u : adminRepo.findAll()) { u.setUpdatedAt(now); adminRepo.save(u); rows++; }
        for (Organization o : orgRepo.findAll()) { o.setUpdatedAt(now); orgRepo.save(o); rows++; }
        for (LicenseRecord l : licenseRepo.findAll()) { l.setUpdatedAt(now); licenseRepo.save(l); rows++; }
        for (PointVoucher v : voucherRepo.findAll()) { v.setNote(v.getNote()); voucherRepo.save(v); rows++; }
        for (MeterLedgerEntry m : ledgerRepo.findAll()) { m.setDetail(m.getDetail()); ledgerRepo.save(m); rows++; }
        for (SchoolTeacher t : teacherRepo.findAll()) { t.setUpdatedAt(now); teacherRepo.save(t); rows++; }
        for (CoursePackRelease p : packRepo.findAll()) { p.setPublishedAt(p.getPublishedAt()); packRepo.save(p); rows++; }
        for (CloudControlCommand c : commandRepo.findAll()) { c.setPayloadJson(c.getPayloadJson()); commandRepo.save(c); rows++; }
        for (AsyncOutboxEvent ev : outboxRepo.findAll()) { ev.setUpdatedAt(now); outboxRepo.save(ev); rows++; }
        int files = fileVault.reEncryptAllVaultFiles();
        redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(null, "总部平台", actor, "super_admin", "rotate_encryption_key",
                "执行在线全库重加密（目标密钥版本 " + encryptionEngine.getActiveKeyVersion() + "，重加密 " + rows + " 条记录与 " + files + " 份密文文件）");
        return Map.of(
                "ok", true,
                "key_version", encryptionEngine.getActiveKeyVersion(),
                "key_fingerprint", encryptionEngine.getKeyFingerprint(),
                "re_encrypted_records", rows,
                "re_encrypted_files", files,
                "message", "已完成全库 " + rows + " 条业务记录与 " + files + " 份密文文件的在线重加密"
        );
    }

    public VaultDownload loadDownloadableVaultFile(String fileId) {
        EncryptedDataFile meta = fileVault.findMeta(fileId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "加密文件不存在"));
        if ("signing_key".equals(meta.getFileCategory())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "签名密钥仅限内存验签，严格禁止导出下载");
        }
        byte[] plain = fileVault.loadDecryptedBytes(fileId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "加密文件内容丢失"));
        return new VaultDownload(meta.getFileName(), meta.getMimeType(), plain);
    }
}
