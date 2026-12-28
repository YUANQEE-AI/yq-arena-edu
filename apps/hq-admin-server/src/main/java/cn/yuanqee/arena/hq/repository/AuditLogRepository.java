package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.AuditLog;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface AuditLogRepository extends JpaRepository<AuditLog, String>, JpaSpecificationExecutor<AuditLog> {
    List<AuditLog> findTop300ByOrderByCreatedAtDesc();
    List<AuditLog> findTop200ByOrgIdOrderByCreatedAtDesc(String orgId);
    Page<AuditLog> findAllByOrderByCreatedAtDesc(Pageable pageable);
    Page<AuditLog> findByOrgIdOrderByCreatedAtDesc(String orgId, Pageable pageable);
    Optional<AuditLog> findTopByChainSeqIsNotNullOrderByChainSeqDesc();
    List<AuditLog> findByChainSeqIsNotNullOrderByChainSeqAsc();
    List<AuditLog> findTop500ByChainSeqGreaterThanOrderByChainSeqAsc(long lastChainSeq);
    long countByChainSeqIsNotNull();
    long countByTenantId(String tenantId);
    long countByTenantIdAndChainSeqIsNotNull(String tenantId);
    Optional<AuditLog> findTopByTenantIdAndChainSeqIsNotNullOrderByChainSeqDesc(String tenantId);

    @Query("SELECT a FROM AuditLog a ORDER BY a.createdAt DESC, a.logId DESC")
    List<AuditLog> findFirstCsvBatch(Pageable pageable);

    @Query("""
            SELECT a FROM AuditLog a
            WHERE a.createdAt < :cursorCreatedAt
               OR (a.createdAt = :cursorCreatedAt AND a.logId < :cursorLogId)
            ORDER BY a.createdAt DESC, a.logId DESC
            """)
    List<AuditLog> findNextCsvBatch(
            @Param("cursorCreatedAt") String cursorCreatedAt,
            @Param("cursorLogId") String cursorLogId,
            Pageable pageable
    );
}
