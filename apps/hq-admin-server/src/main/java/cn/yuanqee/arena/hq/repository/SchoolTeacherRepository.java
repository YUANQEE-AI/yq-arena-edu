package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.SchoolTeacher;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface SchoolTeacherRepository extends JpaRepository<SchoolTeacher, String> {
    List<SchoolTeacher> findAllByOrderByCreatedAtDesc();
    List<SchoolTeacher> findByOrgIdOrderByCreatedAtAsc(String orgId);
    long countByOrgIdAndActiveTrue(String orgId);
    Optional<SchoolTeacher> findByOrgIdAndUsernameHash(String orgId, String usernameHash);
}
