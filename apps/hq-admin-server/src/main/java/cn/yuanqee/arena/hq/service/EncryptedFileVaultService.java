package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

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

    public EncryptedFileVaultService(
            EncryptedDataFileRepository fileRepo,
            DbEncryptionEngine encryptionEngine
    ) {
        this.fileRepo = fileRepo;
        this.encryptionEngine = encryptionEngine;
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
        return fileRepo.findAllByOrderByUpdatedAtDesc().stream().map(f -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("file_id", f.getFileId());
            m.put("file_category", f.getFileCategory());
            m.put("org_id", f.getOrgId());
            m.put("ref_id", f.getRefId());
            m.put("file_name", f.getFileName());
            m.put("mime_type", f.getMimeType());
            m.put("plaintext_bytes", f.getPlaintextBytes());
            m.put("encrypted_bytes", f.getEncryptedBytes());
            m.put("sha256_hex", f.getSha256Hex());
            m.put("cipher_algo", f.getCipherAlgo());
            m.put("key_version", f.getKeyVersion());
            m.put("downloadable", !"signing_key".equals(f.getFileCategory()));
            m.put("created_at", f.getCreatedAt());
            m.put("updated_at", f.getUpdatedAt());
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

    @Transactional
    public int reEncryptAllVaultFiles() {
        String now = Instant.now().toString();
        int count = 0;
        for (EncryptedDataFile f : fileRepo.findAll()) {
            byte[] plain = encryptionEngine.decryptBytes(f.getEncryptedBlob());
            byte[] reEncrypted = encryptionEngine.encryptBytes(plain);
            f.setEncryptedBlob(reEncrypted);
            f.setEncryptedBytes(reEncrypted.length);
            f.setKeyVersion(encryptionEngine.getActiveKeyVersion());
            f.setFileName(f.getFileName()); // trigger JPA field re-encryption
            f.setUpdatedAt(now);
            fileRepo.save(f);
            count++;
        }
        return count;
    }
}
