package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.*;

/**
 * Encrypted binary data file vault backed by PostgreSQL BYTEA.
 * Stores signing keys, signed license credentials, and point voucher files strictly as AES-256-GCM ciphertext,
 * leaving zero plaintext credential or key files on the host filesystem.
 */
@Service
public class EncryptedFileVaultService {

    private final EncryptedDataFileRepository fileRepo;
    private final DbEncryptionEngine encryptionEngine;
    private final TransactionTemplate txTemplate;

    public EncryptedFileVaultService(
            EncryptedDataFileRepository fileRepo,
            DbEncryptionEngine encryptionEngine,
            PlatformTransactionManager txManager
    ) {
        this.fileRepo = fileRepo;
        this.encryptionEngine = encryptionEngine;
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
        entity.setEncryptedBlob(cipherBlob);
        entity.setUpdatedAt(now);
        return fileRepo.save(entity);
    }

    @Transactional(readOnly = true)
    public Optional<byte[]> loadDecryptedBytes(String fileId) {
        return fileRepo.findById(fileId)
                .map(f -> encryptionEngine.decryptBytes(f.getEncryptedBlob()));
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
            m.put("downloadable", !"signing_key".equals(f.fileCategory()));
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

    public int reEncryptAllVaultFiles() {
        String now = Instant.now().toString();
        int count = 0;
        int pageNum = 0;
        final int pageSize = 100;
        while (true) {
            final int currentPage = pageNum;
            Integer batchCount = txTemplate.execute(status -> {
                Page<EncryptedDataFile> page = fileRepo.findAll(PageRequest.of(currentPage, pageSize));
                int processed = 0;
                for (EncryptedDataFile f : page.getContent()) {
                    byte[] plain = encryptionEngine.decryptBytes(f.getEncryptedBlob());
                    byte[] reEncrypted = encryptionEngine.encryptBytes(plain);
                    f.setEncryptedBlob(reEncrypted);
                    f.setEncryptedBytes(reEncrypted.length);
                    f.setKeyVersion(encryptionEngine.getActiveKeyVersion());
                    f.setFileName(f.getFileName()); // trigger JPA field re-encryption
                    f.setUpdatedAt(now);
                    fileRepo.save(f);
                    processed++;
                }
                fileRepo.flush();
                return page.hasNext() ? processed : -processed - 1;
            });
            if (batchCount == null) break;
            if (batchCount < 0) {
                count += (-batchCount - 1);
                break;
            }
            count += batchCount;
            pageNum++;
        }
        return count;
    }
}
