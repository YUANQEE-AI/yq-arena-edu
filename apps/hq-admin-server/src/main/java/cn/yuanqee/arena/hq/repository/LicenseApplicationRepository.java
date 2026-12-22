package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.LicenseApplication;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface LicenseApplicationRepository extends JpaRepository<LicenseApplication, String> {
    List<LicenseApplication> findAllByOrderByCreatedAtDesc();
    List<LicenseApplication> findByStatusOrderByCreatedAtDesc(String status);
    Optional<LicenseApplication> findFirstByServerSerialHashOrderByCreatedAtDesc(String serverSerialHash);
    Optional<LicenseApplication> findFirstByServerSerialHashAndStatusOrderByCreatedAtDesc(String serverSerialHash, String status);
    long countByStatus(String status);
}
