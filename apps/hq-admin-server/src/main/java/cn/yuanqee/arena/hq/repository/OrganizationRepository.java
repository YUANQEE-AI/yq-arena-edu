package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.Organization;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface OrganizationRepository extends JpaRepository<Organization, String> {
    Optional<Organization> findByServerSerial(String serverSerial);
    Optional<Organization> findByOrgCode(String orgCode);
    List<Organization> findAllByOrderByCreatedAtDesc();
}
