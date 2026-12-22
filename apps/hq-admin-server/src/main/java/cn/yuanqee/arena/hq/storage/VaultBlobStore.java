package cn.yuanqee.arena.hq.storage;

import java.util.Map;

/**
 * Abstraction for storing AES-256-GCM ciphertext blobs outside PostgreSQL BYTEA
 * (e.g., MinIO, Aliyun OSS, RustFS, AWS S3). Plaintext bytes are NEVER passed to this interface.
 */
public interface VaultBlobStore {

    String backendName();

    boolean isAvailable();

    String putCiphertext(String fileId, String category, String orgId, byte[] cipherBytes);

    byte[] getCiphertext(String objectKey);

    void deleteCiphertext(String objectKey);

    Map<String, Object> getTelemetry();
}
