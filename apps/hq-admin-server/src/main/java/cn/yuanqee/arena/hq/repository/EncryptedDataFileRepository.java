package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface EncryptedDataFileRepository extends JpaRepository<EncryptedDataFile, String> {
    List<EncryptedDataFile> findAllByOrderByUpdatedAtDesc();
    List<EncryptedDataFile> findByFileCategoryOrderByUpdatedAtDesc(String fileCategory);
    long countByFileCategory(String fileCategory);
    long countByStorageBackend(String storageBackend);
    List<EncryptedDataFile> findByStorageBackendAndFileCategoryNot(String storageBackend, String excludedCategory);

    /**
     * P2-14: ID-only projection preventing full-table eager BYTEA heap exhaustion before batch migration.
     */
    @Query("SELECT f.fileId FROM EncryptedDataFile f WHERE f.storageBackend = :backend AND f.fileCategory <> :excludedCategory ORDER BY f.fileId ASC")
    List<String> findFileIdsByStorageBackendAndFileCategoryNot(
            @Param("backend") String storageBackend,
            @Param("excludedCategory") String excludedCategory
    );

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT f FROM EncryptedDataFile f WHERE f.fileId = :fileId")
    Optional<EncryptedDataFile> findByIdForUpdate(@Param("fileId") String fileId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT f FROM EncryptedDataFile f ORDER BY f.fileId ASC")
    List<EncryptedDataFile> findFirstBatchOrderByFileIdAscForUpdate(Pageable pageable);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT f FROM EncryptedDataFile f WHERE f.fileId > :lastId ORDER BY f.fileId ASC")
    List<EncryptedDataFile> findNextBatchOrderByFileIdAscForUpdate(@Param("lastId") String lastId, Pageable pageable);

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
