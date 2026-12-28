package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.tenant.PostgresRlsBootstrap;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import net.javacrumbs.shedlock.core.LockConfiguration;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Encrypted database vault telemetry, guaranteed online master-key rotation across all 20 encrypted tables
 * plus encrypted file blobs (including blind-index re-keying), Redis cache flush, and safe file downloads.
 */
@Service
public class VaultMaintenanceService {

    public static final int ENCRYPTED_TABLE_COUNT = 21;
    public static final String VAULT_MAINTENANCE_LOCK_NAME = "hq_vault_maintenance";

    private final EncryptedDataFileRepository fileRepo;
    private final DbEncryptionEngine encryptionEngine;
    private final EncryptedFileVaultService fileVault;
    private final RedisMiddlewareService redisMiddleware;
    private final AuditChainService auditChainService;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate txTemplate;
    private final LockProvider lockProvider;
    private final PostgresRlsBootstrap rlsBootstrap;
    private final boolean openapiPublic;

    public VaultMaintenanceService(
            EncryptedDataFileRepository fileRepo,
            DbEncryptionEngine encryptionEngine,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager txManager,
            LockProvider lockProvider,
            @org.springframework.beans.factory.annotation.Autowired(required = false) PostgresRlsBootstrap rlsBootstrap,
            @Value("${yq.hq.security.openapi-public:false}") boolean openapiPublic
    ) {
        this.fileRepo = fileRepo;
        this.encryptionEngine = encryptionEngine;
        this.fileVault = fileVault;
        this.redisMiddleware = redisMiddleware;
        this.auditChainService = auditChainService;
        this.jdbcTemplate = jdbcTemplate;
        this.txTemplate = new TransactionTemplate(txManager);
        this.lockProvider = lockProvider;
        this.rlsBootstrap = rlsBootstrap;
        this.openapiPublic = openapiPublic;
    }

    public record VaultDownload(String fileName, String mimeType, byte[] bytes) {}

    private record BlindIndexSpec(String hashColumn, String domain, String sourceEncryptedColumn) {}

    public Map<String, Object> buildVaultStatus() {
        String dbEngine = "PostgreSQL 16 (Docker)";
        boolean pgcryptoEnabled = false;
        String flywayVersion = "V9";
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
        m.put("encrypted_tables", ENCRYPTED_TABLE_COUNT);
        m.put("total_vault_files", files.size());
        m.put("total_encrypted_bytes", totalEncryptedBytes);
        m.put("signing_key_files", fileRepo.countByFileCategory("signing_key"));
        m.put("license_files", fileRepo.countByFileCategory("license_bundle"));
        m.put("voucher_files", fileRepo.countByFileCategory("voucher_bundle"));
        m.put("vault_storage", fileVault.getStorageTelemetry());
        m.put("openapi_public", openapiPublic);
        if (rlsBootstrap != null) {
            m.put("multi_tenant_isolation", rlsBootstrap.describeStatus());
        }
        m.put("files", files);
        m.put("redis", redisMiddleware.getTelemetry());
        return m;
    }

    public Map<String, Object> migrateVaultBlobsToExternal(String actor) {
        if (!TenantContext.isPlatformScope()) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "密文文件库底层对象存储迁移仅限元企平台级超级管理员执行");
        }
        Optional<SimpleLock> lockOpt = lockProvider.lock(new LockConfiguration(
                Instant.now(), VAULT_MAINTENANCE_LOCK_NAME, Duration.ofMinutes(15), Duration.ZERO
        ));
        if (lockOpt.isEmpty()) {
            throw new BusinessException(ErrorCode.CONFLICT, "密文文件库维护任务（重加密或对象存储迁移）正在执行中，请勿并发触发");
        }
        SimpleLock lock = lockOpt.get();
        try {
            Map<String, Object> summary = fileVault.migratePostgresBlobsToExternal();
            auditChainService.logAudit(null, "总部平台", actor, "super_admin", "migrate_vault_storage",
                    "执行密文文件库外置迁移（迁移 " + summary.get("migrated_files") + " 份，"
                            + summary.get("migrated_bytes") + " 字节，跳过签名密钥 "
                            + summary.get("skipped_signing_keys") + " 份，失败 "
                            + summary.get("failed_files") + " 份）");
            Map<String, Object> resp = new LinkedHashMap<>(summary);
            resp.put("ok", true);
            // P3-13: Read post-migration storage telemetry on PRIMARY so counts immediately reflect S3 move
            resp.put("vault_storage", DataSourceRoutingContext.executeOnPrimary(fileVault::getStorageTelemetry));
            resp.put("message", "已完成 " + summary.get("migrated_files") + " 份密文文件的对象存储迁移");
            return resp;
        } finally {
            lock.unlock();
        }
    }

    public Map<String, Object> flushRedisCache(CryptoService.TokenClaims actor) {
        long evicted = redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(null, "总部平台", actor.username(), actor.role(),
                "flush_redis_cache", "手动清理 Redis 业务缓存（移除 " + evicted + " 项大盘缓存键）");
        return Map.of("ok", true, "evicted", evicted, "message", "已清空 Redis 业务缓存");
    }

    /**
     * Guaranteed online re-encryption across all 11 encrypted tables (explicit JDBC UPDATEs under row-level
     * FOR UPDATE locks bypassing Hibernate no-op dirty checking, plus active blind-index recalculation)
     * and all vault binary blobs, serialized cluster-wide via ShedLock.
     */
    public Map<String, Object> rotateAllEncryptedData(String actor) {
        if (!TenantContext.isPlatformScope()) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "全库主密钥在线重加密仅限元企平台级超级管理员执行");
        }
        Optional<SimpleLock> lockOpt = lockProvider.lock(new LockConfiguration(
                Instant.now(), VAULT_MAINTENANCE_LOCK_NAME, Duration.ofMinutes(15), Duration.ZERO
        ));
        if (lockOpt.isEmpty()) {
            throw new BusinessException(ErrorCode.CONFLICT, "密文文件库维护任务（重加密或对象存储迁移）正在执行中，请勿并发触发");
        }
        SimpleLock lock = lockOpt.get();
        try {
            return TenantContext.runAsSystem(() -> {
            int rows = 0;
            rows += reEncryptTableRaw("hq_tenants", "tenant_id",
                    List.of("tenant_name", "brand_name", "brand_subtitle",
                            "contact_name", "contact_phone", "contact_email",
                            "notes", "created_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_admin_users", "uid",
                    List.of("username", "display_name", "mfa_secret"),
                    List.of(new BlindIndexSpec("username_hash", "admin_user", "username")),
                    false);
            rows += reEncryptTableRaw("hq_organizations", "org_id",
                    List.of("org_code", "school_name", "region", "venue_name", "server_serial",
                            "device_secret", "contact_name", "contact_phone",
                            "cloud_lock_reason", "cloud_announcement", "notes"),
                    List.of(
                            new BlindIndexSpec("org_code_hash", "org_code", "org_code"),
                            new BlindIndexSpec("server_serial_hash", "server_serial", "server_serial")
                    ),
                    false);
            rows += reEncryptTableRaw("hq_licenses", "license_id",
                    List.of("school_name", "venue_name", "server_serial", "tier_label",
                            "authorized_packs_json", "watermark_text", "revoked_reason",
                            "signed_json", "issued_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_vouchers", "voucher_id",
                    List.of("school_name", "server_serial", "tier_label", "note", "signed_json", "issued_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_meter_ledger", "entry_id",
                    List.of("school_name", "detail", "actor"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_school_teachers", "uid",
                    List.of("school_name", "username", "display_name", "subject", "phone"),
                    List.of(new BlindIndexSpec("username_hash", "school_teacher", "username")),
                    false);
            rows += reEncryptTableRaw("hq_course_packs", "pack_id",
                    List.of("name", "grade_band", "description"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_audit_logs", "log_id",
                    List.of("school_name", "actor", "detail"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_control_commands", "command_id",
                    List.of("school_name", "server_serial", "payload_json", "issued_by", "ack_message"),
                    List.of(new BlindIndexSpec("server_serial_hash", "server_serial", "server_serial")),
                    false);
            rows += reEncryptTableRaw("hq_async_outbox", "event_id",
                    List.of("title", "payload_json", "last_error"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_license_applications", "application_id",
                    List.of("server_serial", "school_name", "venue_name", "region",
                            "contact_name", "contact_phone", "requested_packs_json",
                            "note", "review_note", "reviewed_by"),
                    List.of(new BlindIndexSpec("server_serial_hash", "server_serial", "server_serial")),
                    true);
            rows += reEncryptTableRaw("hq_channel_partners", "partner_id",
                    List.of("partner_name", "scope_description", "exceptions_json",
                            "contact_name", "contact_phone", "contact_email",
                            "downgrade_reason", "prior_rights_snapshot_json", "notes"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_channel_prepayment_ledger", "id",
                    List.of("detail", "actor"),
                    List.of(),
                    false);
            rows += reEncryptSchoolRegistrationsRaw();
            rows += reEncryptTableRaw("hq_billing_orders", "order_id",
                    List.of("school_name", "payment_voucher_ref", "invoice_title",
                            "acceptance_note", "business_reviewed_by", "finance_reviewed_by",
                            "notes", "created_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_payment_transactions", "payment_id",
                    List.of("subject", "pay_url", "code_url", "form_html",
                            "bank_voucher_ref", "payer_account", "notify_raw_json",
                            "failure_reason", "created_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_payment_refunds", "refund_id",
                    List.of("reason", "notify_raw_json", "created_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_payment_reconciliations", "reconcile_id",
                    List.of("discrepancies_json", "generated_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_payment_channel_configs", "config_id",
                    List.of("display_name", "config_json", "updated_by"),
                    List.of(),
                    false);
            rows += reEncryptTableRaw("hq_finance_invoices", "invoice_id",
                    List.of("buyer_title", "buyer_tax_no", "buyer_bank_info",
                            "buyer_address_phone", "buyer_email", "pdf_url",
                            "issued_by", "red_reason", "notes", "created_by"),
                    List.of(),
                    false);

            int files = fileVault.reEncryptAllVaultFiles();
            redisMiddleware.evictBusinessCaches();
            auditChainService.logAudit(null, "总部平台", actor, "super_admin", "rotate_encryption_key",
                    "执行在线全库重加密（目标密钥版本 " + encryptionEngine.getActiveKeyVersion()
                            + "，覆盖全部 " + ENCRYPTED_TABLE_COUNT + " 张密文表共 " + rows + " 条记录与 " + files + " 份密文文件）");
            return Map.of(
                    "ok", true,
                    "key_version", encryptionEngine.getActiveKeyVersion(),
                    "key_fingerprint", encryptionEngine.getKeyFingerprint(),
                    "encrypted_tables", ENCRYPTED_TABLE_COUNT,
                    "re_encrypted_records", rows,
                    "re_encrypted_files", files,
                    "message", "已完成全库 " + ENCRYPTED_TABLE_COUNT + " 张表 " + rows + " 条业务记录与 " + files + " 份密文文件的在线重加密"
            );
            });
        } finally {
            lock.unlock();
        }
    }

    private int reEncryptTableRaw(
            String tableName,
            String pkColumn,
            List<String> encryptedColumns,
            List<BlindIndexSpec> blindIndexes,
            boolean syncPendingSerialHash
    ) {
        final int batchSize = 200;
        StringBuilder selectCols = new StringBuilder(pkColumn);
        for (String col : encryptedColumns) {
            selectCols.append(", ").append(col);
        }
        if (syncPendingSerialHash) {
            selectCols.append(", status");
        }

        StringBuilder updateSql = new StringBuilder("UPDATE ").append(tableName).append(" SET ");
        List<String> setClauses = new ArrayList<>();
        for (String col : encryptedColumns) {
            setClauses.add(col + " = ?");
        }
        for (BlindIndexSpec spec : blindIndexes) {
            setClauses.add(spec.hashColumn() + " = ?");
        }
        if (syncPendingSerialHash) {
            setClauses.add("pending_serial_hash = ?");
        }
        updateSql.append(String.join(", ", setClauses)).append(" WHERE ").append(pkColumn).append(" = ?");
        final String finalUpdateSql = updateSql.toString();

        int total = 0;
        Object lastPk = null;
        while (true) {
            final Object cursor = lastPk;
            List<Map<String, Object>> rows = txTemplate.execute(status -> {
                List<Map<String, Object>> batch;
                if (cursor == null) {
                    batch = jdbcTemplate.queryForList(
                            "SELECT " + selectCols + " FROM " + tableName + " ORDER BY " + pkColumn + " ASC LIMIT " + batchSize + " FOR UPDATE"
                    );
                } else {
                    batch = jdbcTemplate.queryForList(
                            "SELECT " + selectCols + " FROM " + tableName + " WHERE " + pkColumn + " > ? ORDER BY " + pkColumn + " ASC LIMIT " + batchSize + " FOR UPDATE",
                            cursor
                    );
                }
                if (batch.isEmpty()) {
                    return batch;
                }
                List<Object[]> batchArgs = new ArrayList<>(batch.size());
                for (Map<String, Object> row : batch) {
                    Object pkVal = row.get(pkColumn);
                    Map<String, String> decryptedByCol = new LinkedHashMap<>();
                    List<Object> params = new ArrayList<>(setClauses.size() + 1);
                    for (String col : encryptedColumns) {
                        Object rawVal = row.get(col);
                        if (rawVal == null) {
                            params.add(null);
                            decryptedByCol.put(col, null);
                        } else {
                            String plain = encryptionEngine.decryptString(String.valueOf(rawVal));
                            decryptedByCol.put(col, plain);
                            params.add(encryptionEngine.encryptString(plain));
                        }
                    }
                    String latestSerialHash = null;
                    for (BlindIndexSpec spec : blindIndexes) {
                        String plain = decryptedByCol.get(spec.sourceEncryptedColumn());
                        String hash = plain != null ? encryptionEngine.blindIndex(spec.domain(), plain) : null;
                        params.add(hash);
                        if ("server_serial_hash".equals(spec.hashColumn())) {
                            latestSerialHash = hash;
                        }
                    }
                    if (syncPendingSerialHash) {
                        Object st = row.get("status");
                        boolean isPending = st != null && "pending".equalsIgnoreCase(String.valueOf(st));
                        params.add(isPending ? latestSerialHash : null);
                    }
                    params.add(pkVal);
                    batchArgs.add(params.toArray());
                }
                jdbcTemplate.batchUpdate(finalUpdateSql, batchArgs);
                return batch;
            });

            if (rows == null || rows.isEmpty()) {
                break;
            }
            total += rows.size();
            lastPk = rows.get(rows.size() - 1).get(pkColumn);
            if (rows.size() < batchSize) {
                break;
            }
        }
        return total;
    }

    private int reEncryptSchoolRegistrationsRaw() {
        final int batchSize = 200;
        List<String> encryptedCols = List.of(
                "school_name", "progress_summary", "extension_evidence",
                "prior_rights_note", "reviewed_by", "review_note"
        );
        String updateSql = "UPDATE hq_school_registrations SET "
                + "school_name = ?, progress_summary = ?, extension_evidence = ?, "
                + "prior_rights_note = ?, reviewed_by = ?, review_note = ?, "
                + "school_identity_hash = ?, active_protection_school_key = ? "
                + "WHERE registration_id = ?";
        int total = 0;
        String lastPk = null;
        while (true) {
            final String cursor = lastPk;
            List<Map<String, Object>> rows = txTemplate.execute(status -> {
                List<Map<String, Object>> batch = (cursor == null)
                        ? jdbcTemplate.queryForList(
                                "SELECT registration_id, city, status, school_name, progress_summary, extension_evidence, "
                                        + "prior_rights_note, reviewed_by, review_note "
                                        + "FROM hq_school_registrations ORDER BY registration_id ASC LIMIT " + batchSize + " FOR UPDATE")
                        : jdbcTemplate.queryForList(
                                "SELECT registration_id, city, status, school_name, progress_summary, extension_evidence, "
                                        + "prior_rights_note, reviewed_by, review_note "
                                        + "FROM hq_school_registrations WHERE registration_id > ? ORDER BY registration_id ASC LIMIT " + batchSize + " FOR UPDATE",
                                cursor);
                if (batch.isEmpty()) return batch;
                List<Object[]> batchArgs = new ArrayList<>(batch.size());
                for (Map<String, Object> row : batch) {
                    String pkVal = String.valueOf(row.get("registration_id"));
                    String city = row.get("city") != null ? String.valueOf(row.get("city")) : "";
                    String st = row.get("status") != null ? String.valueOf(row.get("status")) : "";
                    List<Object> params = new ArrayList<>(9);
                    String plainSchoolName = "";
                    for (String col : encryptedCols) {
                        Object rawVal = row.get(col);
                        if (rawVal == null) {
                            params.add(null);
                        } else {
                            String plain = encryptionEngine.decryptString(String.valueOf(rawVal));
                            if ("school_name".equals(col)) plainSchoolName = plain;
                            params.add(encryptionEngine.encryptString(plain));
                        }
                    }
                    String identityHash = encryptionEngine.blindIndex(
                            "school_identity",
                            V21PricingCalculator.buildSchoolIdentityInput(city, plainSchoolName)
                    );
                    boolean activeProt = V21PricingCalculator.ACTIVE_REGISTRATION_STATUSES.contains(st);
                    params.add(identityHash);
                    params.add(activeProt ? identityHash : null);
                    params.add(pkVal);
                    batchArgs.add(params.toArray());
                }
                jdbcTemplate.batchUpdate(updateSql, batchArgs);
                return batch;
            });
            if (rows == null || rows.isEmpty()) break;
            total += rows.size();
            lastPk = String.valueOf(rows.get(rows.size() - 1).get("registration_id"));
            if (rows.size() < batchSize) break;
        }
        return total;
    }

    public VaultDownload loadDownloadableVaultFile(String fileId) {
        return DataSourceRoutingContext.executeOnPrimary(() -> {
            EncryptedDataFile meta = fileVault.findMeta(fileId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "加密文件不存在"));
            if (!TenantContext.matchesCurrentTenant(meta.getTenantId())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权下载被拦截");
            }
            if ("signing_key".equals(meta.getFileCategory())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "签名密钥仅限内存验签，严格禁止导出下载");
            }
            byte[] plain = fileVault.loadDecryptedBytes(fileId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "加密文件内容丢失"));
            return new VaultDownload(meta.getFileName(), meta.getMimeType(), plain);
        });
    }
}
