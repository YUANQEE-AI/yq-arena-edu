package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface CloudControlCommandRepository extends JpaRepository<CloudControlCommand, String> {
    List<CloudControlCommand> findTop200ByOrderByIssuedAtDesc();
    Page<CloudControlCommand> findAllByOrderByIssuedAtDesc(Pageable pageable);
    Page<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId, Pageable pageable);
    List<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId);
    List<CloudControlCommand> findByServerSerialHashAndStatusInOrderByIssuedAtAsc(String serverSerialHash, List<String> statuses);
    List<CloudControlCommand> findByServerSerialHashInAndStatusInOrderByIssuedAtAsc(Collection<String> serverSerialHashes, List<String> statuses);
    long countByStatusIn(List<String> statuses);
}
