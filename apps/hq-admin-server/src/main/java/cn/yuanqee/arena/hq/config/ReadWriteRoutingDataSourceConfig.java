package cn.yuanqee.arena.hq.config;

import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.flyway.FlywayDataSource;
import org.springframework.boot.autoconfigure.jdbc.DataSourceProperties;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.datasource.AbstractDataSource;
import org.springframework.jdbc.datasource.LazyConnectionDataSourceProxy;
import org.springframework.jdbc.datasource.lookup.AbstractRoutingDataSource;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.Map;

/**
 * Primary/Read-Replica DataSource routing configuration with automatic failover to PRIMARY.
 * - Flyway migrations ALWAYS target primaryDataSource via @FlywayDataSource.
 * - LazyConnectionDataSourceProxy defers JDBC checkout until after Spring sets isCurrentTransactionReadOnly(true),
 *   so @Transactional(readOnly = true) methods transparently route to the replica pool when configured and healthy,
 *   and seamlessly fall back to PRIMARY if the replica fails health checks or connection acquisition.
 */
@Configuration
@EnableConfigurationProperties(DataSourceProperties.class)
public class ReadWriteRoutingDataSourceConfig {

    private static final Logger log = LoggerFactory.getLogger(ReadWriteRoutingDataSourceConfig.class);
    private HikariDataSource managedReplica;

    @Bean(name = "primaryDataSource", destroyMethod = "close")
    @FlywayDataSource
    @ConfigurationProperties("spring.datasource.hikari")
    public HikariDataSource primaryDataSource(DataSourceProperties properties) {
        HikariDataSource ds = properties.initializeDataSourceBuilder()
                .type(HikariDataSource.class)
                .build();
        if (ds.getPoolName() == null || ds.getPoolName().isBlank()) {
            ds.setPoolName("yq-hq-primary");
        }
        return ds;
    }

    @Bean
    public DataSourceTopologyHolder dataSourceTopologyHolder(
            @Qualifier("primaryDataSource") HikariDataSource primaryDataSource,
            DataSourceProperties primaryProperties,
            @Value("${yq.hq.datasource.read-replica.url:}") String replicaUrl,
            @Value("${yq.hq.datasource.read-replica.username:}") String replicaUser,
            @Value("${yq.hq.datasource.read-replica.password:}") String replicaPassword,
            @Value("${yq.hq.datasource.read-replica.driver-class-name:}") String replicaDriver,
            @Value("${yq.hq.datasource.read-replica.max-pool-size:16}") int replicaMaxPoolSize,
            @Value("${yq.hq.datasource.read-replica.min-idle:2}") int replicaMinIdle
    ) {
        if (replicaUrl == null || replicaUrl.isBlank()) {
            log.info("DataSource topology initialized in SINGLE_PRIMARY mode");
            return new DataSourceTopologyHolder(primaryDataSource, null, null);
        }

        HikariDataSource replica = new HikariDataSource();
        replica.setPoolName("yq-hq-replica");
        replica.setJdbcUrl(replicaUrl.trim());
        replica.setUsername(replicaUser != null && !replicaUser.isBlank()
                ? replicaUser.trim() : primaryProperties.determineUsername());
        replica.setPassword(replicaPassword != null && !replicaPassword.isBlank()
                ? replicaPassword : primaryProperties.determinePassword());
        String effectiveDriver = replicaDriver != null && !replicaDriver.isBlank()
                ? replicaDriver.trim() : primaryProperties.determineDriverClassName();
        if (effectiveDriver != null && !effectiveDriver.isBlank()) {
            replica.setDriverClassName(effectiveDriver);
        }
        replica.setReadOnly(true);
        replica.setMaximumPoolSize(Math.max(1, replicaMaxPoolSize));
        replica.setMinimumIdle(Math.max(0, Math.min(replicaMinIdle, Math.max(1, replicaMaxPoolSize))));
        replica.setConnectionTimeout(3_000L);
        replica.setIdleTimeout(300_000L);
        replica.setMaxLifetime(1_200_000L);
        replica.setLeakDetectionThreshold(15_000L);

        this.managedReplica = replica;
        String masked = DataSourceTopologyHolder.maskJdbcUrl(replicaUrl);
        log.info("DataSource topology initialized in PRIMARY_REPLICA_ROUTING mode (replica={})", masked);
        return new DataSourceTopologyHolder(primaryDataSource, replica, masked);
    }

    @Bean
    @Primary
    public DataSource dataSource(DataSourceTopologyHolder topology) {
        AbstractRoutingDataSource routing = new AbstractRoutingDataSource() {
            @Override
            protected Object determineCurrentLookupKey() {
                if (topology.isReplicaEnabled()
                        && !DataSourceRoutingContext.isForcePrimary()
                        && TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
                    if (topology.shouldAttemptReplica()) {
                        topology.recordRoute(DataSourceRoutingContext.Role.REPLICA);
                        return DataSourceRoutingContext.Role.REPLICA;
                    }
                    topology.recordReplicaFallback();
                }
                topology.recordRoute(DataSourceRoutingContext.Role.PRIMARY);
                return DataSourceRoutingContext.Role.PRIMARY;
            }
        };

        Map<Object, Object> targets = new HashMap<>();
        targets.put(DataSourceRoutingContext.Role.PRIMARY, topology.getPrimaryDataSource());
        if (topology.isReplicaEnabled()) {
            targets.put(
                    DataSourceRoutingContext.Role.REPLICA,
                    new FallbackReplicaDataSource(topology.getReplicaDataSource(), topology.getPrimaryDataSource(), topology)
            );
        }
        routing.setTargetDataSources(targets);
        routing.setDefaultTargetDataSource(topology.getPrimaryDataSource());
        routing.afterPropertiesSet();

        return new LazyConnectionDataSourceProxy(routing);
    }

    /**
     * Wraps the read-replica DataSource so that any connection acquisition failure (e.g. replica down or restarting)
     * marks the replica unhealthy for a short cooldown window and transparently falls back to PRIMARY.
     */
    public static final class FallbackReplicaDataSource extends AbstractDataSource {
        private final DataSource replica;
        private final DataSource primary;
        private final DataSourceTopologyHolder topology;

        public FallbackReplicaDataSource(DataSource replica, DataSource primary, DataSourceTopologyHolder topology) {
            this.replica = replica;
            this.primary = primary;
            this.topology = topology;
        }

        @Override
        public Connection getConnection() throws SQLException {
            try {
                Connection conn = replica.getConnection();
                topology.markReplicaHealthy();
                return conn;
            } catch (SQLException | RuntimeException ex) {
                topology.markReplicaUnhealthy();
                log.warn("Read replica unavailable, transparently falling back to PRIMARY: {}", ex.getMessage());
                topology.recordRoute(DataSourceRoutingContext.Role.PRIMARY);
                return primary.getConnection();
            }
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            try {
                Connection conn = replica.getConnection(username, password);
                topology.markReplicaHealthy();
                return conn;
            } catch (SQLException | RuntimeException ex) {
                topology.markReplicaUnhealthy();
                log.warn("Read replica unavailable, transparently falling back to PRIMARY: {}", ex.getMessage());
                topology.recordRoute(DataSourceRoutingContext.Role.PRIMARY);
                return primary.getConnection(username, password);
            }
        }
    }

    @PreDestroy
    public void closeReplica() {
        if (managedReplica != null && !managedReplica.isClosed()) {
            managedReplica.close();
        }
    }
}
