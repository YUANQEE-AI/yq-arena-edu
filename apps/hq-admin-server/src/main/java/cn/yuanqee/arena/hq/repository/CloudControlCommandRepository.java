package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface CloudControlCommandRepository extends JpaRepository<CloudControlCommand, String> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT c FROM CloudControlCommand c WHERE c.commandId = :commandId")
    Optional<CloudControlCommand> findByIdForUpdate(@Param("commandId") String commandId);

    List<CloudControlCommand> findTop200ByOrderByIssuedAtDesc();
    Page<CloudControlCommand> findAllByOrderByIssuedAtDesc(Pageable pageable);
    Page<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId, Pageable pageable);
    List<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId);
    List<CloudControlCommand> findByServerSerialHashAndStatusInOrderByIssuedAtAsc(String serverSerialHash, List<String> statuses);
    List<CloudControlCommand> findByServerSerialHashInAndStatusInOrderByIssuedAtAsc(Collection<String> serverSerialHashes, List<String> statuses);
    long countByStatusIn(List<String> statuses);
}
