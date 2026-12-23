package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.SchoolTeacher;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface SchoolTeacherRepository extends JpaRepository<SchoolTeacher, String> {
    List<SchoolTeacher> findAllByOrderByCreatedAtDesc();
    List<SchoolTeacher> findByOrgIdOrderByCreatedAtAsc(String orgId);
    Page<SchoolTeacher> findAllByOrderByCreatedAtDesc(Pageable pageable);
    Page<SchoolTeacher> findByOrgIdOrderByCreatedAtAsc(String orgId, Pageable pageable);
    long countByOrgIdAndActiveTrue(String orgId);
    Optional<SchoolTeacher> findByOrgIdAndUsernameHash(String orgId, String usernameHash);
    Optional<SchoolTeacher> findFirstByOrgIdAndUsernameHashIn(String orgId, Collection<String> usernameHashes);

    @Query("SELECT t.orgId, COUNT(t) FROM SchoolTeacher t WHERE t.active = true GROUP BY t.orgId")
    List<Object[]> countActiveGroupedByOrg();

    @Query("SELECT t.orgId, COUNT(t) FROM SchoolTeacher t WHERE t.active = true AND t.orgId IN :orgIds GROUP BY t.orgId")
    List<Object[]> countActiveGroupedByOrgIn(@Param("orgIds") Collection<String> orgIds);
}
