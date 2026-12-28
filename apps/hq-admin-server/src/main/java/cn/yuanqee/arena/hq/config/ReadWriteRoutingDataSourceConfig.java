package cn.yuanqee.arena.hq.config;

import cn.yuanqee.arena.hq.tenant.TenantRlsDataSource;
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
import org.springframework.jdbc.datasource.ConnectionProxy;
import org.springframework.jdbc.datasource.LazyConnectionDataSourceProxy;
import org.springframework.jdbc.datasource.lookup.AbstractRoutingDataSource;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.io.EOFException;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.SQLNonTransientConnectionException;
import java.sql.SQLRecoverableException;
import java.sql.SQLTransientConnectionException;
import java.sql.Statement;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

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
        replica.setValidationTimeout(2_000L);
        replica.setKeepaliveTime(30_000L);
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
                        // Do NOT increment routedReplicaCount yet: FallbackReplicaDataSource records
                        // REPLICA only after replica.getConnection() actually succeeds (prevents double-counting on fallback).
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

        return new LazyConnectionDataSourceProxy(new TenantRlsDataSource(routing));
    }

    /**
     * Wraps the read-replica DataSource so that:
     *  1. Connection acquisition failures mark the replica unhealthy and transparently fall back to PRIMARY.
     *  2. Routed-replica telemetry is incremented ONLY upon successful replica checkout (zero double-counting).
     *  3. Checked-out replica Connections are wrapped to detect mid-query network/disconnect SQL errors
     *     (SQLTransientConnectionException / SQLNonTransientConnectionException / SQLState 08* / 57P01-03)
     *     and immediately trip markReplicaUnhealthy().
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
            boolean wasHealthy = topology.isReplicaHealthy();
            try {
                Connection conn = replica.getConnection();
                // P2-16: During half-open recovery (!wasHealthy), explicitly validate the connection before
                // marking healthy so a stale idle HikariCP socket inside aliveBypassWindowMs cannot defeat cooldown.
                if (!wasHealthy) {
                    if (!conn.isValid(2)) {
                        try {
                            conn.close();
                        } catch (Exception ignored) {}
                        throw new SQLException("Read replica connection failed half-open validation probe");
                    }
                    topology.markReplicaHealthy();
                }
                topology.recordRoute(DataSourceRoutingContext.Role.REPLICA);
                return wrapReplicaConnection(conn, topology);
            } catch (SQLException | RuntimeException ex) {
                topology.markReplicaUnhealthy();
                log.warn("Read replica unavailable, transparently falling back to PRIMARY: {}", ex.getMessage());
                topology.recordRoute(DataSourceRoutingContext.Role.PRIMARY);
                return primary.getConnection();
            }
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            boolean wasHealthy = topology.isReplicaHealthy();
            try {
                Connection conn = replica.getConnection(username, password);
                if (!wasHealthy) {
                    if (!conn.isValid(2)) {
                        try {
                            conn.close();
                        } catch (Exception ignored) {}
                        throw new SQLException("Read replica connection failed half-open validation probe");
                    }
                    topology.markReplicaHealthy();
                }
                topology.recordRoute(DataSourceRoutingContext.Role.REPLICA);
                return wrapReplicaConnection(conn, topology);
            } catch (SQLException | RuntimeException ex) {
                topology.markReplicaUnhealthy();
                log.warn("Read replica unavailable, transparently falling back to PRIMARY: {}", ex.getMessage());
                topology.recordRoute(DataSourceRoutingContext.Role.PRIMARY);
                return primary.getConnection(username, password);
            }
        }

        static Connection wrapReplicaConnection(Connection rawConn, DataSourceTopologyHolder topology) {
            if (rawConn == null) {
                return null;
            }
            AtomicBoolean markedUnhealthy = new AtomicBoolean(false);
            ClassLoader cl = FallbackReplicaDataSource.class.getClassLoader();
            return (Connection) Proxy.newProxyInstance(
                    cl,
                    new Class<?>[]{Connection.class, ConnectionProxy.class},
                    new ReplicaFailoverInvocationHandler(rawConn, topology, markedUnhealthy, cl)
            );
        }

        static boolean isConnectionFailure(Throwable t) {
            Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
            Throwable cur = t;
            while (cur != null && visited.add(cur)) {
                if (cur instanceof SQLTransientConnectionException
                        || cur instanceof SQLNonTransientConnectionException
                        || cur instanceof SQLRecoverableException) {
                    return true;
                }
                if (cur instanceof SQLException sqlEx) {
                    String state = sqlEx.getSQLState();
                    if (state != null && (state.startsWith("08")
                            || "57P01".equals(state)
                            || "57P02".equals(state)
                            || "57P03".equals(state))) {
                        return true;
                    }
                    SQLException next = sqlEx.getNextException();
                    if (next != null && next != cur && isConnectionFailure(next)) {
                        return true;
                    }
                }
                if (cur instanceof SocketException
                        || cur instanceof SocketTimeoutException
                        || cur instanceof EOFException) {
                    return true;
                }
                cur = cur.getCause();
            }
            return false;
        }
    }

    private static final class ReplicaFailoverInvocationHandler implements InvocationHandler {
        private final Object target;
        private final DataSourceTopologyHolder topology;
        private final AtomicBoolean markedUnhealthy;
        private final ClassLoader classLoader;

        private ReplicaFailoverInvocationHandler(
                Object target,
                DataSourceTopologyHolder topology,
                AtomicBoolean markedUnhealthy,
                ClassLoader classLoader
        ) {
            this.target = target;
            this.topology = topology;
            this.markedUnhealthy = markedUnhealthy;
            this.classLoader = classLoader;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            String name = method.getName();
            int paramCount = method.getParameterCount();
            if ("equals".equals(name) && paramCount == 1) {
                return proxy == args[0];
            }
            if ("hashCode".equals(name) && paramCount == 0) {
                return System.identityHashCode(proxy);
            }
            if ("toString".equals(name) && paramCount == 0) {
                return "ReplicaMonitoredProxy(" + target + ")";
            }
            if ("getTargetConnection".equals(name) && paramCount == 0 && target instanceof Connection) {
                return target;
            }
            if ("unwrap".equals(name) && paramCount == 1 && args[0] instanceof Class<?> iface && iface.isInstance(proxy)) {
                return iface.cast(proxy);
            }
            if ("isWrapperFor".equals(name) && paramCount == 1 && args[0] instanceof Class<?> iface && iface.isInstance(proxy)) {
                return true;
            }
            try {
                Object result = method.invoke(target, args);
                if (result == null) {
                    return null;
                }
                if (target instanceof Connection) {
                    if (result instanceof CallableStatement) {
                        return wrapChild(result, CallableStatement.class);
                    }
                    if (result instanceof PreparedStatement) {
                        return wrapChild(result, PreparedStatement.class);
                    }
                    if (result instanceof Statement) {
                        return wrapChild(result, Statement.class);
                    }
                } else if (target instanceof Statement && result instanceof ResultSet) {
                    return wrapChild(result, ResultSet.class);
                }
                return result;
            } catch (InvocationTargetException ite) {
                Throwable cause = ite.getTargetException();
                if (FallbackReplicaDataSource.isConnectionFailure(cause)
                        && markedUnhealthy.compareAndSet(false, true)) {
                    topology.markReplicaUnhealthy();
                    log.warn("Read replica mid-query connection failure detected; marking replica unhealthy: {}", cause.getMessage());
                }
                throw cause;
            }
        }

        private Object wrapChild(Object child, Class<?> iface) {
            return Proxy.newProxyInstance(
                    classLoader,
                    new Class<?>[]{iface},
                    new ReplicaFailoverInvocationHandler(child, topology, markedUnhealthy, classLoader)
            );
        }
    }

    @PreDestroy
    public void closeReplica() {
        if (managedReplica != null && !managedReplica.isClosed()) {
            managedReplica.close();
        }
    }
}
