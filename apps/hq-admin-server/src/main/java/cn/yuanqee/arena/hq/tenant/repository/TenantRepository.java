package cn.yuanqee.arena.hq.tenant.repository;

import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface TenantRepository extends JpaRepository<Tenant, String> {
    Optional<Tenant> findByTenantCodeIgnoreCase(String tenantCode);
    List<Tenant> findAllByOrderByCreatedAtAsc();
    Optional<Tenant> findFirstByLinkedPartnerId(String linkedPartnerId);
}
