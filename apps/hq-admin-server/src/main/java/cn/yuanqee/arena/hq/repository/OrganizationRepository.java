package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.Organization;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface OrganizationRepository extends JpaRepository<Organization, String>, JpaSpecificationExecutor<Organization> {
    Optional<Organization> findByServerSerialHash(String serverSerialHash);
    Optional<Organization> findFirstByServerSerialHashIn(Collection<String> serverSerialHashes);
    Optional<Organization> findByOrgCodeHash(String orgCodeHash);
    Optional<Organization> findFirstByOrgCodeHashIn(Collection<String> orgCodeHashes);
    List<Organization> findAllByOrderByCreatedAtDesc();
    List<Organization> findByTenantIdOrderByCreatedAtDesc(String tenantId);
    long countByTenantId(String tenantId);
    Page<Organization> findAllByOrderByCreatedAtDesc(Pageable pageable);
    Page<Organization> findByTenantIdOrderByCreatedAtDesc(String tenantId, Pageable pageable);
    Page<Organization> findByStatusOrderByCreatedAtDesc(String status, Pageable pageable);
    Page<Organization> findByTenantIdAndStatusOrderByCreatedAtDesc(String tenantId, String status, Pageable pageable);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT o FROM Organization o WHERE o.orgId = :orgId")
    Optional<Organization> findByIdForUpdate(@Param("orgId") String orgId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT o FROM Organization o WHERE o.serverSerialHash IN :hashes")
    List<Organization> findAllByServerSerialHashInForUpdate(@Param("hashes") Collection<String> hashes);

    default Optional<Organization> findFirstByServerSerialHashInForUpdate(Collection<String> hashes) {
        if (hashes == null || hashes.isEmpty()) {
            return Optional.empty();
        }
        return findAllByServerSerialHashInForUpdate(hashes).stream().findFirst();
    }
}
