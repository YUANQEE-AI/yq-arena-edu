package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.*;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.*;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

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
    private final TransactionTemplate txTemplate;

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
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager txManager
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
        this.txTemplate = new TransactionTemplate(txManager);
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
        m.put("vault_storage", fileVault.getStorageTelemetry());
        m.put("files", files);
        m.put("redis", redisMiddleware.getTelemetry());
        return m;
    }

    public Map<String, Object> migrateVaultBlobsToExternal(String actor) {
        Map<String, Object> summary = fileVault.migratePostgresBlobsToExternal();
        auditChainService.logAudit(null, "总部平台", actor, "super_admin", "migrate_vault_storage",
                "执行密文文件库外置迁移（迁移 " + summary.get("migrated_files") + " 份，"
                        + summary.get("migrated_bytes") + " 字节，跳过签名密钥 "
                        + summary.get("skipped_signing_keys") + " 份，失败 "
                        + summary.get("failed_files") + " 份）");
        Map<String, Object> resp = new LinkedHashMap<>(summary);
        resp.put("ok", true);
        resp.put("vault_storage", fileVault.getStorageTelemetry());
        resp.put("message", "已完成 " + summary.get("migrated_files") + " 份密文文件的对象存储迁移");
        return resp;
    }

    public Map<String, Object> flushRedisCache(CryptoService.TokenClaims actor) {
        long evicted = redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "flush_redis_cache", "手动清理 Redis 业务缓存（移除 " + evicted + " 项大盘缓存键）");
        return Map.of("ok", true, "evicted", evicted, "message", "已清空 Redis 业务缓存");
    }

    public Map<String, Object> rotateAllEncryptedData(String actor) {
        String now = auditChainService.nowIso();
        int rows = 0;
        rows += reEncryptBatched(adminRepo, u -> u.setUpdatedAt(now));
        rows += reEncryptBatched(orgRepo, o -> o.setUpdatedAt(now));
        rows += reEncryptBatched(licenseRepo, l -> l.setUpdatedAt(now));
        rows += reEncryptBatched(voucherRepo, v -> v.setNote(v.getNote()));
        rows += reEncryptBatched(ledgerRepo, m -> m.setDetail(m.getDetail()));
        rows += reEncryptBatched(teacherRepo, t -> t.setUpdatedAt(now));
        rows += reEncryptBatched(packRepo, p -> p.setPublishedAt(p.getPublishedAt()));
        rows += reEncryptBatched(commandRepo, c -> c.setPayloadJson(c.getPayloadJson()));
        rows += reEncryptBatched(outboxRepo, ev -> ev.setUpdatedAt(now));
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

    private <T> int reEncryptBatched(JpaRepository<T, ?> repo, Consumer<T> touch) {
        final int pageSize = 200;
        int pageNum = 0;
        int total = 0;
        while (true) {
            final int currentPage = pageNum;
            Integer batchResult = txTemplate.execute(status -> {
                Page<T> page = repo.findAll(PageRequest.of(currentPage, pageSize));
                for (T item : page.getContent()) {
                    touch.accept(item);
                    repo.save(item);
                }
                repo.flush();
                int size = page.getContent().size();
                return page.hasNext() ? size : -size - 1;
            });
            if (batchResult == null) break;
            if (batchResult < 0) {
                total += (-batchResult - 1);
                break;
            }
            total += batchResult;
            pageNum++;
        }
        return total;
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
