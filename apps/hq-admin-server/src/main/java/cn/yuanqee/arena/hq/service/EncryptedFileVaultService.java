package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.storage.S3VaultBlobStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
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
        byte[] cipherBlob = encryptionEngine.encryptBytes(plaintextBytes);
        EncryptedDataFile entity = fileRepo.findById(fileId).orElseGet(() -> {
            EncryptedDataFile f = new EncryptedDataFile();
            f.setFileId(fileId);
            f.setCreatedAt(now);
            return f;
        });
        entity.setFileCategory(category);
        entity.setOrgId(orgId);
        entity.setRefId(refId);
        entity.setFileName(fileName);
        entity.setMimeType(mimeType);
        entity.setPlaintextBytes(plaintextBytes.length);
        entity.setEncryptedBytes(cipherBlob.length);
        entity.setSha256Hex(DbEncryptionEngine.sha256Hex(plaintextBytes));
        entity.setCipherAlgo("AES-256-GCM");
        entity.setKeyVersion(encryptionEngine.getActiveKeyVersion());

        boolean offloadToS3 = !CATEGORY_SIGNING_KEY.equals(category) && s3BlobStore.isAvailable();
        if (offloadToS3) {
            try {
                String objectKey = s3BlobStore.putCiphertext(fileId, category, orgId, cipherBlob);
                entity.setStorageBackend(BACKEND_S3);
                entity.setStorageObjectKey(objectKey);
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
        return fileRepo.save(entity);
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
        long skippedSigningKeys = fileRepo.countByFileCategory(CATEGORY_SIGNING_KEY);
        List<String> candidateIds = txTemplate.execute(status ->
                fileRepo.findByStorageBackendAndFileCategoryNot(BACKEND_POSTGRES, CATEGORY_SIGNING_KEY)
                        .stream()
                        .map(EncryptedDataFile::getFileId)
                        .toList()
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
            Map<String, Object> batchResult = txTemplate.execute(status -> {
                int mFiles = 0;
                long mBytes = 0L;
                int fFiles = 0;
                List<String> errs = new ArrayList<>();
                for (String id : chunk) {
                    EncryptedDataFile entity = fileRepo.findById(id).orElse(null);
                    if (entity == null || !BACKEND_POSTGRES.equals(entity.getStorageBackend())
                            || CATEGORY_SIGNING_KEY.equals(entity.getFileCategory())) {
                        continue;
                    }
                    try {
                        byte[] cipherBlob = entity.getEncryptedBlob();
                        if (cipherBlob == null || cipherBlob.length == 0) {
                            continue;
                        }
                        String objectKey = s3BlobStore.putCiphertext(
                                entity.getFileId(), entity.getFileCategory(), entity.getOrgId(), cipherBlob
                        );
                        entity.setStorageBackend(BACKEND_S3);
                        entity.setStorageObjectKey(objectKey);
                        entity.setEncryptedBlob(EMPTY_BYTES);
                        entity.setUpdatedAt(now);
                        fileRepo.save(entity);
                        mFiles++;
                        mBytes += cipherBlob.length;
                    } catch (Exception e) {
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
     */
    public int reEncryptAllVaultFiles() {
        String now = Instant.now().toString();
        int count = 0;
        String lastFileId = null;
        final int pageSize = 100;
        while (true) {
            final String cursor = lastFileId;
            List<String> processedIds = txTemplate.execute(status -> {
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
                        String key = (f.getStorageObjectKey() != null && !f.getStorageObjectKey().isBlank())
                                ? f.getStorageObjectKey()
                                : s3BlobStore.buildObjectKey(f.getFileId(), f.getFileCategory(), f.getOrgId());
                        s3BlobStore.putCiphertextAtKey(key, reEncrypted);
                        f.setStorageObjectKey(key);
                        f.setEncryptedBlob(EMPTY_BYTES);
                    } else {
                        f.setStorageBackend(BACKEND_POSTGRES);
                        f.setStorageObjectKey(null);
                        f.setEncryptedBlob(reEncrypted);
                    }

                    f.setEncryptedBytes(reEncrypted.length);
                    f.setKeyVersion(encryptionEngine.getActiveKeyVersion());
                    f.setFileName(f.getFileName());
                    f.setUpdatedAt(now);
                    fileRepo.save(f);
                    ids.add(f.getFileId());
                }
                fileRepo.flush();
                return ids;
            });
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
}
