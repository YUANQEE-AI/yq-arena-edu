package cn.yuanqee.arena.hq.billing.repository;

import cn.yuanqee.arena.hq.billing.entity.BillingOrder;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface BillingOrderRepository extends JpaRepository<BillingOrder, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT o FROM BillingOrder o WHERE o.orderId = :orderId")
    Optional<BillingOrder> findByIdForUpdate(@Param("orderId") String orderId);

    List<BillingOrder> findByCityAgentIdOrderByCreatedAtDesc(String cityAgentId);

    List<BillingOrder> findByCityAgentIdAndAssessmentYearOrderByCreatedAtDesc(String cityAgentId, String assessmentYear);

    List<BillingOrder> findBySigningPartnerIdOrderByCreatedAtDesc(String signingPartnerId);

    List<BillingOrder> findBySchoolCodeOrderByCreatedAtDesc(String schoolCode);

    Optional<BillingOrder> findByQuotaDedupKey(String quotaDedupKey);

    List<BillingOrder> findByStatusAndServiceEndDateBetweenOrderByServiceEndDateAsc(String status, String startDate, String endDate);

    List<BillingOrder> findAllByOrderByCreatedAtDesc();
}
