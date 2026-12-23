package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.PointVoucher;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface PointVoucherRepository extends JpaRepository<PointVoucher, String> {
    List<PointVoucher> findAllByOrderByIssuedAtDesc();
    List<PointVoucher> findByOrgIdOrderByIssuedAtDesc(String orgId);
    Page<PointVoucher> findAllByOrderByIssuedAtDesc(Pageable pageable);
    Page<PointVoucher> findByOrgIdOrderByIssuedAtDesc(String orgId, Pageable pageable);
}
