package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.AuditLog;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface AuditLogRepository extends JpaRepository<AuditLog, String> {
    List<AuditLog> findTop300ByOrderByCreatedAtDesc();
    List<AuditLog> findTop200ByOrgIdOrderByCreatedAtDesc(String orgId);
    Page<AuditLog> findAllByOrderByCreatedAtDesc(Pageable pageable);
    Page<AuditLog> findByOrgIdOrderByCreatedAtDesc(String orgId, Pageable pageable);
}
