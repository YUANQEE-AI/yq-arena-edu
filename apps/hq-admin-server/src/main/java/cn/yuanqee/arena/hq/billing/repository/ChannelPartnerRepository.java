package cn.yuanqee.arena.hq.billing.repository;

import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface ChannelPartnerRepository extends JpaRepository<ChannelPartner, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM ChannelPartner p WHERE p.partnerId = :partnerId")
    Optional<ChannelPartner> findByIdForUpdate(@Param("partnerId") String partnerId);

    Optional<ChannelPartner> findByPartnerCode(String partnerCode);

    Optional<ChannelPartner> findByActiveExclusiveCityKey(String activeExclusiveCityKey);

    List<ChannelPartner> findByPartnerTypeAndStatusOrderByCreatedAtDesc(String partnerType, String status);

    List<ChannelPartner> findByCityAndPartnerTypeAndStatus(String city, String partnerType, String status);

    List<ChannelPartner> findAllByOrderByCreatedAtDesc();
}
