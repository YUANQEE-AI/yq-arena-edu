package cn.yuanqee.arena.hq.billing.finance.repository;

import cn.yuanqee.arena.hq.billing.finance.entity.FinanceInvoice;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface FinanceInvoiceRepository extends JpaRepository<FinanceInvoice, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT i FROM FinanceInvoice i WHERE i.invoiceId = :invoiceId")
    Optional<FinanceInvoice> findByIdForUpdate(@Param("invoiceId") String invoiceId);

    List<FinanceInvoice> findByOrderIdOrderByCreatedAtDesc(String orderId);

    List<FinanceInvoice> findByPaymentIdOrderByCreatedAtDesc(String paymentId);

    List<FinanceInvoice> findAllByOrderByCreatedAtDesc();
}
