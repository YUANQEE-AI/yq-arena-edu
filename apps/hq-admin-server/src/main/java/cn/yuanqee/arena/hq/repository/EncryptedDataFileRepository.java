package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface EncryptedDataFileRepository extends JpaRepository<EncryptedDataFile, String> {
    List<EncryptedDataFile> findAllByOrderByUpdatedAtDesc();
    List<EncryptedDataFile> findByFileCategoryOrderByUpdatedAtDesc(String fileCategory);
    long countByFileCategory(String fileCategory);
    long countByStorageBackend(String storageBackend);
    List<EncryptedDataFile> findByStorageBackendAndFileCategoryNot(String storageBackend, String excludedCategory);

    @Query("SELECT COALESCE(SUM(f.encryptedBytes), 0) FROM EncryptedDataFile f")
    long sumEncryptedBytes();

    @Query("""
            SELECT new cn.yuanqee.arena.hq.repository.EncryptedFileSummaryView(
                f.fileId, f.fileCategory, f.orgId, f.refId, f.fileName, f.mimeType,
                f.plaintextBytes, f.encryptedBytes, f.sha256Hex, f.cipherAlgo,
                f.keyVersion, f.storageBackend, f.storageObjectKey, f.createdAt, f.updatedAt
            )
            FROM EncryptedDataFile f
            ORDER BY f.updatedAt DESC
            """)
    List<EncryptedFileSummaryView> findAllSummariesOrderByUpdatedAtDesc();
}
