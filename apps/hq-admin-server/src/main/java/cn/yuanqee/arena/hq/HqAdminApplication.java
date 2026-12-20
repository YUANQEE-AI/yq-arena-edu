package cn.yuanqee.arena.hq;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

import java.nio.file.Files;
import java.nio.file.Path;

@SpringBootApplication
public class HqAdminApplication {

    public static void main(String[] args) {
        ensureDatabaseParentDir();
        SpringApplication.run(HqAdminApplication.class, args);
    }

    private static void ensureDatabaseParentDir() {
        try {
            String dbPath = System.getenv("YQ_HQ_DB_PATH");
            if (dbPath == null || dbPath.isBlank()) {
                dbPath = System.getProperty("YQ_HQ_DB_PATH", "./data/hq-admin.db");
            }
            Path parent = Path.of(dbPath).toAbsolutePath().getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
        } catch (Exception ignored) {
            // Let DataSource initialization report concrete I/O errors if unwritable
        }
    }
}
