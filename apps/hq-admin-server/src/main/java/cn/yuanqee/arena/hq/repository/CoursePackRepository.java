package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.CoursePackRelease;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CoursePackRepository extends JpaRepository<CoursePackRelease, String> {
    List<CoursePackRelease> findAllByOrderByPublishedAtDesc();
}
