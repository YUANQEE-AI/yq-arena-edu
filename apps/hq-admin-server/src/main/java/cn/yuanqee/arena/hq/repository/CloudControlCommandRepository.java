package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface CloudControlCommandRepository extends JpaRepository<CloudControlCommand, String> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT c FROM CloudControlCommand c WHERE c.commandId = :commandId")
    Optional<CloudControlCommand> findByIdForUpdate(@Param("commandId") String commandId);

    /**
     * P1-3: Atomic conditional transition from pending -> delivered preventing lost updates
     * when heartbeat delivery races with cancelCommand() or acknowledgeCommand().
     */
    @Modifying(flushAutomatically = true)
    @Query("""
            UPDATE CloudControlCommand c
               SET c.status = 'delivered',
                   c.deliveredAt = :deliveredAt,
                   c.version = c.version + 1
             WHERE c.commandId = :commandId
               AND c.status = 'pending'
            """)
    int markDeliveredIfPending(@Param("commandId") String commandId, @Param("deliveredAt") String deliveredAt);

    /**
     * P1-2: Atomically cancel in-flight commands of a specific type (e.g. PUSH_LICENSE on revocation).
     */
    @Modifying(flushAutomatically = true)
    @Query("""
            UPDATE CloudControlCommand c
               SET c.status = 'cancelled',
                   c.ackedAt = :now,
                   c.ackMessage = :message,
                   c.version = c.version + 1
             WHERE c.orgId = :orgId
               AND c.commandType = :commandType
               AND c.status IN ('pending', 'delivered')
            """)
    int cancelActiveByOrgAndType(
            @Param("orgId") String orgId,
            @Param("commandType") String commandType,
            @Param("now") String now,
            @Param("message") String message
    );

    /**
     * P1-2: Atomically cancel a single pending/delivered command (e.g. stale PUSH_LICENSE during heartbeat).
     */
    @Modifying(flushAutomatically = true)
    @Query("""
            UPDATE CloudControlCommand c
               SET c.status = 'cancelled',
                   c.ackedAt = :now,
                   c.ackMessage = :message,
                   c.version = c.version + 1
             WHERE c.commandId = :commandId
               AND c.status IN ('pending', 'delivered')
            """)
    int cancelIfActive(
            @Param("commandId") String commandId,
            @Param("now") String now,
            @Param("message") String message
    );

    List<CloudControlCommand> findTop200ByOrderByIssuedAtDesc();
    Page<CloudControlCommand> findAllByOrderByIssuedAtDesc(Pageable pageable);
    Page<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId, Pageable pageable);
    List<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId);
    List<CloudControlCommand> findByServerSerialHashAndStatusInOrderByIssuedAtAsc(String serverSerialHash, List<String> statuses);
    List<CloudControlCommand> findByServerSerialHashInAndStatusInOrderByIssuedAtAsc(Collection<String> serverSerialHashes, List<String> statuses);
    long countByStatusIn(List<String> statuses);
}
