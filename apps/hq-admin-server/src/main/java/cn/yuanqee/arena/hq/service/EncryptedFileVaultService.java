package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.storage.S3VaultBlobStore;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.*;

/**
 * Encrypted binary data file vault supporting both PostgreSQL BYTEA and external S3-compatible
 * object storage (MinIO / Aliyun OSS / RustFS / AWS S3).
 * - Signing keys (category='signing_key') are ALWAYS kept inside PostgreSQL BYTEA for zero external boot dependency.
 * - All payloads are strictly encrypted with AES-256-GCM before leaving memory; zero plaintext files touch disk or S3.
 */
@Service
public class EncryptedFileVaultService {

    private static final Logger log = LoggerFactory.getLogger(EncryptedFileVaultService.class);
    private static final String BACKEND_POSTGRES = "postgres";
    private static final String BACKEND_S3 = "s3";
    private static final String CATEGORY_SIGNING_KEY = "signing_key";
    private static final byte[] EMPTY_BYTES = new byte[0];

    private final EncryptedDataFileRepository fileRepo;
    private final DbEncryptionEngine encryptionEngine;
    private final S3VaultBlobStore s3BlobStore;
    private final TransactionTemplate txTemplate;

    public EncryptedFileVaultService(
            EncryptedDataFileRepository fileRepo,
            DbEncryptionEngine encryptionEngine,
            S3VaultBlobStore s3BlobStore,
            PlatformTransactionManager txManager
    ) {
        this.fileRepo = fileRepo;
        this.encryptionEngine = encryptionEngine;
        this.s3BlobStore = s3BlobStore;
        this.txTemplate = new TransactionTemplate(txManager);
    }

    @Transactional
    public EncryptedDataFile storeEncryptedFile(
            String fileId,
            String category,
            String orgId,
            String refId,
            String fileName,
            String mimeType,
            byte[] plaintextBytes
    ) {
        String now = Instant.now().toString();
        String keyVersion = encryptionEngine.getActiveKeyVersion();
        byte[] cipherBlob = encryptionEngine.encryptBytes(plaintextBytes);
        EncryptedDataFile entity = fileRepo.findByIdForUpdate(fileId).orElseGet(() -> {
            EncryptedDataFile f = new EncryptedDataFile();
            f.setFileId(fileId);
            f.setCreatedAt(now);
            return f;
        });
        String oldKey = (BACKEND_S3.equals(entity.getStorageBackend())
                && entity.getStorageObjectKey() != null
                && !entity.getStorageObjectKey().isBlank())
                ? entity.getStorageObjectKey()
                : null;

        entity.setFileCategory(category);
        if (CATEGORY_SIGNING_KEY.equals(category)) {
            entity.setTenantId(TenantContext.DEFAULT_TENANT_ID);
        } else if (entity.getTenantId() == null || entity.getTenantId().isBlank()) {
            entity.setTenantId(TenantContext.currentWriteTenantId());
        }
        entity.setOrgId(orgId);
        entity.setRefId(refId);
        entity.setFileName(fileName);
        entity.setMimeType(mimeType);
        entity.setPlaintextBytes(plaintextBytes.length);
        entity.setEncryptedBytes(cipherBlob.length);
        entity.setSha256Hex(DbEncryptionEngine.sha256Hex(plaintextBytes));
        entity.setCipherAlgo("AES-256-GCM");
        entity.setKeyVersion(keyVersion);

        String newKey = null;
        boolean offloadToS3 = !CATEGORY_SIGNING_KEY.equals(category) && s3BlobStore.isAvailable();
        if (offloadToS3) {
            try {
                String baseKey = stripVersionSuffix(s3BlobStore.buildObjectKey(fileId, category, orgId));
                String candidateKey = buildVersionedKey(baseKey, keyVersion, oldKey);
                s3BlobStore.putCiphertextAtKey(candidateKey, cipherBlob);
                newKey = candidateKey;
                entity.setStorageBackend(BACKEND_S3);
                entity.setStorageObjectKey(newKey);
                entity.setEncryptedBlob(EMPTY_BYTES);
            } catch (Exception e) {
                if (s3BlobStore.isFallbackToPostgresOnError()) {
                    s3BlobStore.recordFallback();
                    log.warn("S3 vault write failed for '{}', falling back to PostgreSQL BYTEA: {}", fileId, e.getMessage());
                    entity.setStorageBackend(BACKEND_POSTGRES);
                    entity.setStorageObjectKey(null);
                    entity.setEncryptedBlob(cipherBlob);
                } else {
                    throw e;
                }
            }
        } else {
            entity.setStorageBackend(BACKEND_POSTGRES);
            entity.setStorageObjectKey(null);
            entity.setEncryptedBlob(cipherBlob);
        }

        entity.setUpdatedAt(now);
        final String keyToDeleteOnCommit = (oldKey != null && !oldKey.equals(newKey)) ? oldKey : null;
        final String keyToDeleteOnRollback = (newKey != null && !newKey.equals(oldKey)) ? newKey : null;
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            if (keyToDeleteOnCommit != null || keyToDeleteOnRollback != null) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        if (keyToDeleteOnCommit != null) {
                            s3BlobStore.deleteCiphertext(keyToDeleteOnCommit);
                        }
                    }

                    @Override
                    public void afterCompletion(int status) {
                        if (status == STATUS_ROLLED_BACK && keyToDeleteOnRollback != null) {
                            s3BlobStore.deleteCiphertext(keyToDeleteOnRollback);
                        }
                    }
                });
            }
            return fileRepo.save(entity);
        }

        try {
            EncryptedDataFile saved = fileRepo.save(entity);
            if (keyToDeleteOnCommit != null) {
                s3BlobStore.deleteCiphertext(keyToDeleteOnCommit);
            }
            return saved;
        } catch (RuntimeException ex) {
            if (keyToDeleteOnRollback != null) {
                s3BlobStore.deleteCiphertext(keyToDeleteOnRollback);
            }
            throw ex;
        }
    }

    @Transactional(readOnly = true)
    public Optional<byte[]> loadDecryptedBytes(String fileId) {
        return fileRepo.findById(fileId).map(f -> {
            byte[] cipherBytes = loadRawCipherBytes(f);
            return encryptionEngine.decryptBytes(cipherBytes);
        });
    }

    private byte[] loadRawCipherBytes(EncryptedDataFile f) {
        if (BACKEND_S3.equals(f.getStorageBackend())
                && f.getStorageObjectKey() != null
                && !f.getStorageObjectKey().isBlank()) {
            return s3BlobStore.getCiphertext(f.getStorageObjectKey());
        }
        return f.getEncryptedBlob();
    }

    @Transactional(readOnly = true)
    public Optional<EncryptedDataFile> findMeta(String fileId) {
        return fileRepo.findById(fileId);
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listFileSummaries() {
        return fileRepo.findAllSummariesOrderByUpdatedAtDesc().stream().map(f -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("file_id", f.fileId());
            m.put("file_category", f.fileCategory());
            m.put("org_id", f.orgId());
            m.put("ref_id", f.refId());
            m.put("file_name", f.fileName());
            m.put("mime_type", f.mimeType());
            m.put("plaintext_bytes", f.plaintextBytes());
            m.put("encrypted_bytes", f.encryptedBytes());
            m.put("sha256_hex", f.sha256Hex());
            m.put("cipher_algo", f.cipherAlgo());
            m.put("key_version", f.keyVersion());
            m.put("storage_backend", f.storageBackend());
            m.put("storage_object_key", f.storageObjectKey());
            m.put("downloadable", !CATEGORY_SIGNING_KEY.equals(f.fileCategory()));
            m.put("created_at", f.createdAt());
            m.put("updated_at", f.updatedAt());
            return m;
        }).toList();
    }

    public String getKeyFingerprint() {
        return encryptionEngine.getKeyFingerprint();
    }

    public String getActiveKeyVersion() {
        return encryptionEngine.getActiveKeyVersion();
    }

    public boolean hasPreviousKey() {
        return encryptionEngine.hasPreviousKey();
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getStorageTelemetry() {
        Map<String, Object> tel = new LinkedHashMap<>(s3BlobStore.getTelemetry());
        tel.put("postgres_file_count", fileRepo.countByStorageBackend(BACKEND_POSTGRES));
        tel.put("s3_file_count", fileRepo.countByStorageBackend(BACKEND_S3));
        return tel;
    }

    public Map<String, Object> migratePostgresBlobsToExternal() {
        if (!s3BlobStore.isAvailable()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "外部对象存储未启用，无法执行迁移");
        }
        String now = Instant.now().toString();
        long skippedSigningKeys = DataSourceRoutingContext.executeOnPrimary(
                () -> fileRepo.countByFileCategory(CATEGORY_SIGNING_KEY)
        );
        // P2-14: Fetch IDs only (never full entities with BYTEA blobs) to prevent heap OOM on large vaults
        List<String> candidateIds = txTemplate.execute(status ->
                fileRepo.findFileIdsByStorageBackendAndFileCategoryNot(BACKEND_POSTGRES, CATEGORY_SIGNING_KEY)
        );
        if (candidateIds == null) {
            candidateIds = List.of();
        }

        int migratedFiles = 0;
        long migratedBytes = 0L;
        int failedFiles = 0;
        List<String> errors = new ArrayList<>();

        final int batchSize = 50;
        for (int start = 0; start < candidateIds.size(); start += batchSize) {
            final List<String> chunk = candidateIds.subList(start, Math.min(start + batchSize, candidateIds.size()));
            List<String> writtenKeysInBatch = new ArrayList<>();
            Map<String, Object> batchResult;
            try {
                batchResult = txTemplate.execute(status -> {
                    int mFiles = 0;
                    long mBytes = 0L;
                    int fFiles = 0;
                    List<String> errs = new ArrayList<>();
                    for (String id : chunk) {
                        EncryptedDataFile entity = fileRepo.findByIdForUpdate(id).orElse(null);
                        if (entity == null || !BACKEND_POSTGRES.equals(entity.getStorageBackend())
                                || CATEGORY_SIGNING_KEY.equals(entity.getFileCategory())) {
                            continue;
                        }
                        String uploadedKey = null;
                        try {
                            byte[] cipherBlob = entity.getEncryptedBlob();
                            if (cipherBlob == null || cipherBlob.length == 0) {
                                continue;
                            }
                            String baseKey = stripVersionSuffix(
                                    s3BlobStore.buildObjectKey(entity.getFileId(), entity.getFileCategory(), entity.getOrgId())
                            );
                            String objectKey = buildVersionedKey(baseKey, entity.getKeyVersion(), null);
                            s3BlobStore.putCiphertextAtKey(objectKey, cipherBlob);
                            uploadedKey = objectKey;
                            writtenKeysInBatch.add(objectKey);
                            entity.setStorageBackend(BACKEND_S3);
                            entity.setStorageObjectKey(objectKey);
                            entity.setEncryptedBlob(EMPTY_BYTES);
                            entity.setUpdatedAt(now);
                            fileRepo.save(entity);
                            mFiles++;
                            mBytes += cipherBlob.length;
                        } catch (Exception e) {
                            if (uploadedKey != null) {
                                writtenKeysInBatch.remove(uploadedKey);
                                s3BlobStore.deleteCiphertext(uploadedKey);
                            }
                            fFiles++;
                            errs.add(entity.getFileId() + ": " + e.getMessage());
                        }
                    }
                    fileRepo.flush();
                    Map<String, Object> r = new HashMap<>();
                    r.put("migratedFiles", mFiles);
                    r.put("migratedBytes", mBytes);
                    r.put("failedFiles", fFiles);
                    r.put("errors", errs);
                    return r;
                });
            } catch (RuntimeException ex) {
                for (String orphanKey : writtenKeysInBatch) {
                    s3BlobStore.deleteCiphertext(orphanKey);
                }
                throw ex;
            }
            if (batchResult != null) {
                migratedFiles += (int) batchResult.get("migratedFiles");
                migratedBytes += (long) batchResult.get("migratedBytes");
                failedFiles += (int) batchResult.get("failedFiles");
                @SuppressWarnings("unchecked")
                List<String> batchErrors = (List<String>) batchResult.get("errors");
                errors.addAll(batchErrors);
            }
        }

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("migrated_files", migratedFiles);
        summary.put("migrated_bytes", migratedBytes);
        summary.put("skipped_signing_keys", skippedSigningKeys);
        summary.put("failed_files", failedFiles);
        summary.put("errors", errors);
        return summary;
    }

    /**
     * Keyset-paginated (file_id ASC + PESSIMISTIC_WRITE) re-encryption of all vault files,
     * eliminating PostgreSQL CTID heap-tuple movement skips during online key rotation.
     * For S3-backed files, writes re-encrypted ciphertext to a new versioned object key BEFORE DB commit,
     * and deletes old S3 objects ONLY after the DB transaction commits (cleaning up new keys on rollback)
     * so mid-batch failures never corrupt existing S3 ciphertext.
     */
    public int reEncryptAllVaultFiles() {
        String now = Instant.now().toString();
        String targetVersion = encryptionEngine.getActiveKeyVersion();
        int count = 0;
        String lastFileId = null;
        final int pageSize = 100;
        while (true) {
            final String cursor = lastFileId;
            List<String> oldKeysToDeleteAfterCommit = new ArrayList<>();
            List<String> newKeysWrittenInBatch = new ArrayList<>();
            List<String> processedIds;
            try {
                processedIds = txTemplate.execute(status -> {
                    List<EncryptedDataFile> batch = (cursor == null)
                            ? fileRepo.findFirstBatchOrderByFileIdAscForUpdate(PageRequest.of(0, pageSize))
                            : fileRepo.findNextBatchOrderByFileIdAscForUpdate(cursor, PageRequest.of(0, pageSize));
                    if (batch.isEmpty()) {
                        return List.of();
                    }
                    List<String> ids = new ArrayList<>(batch.size());
                    for (EncryptedDataFile f : batch) {
                        byte[] rawCipher = loadRawCipherBytes(f);
                        byte[] plain = encryptionEngine.decryptBytes(rawCipher);
                        byte[] reEncrypted = encryptionEngine.encryptBytes(plain);

                        if (BACKEND_S3.equals(f.getStorageBackend()) && s3BlobStore.isAvailable()) {
                            String oldKey = (f.getStorageObjectKey() != null && !f.getStorageObjectKey().isBlank())
                                    ? f.getStorageObjectKey()
                                    : null;
                            String baseKey = stripVersionSuffix(
                                    oldKey != null ? oldKey : s3BlobStore.buildObjectKey(f.getFileId(), f.getFileCategory(), f.getOrgId())
                            );
                            String newKey = buildVersionedKey(baseKey, targetVersion, oldKey);
                            s3BlobStore.putCiphertextAtKey(newKey, reEncrypted);
                            newKeysWrittenInBatch.add(newKey);
                            if (oldKey != null && !oldKey.equals(newKey)) {
                                oldKeysToDeleteAfterCommit.add(oldKey);
                            }
                            f.setStorageObjectKey(newKey);
                            f.setEncryptedBlob(EMPTY_BYTES);
                        } else {
                            f.setStorageBackend(BACKEND_POSTGRES);
                            f.setStorageObjectKey(null);
                            f.setEncryptedBlob(reEncrypted);
                        }

                        f.setEncryptedBytes(reEncrypted.length);
                        f.setKeyVersion(targetVersion);
                        f.setFileName(f.getFileName());
                        f.setUpdatedAt(now);
                        fileRepo.save(f);
                        ids.add(f.getFileId());
                    }
                    fileRepo.flush();
                    return ids;
                });
            } catch (RuntimeException ex) {
                // DB batch rolled back: remove newly written orphan objects while leaving original S3 keys intact
                for (String orphanKey : newKeysWrittenInBatch) {
                    s3BlobStore.deleteCiphertext(orphanKey);
                }
                throw ex;
            }

            // DB transaction committed safely: now delete superseded S3 objects
            for (String oldKey : oldKeysToDeleteAfterCommit) {
                s3BlobStore.deleteCiphertext(oldKey);
            }

            if (processedIds == null || processedIds.isEmpty()) {
                break;
            }
            count += processedIds.size();
            lastFileId = processedIds.get(processedIds.size() - 1);
            if (processedIds.size() < pageSize) {
                break;
            }
        }
        return count;
    }

    public static String stripVersionSuffix(String objectKey) {
        if (objectKey == null) return "";
        return objectKey.replaceFirst("\\.[vV][A-Za-z0-9_-]+(?:\\.[0-9a-f]{8})?$", "");
    }

    public static String buildVersionedKey(String baseKey, String targetVersion) {
        return buildVersionedKey(baseKey, targetVersion, null);
    }

    public static String buildVersionedKey(String baseKey, String targetVersion, String currentKey) {
        String safeVer = (targetVersion != null && !targetVersion.isBlank())
                ? targetVersion.trim().replaceAll("[^A-Za-z0-9_-]", "_")
                : "v1";
        String verTag;
        if (safeVer.startsWith("V")) {
            verTag = "v" + safeVer.substring(1);
        } else if (safeVer.startsWith("v")) {
            verTag = safeVer;
        } else {
            verTag = "v" + safeVer;
        }
        String candidate;
        do {
            candidate = baseKey + "." + verTag + "." + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        } while (candidate.equals(currentKey));
        return candidate;
    }
}
