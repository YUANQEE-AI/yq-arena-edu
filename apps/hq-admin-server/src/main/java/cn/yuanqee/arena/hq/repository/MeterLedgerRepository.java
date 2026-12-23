package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.MeterLedgerEntry;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

import java.util.List;
import java.util.Optional;

public interface MeterLedgerRepository extends JpaRepository<MeterLedgerEntry, String>, JpaSpecificationExecutor<MeterLedgerEntry> {
    List<MeterLedgerEntry> findTop200ByOrderByCreatedAtDesc();
    List<MeterLedgerEntry> findTop100ByOrgIdOrderByCreatedAtDesc(String orgId);
    Optional<MeterLedgerEntry> findByOrgIdAndExternalBatchId(String orgId, String externalBatchId);
}
