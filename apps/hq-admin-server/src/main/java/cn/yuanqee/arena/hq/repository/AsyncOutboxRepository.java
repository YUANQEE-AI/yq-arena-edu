package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;

public interface AsyncOutboxRepository extends JpaRepository<AsyncOutboxEvent, String> {
    List<AsyncOutboxEvent> findTop50ByStatusInOrderByCreatedAtAsc(Collection<String> statuses);
    List<AsyncOutboxEvent> findTop30ByOrderByCreatedAtDesc();
    long countByStatus(String status);
}
