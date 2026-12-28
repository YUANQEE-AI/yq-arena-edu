package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.LicenseRecord;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

import java.util.List;
import java.util.Optional;

public interface LicenseRecordRepository extends JpaRepository<LicenseRecord, String>, JpaSpecificationExecutor<LicenseRecord> {
    List<LicenseRecord> findAllByOrderByIssuedAtDesc();
    List<LicenseRecord> findByTenantIdOrderByIssuedAtDesc(String tenantId);
    List<LicenseRecord> findByCurrentTrueOrderByIssuedAtDesc();
    List<LicenseRecord> findByTenantIdAndCurrentTrueOrderByIssuedAtDesc(String tenantId);
    List<LicenseRecord> findByOrgIdOrderByIssuedAtDesc(String orgId);
    Optional<LicenseRecord> findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(String orgId);
}
