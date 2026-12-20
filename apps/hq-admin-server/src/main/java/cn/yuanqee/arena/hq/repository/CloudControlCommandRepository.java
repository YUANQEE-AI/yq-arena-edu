package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CloudControlCommandRepository extends JpaRepository<CloudControlCommand, String> {
    List<CloudControlCommand> findTop200ByOrderByIssuedAtDesc();
    List<CloudControlCommand> findByOrgIdOrderByIssuedAtDesc(String orgId);
    List<CloudControlCommand> findByServerSerialHashAndStatusInOrderByIssuedAtAsc(String serverSerialHash, List<String> statuses);
    long countByStatusIn(List<String> statuses);
}
