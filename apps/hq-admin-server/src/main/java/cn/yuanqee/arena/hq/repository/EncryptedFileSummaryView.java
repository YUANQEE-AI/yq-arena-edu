package cn.yuanqee.arena.hq.repository;

/**
 * Metadata-only projection for hq_encrypted_files that excludes the BYTEA encrypted_blob column.
 * Hibernate 6 invokes EncryptedStringConverter on fileName when projecting via constructor expression.
 */
public record EncryptedFileSummaryView(
        String fileId,
        String fileCategory,
        String orgId,
        String refId,
        String fileName,
        String mimeType,
        long plaintextBytes,
        long encryptedBytes,
        String sha256Hex,
        String cipherAlgo,
        String keyVersion,
        String storageBackend,
        String storageObjectKey,
        String createdAt,
        String updatedAt
) {}
