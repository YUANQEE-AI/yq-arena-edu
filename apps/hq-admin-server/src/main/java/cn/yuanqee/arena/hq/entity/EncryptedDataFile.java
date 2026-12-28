package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_encrypted_files")
@EntityListeners(TenantEntityListener.class)
public class EncryptedDataFile implements TenantScopedEntity {

    @Id
    @Column(name = "file_id", length = 96)
    private String fileId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "file_category", nullable = false, length = 32)
    private String fileCategory; // signing_key | license_bundle | voucher_bundle | policy_snapshot

    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "ref_id", length = 96)
    private String refId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "file_name", nullable = false, columnDefinition = "TEXT")
    private String fileName;

    @Column(name = "mime_type", nullable = false, length = 64)
    private String mimeType = "application/octet-stream";

    @Column(name = "plaintext_bytes", nullable = false)
    private long plaintextBytes;

    @Column(name = "encrypted_bytes", nullable = false)
    private long encryptedBytes;

    @Column(name = "sha256_hex", nullable = false, length = 64)
    private String sha256Hex;

    @Column(name = "cipher_algo", nullable = false, length = 32)
    private String cipherAlgo = "AES-256-GCM";

    @Column(name = "key_version", nullable = false, length = 16)
    private String keyVersion = "v1";

    @Column(name = "storage_backend", nullable = false, length = 24)
    private String storageBackend = "postgres";

    @Column(name = "storage_object_key", length = 256)
    private String storageObjectKey;

    @Basic(fetch = FetchType.LAZY)
    @Column(name = "encrypted_blob", nullable = false, columnDefinition = "BYTEA")
    private byte[] encryptedBlob;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    public String getFileId() { return fileId; }
    public void setFileId(String fileId) { this.fileId = fileId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getFileCategory() { return fileCategory; }
    public void setFileCategory(String fileCategory) { this.fileCategory = fileCategory; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getRefId() { return refId; }
    public void setRefId(String refId) { this.refId = refId; }
    public String getFileName() { return fileName; }
    public void setFileName(String fileName) { this.fileName = fileName; }
    public String getMimeType() { return mimeType; }
    public void setMimeType(String mimeType) { this.mimeType = mimeType; }
    public long getPlaintextBytes() { return plaintextBytes; }
    public void setPlaintextBytes(long plaintextBytes) { this.plaintextBytes = plaintextBytes; }
    public long getEncryptedBytes() { return encryptedBytes; }
    public void setEncryptedBytes(long encryptedBytes) { this.encryptedBytes = encryptedBytes; }
    public String getSha256Hex() { return sha256Hex; }
    public void setSha256Hex(String sha256Hex) { this.sha256Hex = sha256Hex; }
    public String getCipherAlgo() { return cipherAlgo; }
    public void setCipherAlgo(String cipherAlgo) { this.cipherAlgo = cipherAlgo; }
    public String getKeyVersion() { return keyVersion; }
    public void setKeyVersion(String keyVersion) { this.keyVersion = keyVersion; }
    public String getStorageBackend() { return storageBackend; }
    public void setStorageBackend(String storageBackend) { this.storageBackend = storageBackend; }
    public String getStorageObjectKey() { return storageObjectKey; }
    public void setStorageObjectKey(String storageObjectKey) { this.storageObjectKey = storageObjectKey; }
    public byte[] getEncryptedBlob() { return encryptedBlob; }
    public void setEncryptedBlob(byte[] encryptedBlob) { this.encryptedBlob = encryptedBlob; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
}
