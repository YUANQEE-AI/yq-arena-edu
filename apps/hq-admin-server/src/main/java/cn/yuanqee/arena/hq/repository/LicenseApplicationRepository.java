package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.LicenseApplication;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface LicenseApplicationRepository extends JpaRepository<LicenseApplication, String> {
    List<LicenseApplication> findAllByOrderByCreatedAtDesc();
    List<LicenseApplication> findByStatusOrderByCreatedAtDesc(String status);
    Optional<LicenseApplication> findFirstByServerSerialHashOrderByCreatedAtDesc(String serverSerialHash);
    Optional<LicenseApplication> findFirstByServerSerialHashInOrderByCreatedAtDesc(Collection<String> serverSerialHashes);
    Optional<LicenseApplication> findFirstByServerSerialHashAndStatusOrderByCreatedAtDesc(String serverSerialHash, String status);
    Optional<LicenseApplication> findFirstByServerSerialHashInAndStatusOrderByCreatedAtDesc(Collection<String> serverSerialHashes, String status);
    long countByStatus(String status);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT a FROM LicenseApplication a WHERE a.applicationId = :applicationId")
    Optional<LicenseApplication> findByIdForUpdate(@Param("applicationId") String applicationId);
}
