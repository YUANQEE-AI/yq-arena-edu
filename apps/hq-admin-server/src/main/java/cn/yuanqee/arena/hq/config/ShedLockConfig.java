package cn.yuanqee.arena.hq.config;

import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.provider.jdbctemplate.JdbcTemplateLockProvider;
import net.javacrumbs.shedlock.provider.redis.spring.RedisLockProvider;
import net.javacrumbs.shedlock.spring.annotation.EnableSchedulerLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Map;

/**
 * Distributed ShedLock scheduler lock configuration.
 * Uses RedisLockProvider in production (when Redis is enabled) and falls back cleanly
 * to JdbcTemplateLockProvider backed by the Flyway V3 shedlock table.
 */
@Configuration
@EnableSchedulerLock(defaultLockAtMostFor = "PT2M")
public class ShedLockConfig {

    private static final Logger log = LoggerFactory.getLogger(ShedLockConfig.class);
    private volatile String activeBackend = "jdbc";

    @Bean
    public LockProvider lockProvider(
            ObjectProvider<RedisConnectionFactory> redisConnectionFactoryProvider,
            JdbcTemplate jdbcTemplate,
            @Value("${yq.hq.redis-enabled:true}") boolean redisEnabled
    ) {
        if (redisEnabled) {
            RedisConnectionFactory factory = redisConnectionFactoryProvider.getIfAvailable();
            if (factory != null) {
                try {
                    try (var conn = factory.getConnection()) {
                        conn.ping();
                    }
                    this.activeBackend = "redis";
                    log.info("ShedLock distributed scheduler lock initialized (backend=redis)");
                    return new RedisLockProvider(factory, "yq-hq-shedlock");
                } catch (Exception e) {
                    log.warn("ShedLock Redis probe failed, falling back to JDBC table lock: {}", e.getMessage());
                }
            }
        }
        this.activeBackend = "jdbc";
        log.info("ShedLock distributed scheduler lock initialized (backend=jdbc)");
        return new JdbcTemplateLockProvider(jdbcTemplate);
    }

    public Map<String, Object> getTelemetry() {
        return Map.of(
                "enabled", true,
                "backend", activeBackend,
                "graceful_shutdown", true
        );
    }
}
