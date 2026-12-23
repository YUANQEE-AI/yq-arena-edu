package cn.yuanqee.arena.hq.config;

import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.provider.jdbctemplate.JdbcTemplateLockProvider;
import net.javacrumbs.shedlock.spring.annotation.EnableSchedulerLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.util.Map;

/**
 * Deterministic distributed ShedLock scheduler lock configuration.
 * Always targets primaryDataSource with DB-authoritative timestamps (usingDbTime) to eliminate
 * Redis-vs-JDBC split-brain locking and multi-node clock skew.
 */
@Configuration
@EnableSchedulerLock(defaultLockAtMostFor = "PT2M")
public class ShedLockConfig {

    private static final Logger log = LoggerFactory.getLogger(ShedLockConfig.class);
    private volatile String activeBackend = "jdbc";

    @Bean
    public LockProvider lockProvider(@Qualifier("primaryDataSource") DataSource primaryDataSource) {
        this.activeBackend = "jdbc";
        log.info("ShedLock distributed scheduler lock initialized (backend=jdbc, primaryDataSource, usingDbTime=true)");
        return new JdbcTemplateLockProvider(
                JdbcTemplateLockProvider.Configuration.builder()
                        .withJdbcTemplate(new JdbcTemplate(primaryDataSource))
                        .usingDbTime()
                        .build()
        );
    }

    public Map<String, Object> getTelemetry() {
        return Map.of(
                "enabled", true,
                "backend", activeBackend,
                "db_time", true,
                "graceful_shutdown", true
        );
    }
}
