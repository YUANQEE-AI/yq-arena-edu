package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.LicenseRecord;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface LicenseRecordRepository extends JpaRepository<LicenseRecord, String> {
    List<LicenseRecord> findAllByOrderByIssuedAtDesc();
    List<LicenseRecord> findByOrgIdOrderByIssuedAtDesc(String orgId);
    Optional<LicenseRecord> findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(String orgId);
    Optional<LicenseRecord> findFirstByServerSerialAndCurrentTrueOrderByIssuedAtDesc(String serverSerial);
}
