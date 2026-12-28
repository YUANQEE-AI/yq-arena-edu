package cn.yuanqee.arena.hq.billing.payment.repository;

import cn.yuanqee.arena.hq.billing.payment.entity.PaymentReconciliation;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PaymentReconciliationRepository extends JpaRepository<PaymentReconciliation, String> {

    Optional<PaymentReconciliation> findByBillDateAndChannel(String billDate, String channel);

    Optional<PaymentReconciliation> findByTenantIdAndBillDateAndChannel(String tenantId, String billDate, String channel);

    List<PaymentReconciliation> findAllByOrderByBillDateDescChannelAsc();
}
