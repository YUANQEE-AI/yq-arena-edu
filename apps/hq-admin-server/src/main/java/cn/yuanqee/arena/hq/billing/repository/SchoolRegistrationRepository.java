package cn.yuanqee.arena.hq.billing.repository;

import cn.yuanqee.arena.hq.billing.entity.SchoolRegistration;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface SchoolRegistrationRepository extends JpaRepository<SchoolRegistration, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM SchoolRegistration r WHERE r.registrationId = :registrationId")
    Optional<SchoolRegistration> findByIdForUpdate(@Param("registrationId") String registrationId);

    Optional<SchoolRegistration> findFirstByActiveProtectionSchoolKeyIn(Collection<String> keys);

    Optional<SchoolRegistration> findFirstBySchoolIdentityHashInOrderByCreatedAtDesc(Collection<String> hashes);

    List<SchoolRegistration> findByCityAndStatusInOrderByCreatedAtDesc(String city, Collection<String> statuses);

    List<SchoolRegistration> findByStatusInAndProtectionEndDateBefore(Collection<String> statuses, String todayIsoDate);

    List<SchoolRegistration> findByStatusInAndProtectionEndDateBetween(Collection<String> statuses, String startDate, String endDate);

    List<SchoolRegistration> findBySchoolCodeOrderByCreatedAtDesc(String schoolCode);

    List<SchoolRegistration> findAllByOrderByCreatedAtDesc();
}
