package cn.yuanqee.arena.hq.billing.payment.repository;

import cn.yuanqee.arena.hq.billing.payment.entity.PaymentTransaction;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface PaymentTransactionRepository extends JpaRepository<PaymentTransaction, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM PaymentTransaction p WHERE p.paymentId = :paymentId")
    Optional<PaymentTransaction> findByIdForUpdate(@Param("paymentId") String paymentId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM PaymentTransaction p WHERE p.outTradeNo = :outTradeNo")
    Optional<PaymentTransaction> findByOutTradeNoForUpdate(@Param("outTradeNo") String outTradeNo);

    Optional<PaymentTransaction> findByOutTradeNo(String outTradeNo);

    List<PaymentTransaction> findByOrderIdOrderByCreatedAtDesc(String orderId);

    List<PaymentTransaction> findByPartnerIdOrderByCreatedAtDesc(String partnerId);

    List<PaymentTransaction> findByStatusAndChannelInOrderByCreatedAtAsc(String status, Collection<String> channels);

    List<PaymentTransaction> findByStatusAndExpireAtBefore(String status, String nowIso);

    List<PaymentTransaction> findAllByOrderByCreatedAtDesc();
}
