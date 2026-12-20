package cn.yuanqee.arena.hq.repository;

import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface EncryptedDataFileRepository extends JpaRepository<EncryptedDataFile, String> {
    List<EncryptedDataFile> findAllByOrderByUpdatedAtDesc();
    List<EncryptedDataFile> findByFileCategoryOrderByUpdatedAtDesc(String fileCategory);
    long countByFileCategory(String fileCategory);
}
