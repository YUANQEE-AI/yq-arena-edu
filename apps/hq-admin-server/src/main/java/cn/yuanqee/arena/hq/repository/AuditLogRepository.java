package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.AuditLog;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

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
}
