package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.PointVoucher;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface PointVoucherRepository extends JpaRepository<PointVoucher, String> {
    List<PointVoucher> findAllByOrderByIssuedAtDesc();
    List<PointVoucher> findByOrgIdOrderByIssuedAtDesc(String orgId);
}
