package cn.yuanqee.arena.hq.billing.payment.repository;

import cn.yuanqee.arena.hq.billing.payment.entity.PaymentRefund;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface PaymentRefundRepository extends JpaRepository<PaymentRefund, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM PaymentRefund r WHERE r.outRefundNo = :outRefundNo")
    Optional<PaymentRefund> findByOutRefundNoForUpdate(@Param("outRefundNo") String outRefundNo);

    List<PaymentRefund> findByPaymentIdOrderByCreatedAtDesc(String paymentId);

    List<PaymentRefund> findAllByOrderByCreatedAtDesc();
}
