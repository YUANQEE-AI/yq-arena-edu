package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.HqAdminUser;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.Optional;

public interface HqAdminUserRepository extends JpaRepository<HqAdminUser, String> {
    Optional<HqAdminUser> findByUsernameHash(String usernameHash);
    Optional<HqAdminUser> findFirstByUsernameHashIn(Collection<String> usernameHashes);
}
