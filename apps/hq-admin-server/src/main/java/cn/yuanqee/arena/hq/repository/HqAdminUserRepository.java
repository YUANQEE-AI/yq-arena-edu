package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.HqAdminUser;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface HqAdminUserRepository extends JpaRepository<HqAdminUser, String> {
    Optional<HqAdminUser> findByUsernameHash(String usernameHash);
    Optional<HqAdminUser> findFirstByUsernameHashIn(Collection<String> usernameHashes);
    long countByRoleAndActiveTrue(String role);
    long countByTenantId(String tenantId);
    List<HqAdminUser> findByTenantIdOrderByCreatedAtAsc(String tenantId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM HqAdminUser u WHERE u.uid = :uid")
    Optional<HqAdminUser> findByUidForUpdate(@Param("uid") String uid);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM HqAdminUser u WHERE u.role = :role AND u.active = TRUE ORDER BY u.uid ASC")
    List<HqAdminUser> findActiveByRoleForUpdate(@Param("role") String role);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("""
            UPDATE HqAdminUser u
            SET u.failedAttempts = 0,
                u.lockedUntil = NULL,
                u.updatedAt = :now,
                u.version = u.version + 1
            WHERE u.uid = :uid
              AND u.active = TRUE
              AND u.passwordHash = :expectedPasswordHash
              AND u.mfaEnabled = :expectedMfaEnabled
              AND u.tokenVersion = :expectedTokenVersion
            """)
    int recordLoginSuccess(
            @Param("uid") String uid,
            @Param("expectedPasswordHash") String expectedPasswordHash,
            @Param("expectedMfaEnabled") boolean expectedMfaEnabled,
            @Param("expectedTokenVersion") long expectedTokenVersion,
            @Param("now") String now
    );

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("""
            UPDATE HqAdminUser u
            SET u.failedAttempts = CASE
                    WHEN u.lockedUntil IS NOT NULL AND u.lockedUntil < :now THEN 1
                    ELSE u.failedAttempts + 1
                END,
                u.lockedUntil = CASE
                    WHEN u.lockedUntil IS NOT NULL AND u.lockedUntil < :now THEN NULL
                    WHEN u.failedAttempts + 1 >= 5 THEN :lockUntil
                    ELSE u.lockedUntil
                END,
                u.updatedAt = :now,
                u.version = u.version + 1
            WHERE u.uid = :uid
            """)
    int incrementLoginFailure(
            @Param("uid") String uid,
            @Param("lockUntil") String lockUntil,
            @Param("now") String now
    );
}
