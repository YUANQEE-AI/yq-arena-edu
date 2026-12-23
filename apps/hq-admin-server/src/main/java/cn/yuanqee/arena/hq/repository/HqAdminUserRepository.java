package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.HqAdminUser;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface HqAdminUserRepository extends JpaRepository<HqAdminUser, String> {
    Optional<HqAdminUser> findByUsernameHash(String usernameHash);
    Optional<HqAdminUser> findFirstByUsernameHashIn(Collection<String> usernameHashes);
    long countByRoleAndActiveTrue(String role);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM HqAdminUser u WHERE u.role = :role AND u.active = TRUE")
    List<HqAdminUser> findActiveByRoleForUpdate(@Param("role") String role);
}
