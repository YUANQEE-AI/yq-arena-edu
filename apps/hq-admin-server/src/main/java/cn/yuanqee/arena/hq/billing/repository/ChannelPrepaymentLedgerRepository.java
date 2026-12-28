package cn.yuanqee.arena.hq.billing.repository;

import cn.yuanqee.arena.hq.billing.entity.ChannelPrepaymentLedgerEntry;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ChannelPrepaymentLedgerRepository extends JpaRepository<ChannelPrepaymentLedgerEntry, Long> {

    List<ChannelPrepaymentLedgerEntry> findTop200ByPartnerIdOrderByIdDesc(String partnerId);

    List<ChannelPrepaymentLedgerEntry> findByOrderIdOrderByIdAsc(String orderId);
}
