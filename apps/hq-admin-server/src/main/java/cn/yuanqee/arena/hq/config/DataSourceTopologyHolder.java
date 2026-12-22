package cn.yuanqee.arena.hq.config;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.LongAdder;

/**
 * Holds references to the primary and optional read-replica HikariCP pools
 * and exposes lock-free routing counters and pool telemetry for monitoring.
 */
public class DataSourceTopologyHolder {

    private final HikariDataSource primaryDataSource;
    private final HikariDataSource replicaDataSource;
    private final boolean replicaEnabled;
    private final String replicaEndpointMasked;
    private final LongAdder routedPrimaryCount = new LongAdder();
    private final LongAdder routedReplicaCount = new LongAdder();

    public DataSourceTopologyHolder(
            HikariDataSource primaryDataSource,
            HikariDataSource replicaDataSource,
            String replicaEndpointMasked
    ) {
        this.primaryDataSource = primaryDataSource;
        this.replicaDataSource = replicaDataSource;
        this.replicaEnabled = replicaDataSource != null;
        this.replicaEndpointMasked = replicaEndpointMasked;
    }

    public HikariDataSource getPrimaryDataSource() {
        return primaryDataSource;
    }

    public HikariDataSource getReplicaDataSource() {
        return replicaDataSource;
    }

    public boolean isReplicaEnabled() {
        return replicaEnabled;
    }

    public String getReplicaEndpointMasked() {
        return replicaEndpointMasked;
    }

    public void recordRoute(DataSourceRoutingContext.Role role) {
        if (role == DataSourceRoutingContext.Role.REPLICA) {
            routedReplicaCount.increment();
        } else {
            routedPrimaryCount.increment();
        }
    }

    public long getRoutedPrimaryTotal() {
        return routedPrimaryCount.sum();
    }

    public long getRoutedReplicaTotal() {
        return routedReplicaCount.sum();
    }

    public Map<String, Object> extractHikariMetrics(HikariDataSource ds) {
        Map<String, Object> hikari = new LinkedHashMap<>();
        if (ds != null) {
            HikariPoolMXBean pool = ds.getHikariPoolMXBean();
            hikari.put("active", pool != null ? pool.getActiveConnections() : 0);
            hikari.put("idle", pool != null ? pool.getIdleConnections() : 0);
            hikari.put("total", pool != null ? pool.getTotalConnections() : 0);
            hikari.put("pending", pool != null ? pool.getThreadsAwaitingConnection() : 0);
            hikari.put("max_pool_size", ds.getMaximumPoolSize());
        } else {
            hikari.put("active", 0);
            hikari.put("idle", 0);
            hikari.put("total", 0);
            hikari.put("pending", 0);
            hikari.put("max_pool_size", 0);
        }
        return hikari;
    }

    public Map<String, Object> getReadWriteSplitTelemetry() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", replicaEnabled);
        m.put("mode", replicaEnabled ? "PRIMARY_REPLICA_ROUTING" : "SINGLE_PRIMARY");
        m.put("replica_endpoint", replicaEnabled ? replicaEndpointMasked : null);
        m.put("routed_primary_total", getRoutedPrimaryTotal());
        m.put("routed_replica_total", getRoutedReplicaTotal());
        if (replicaEnabled) {
            m.put("replica_hikari", extractHikariMetrics(replicaDataSource));
        }
        return m;
    }

    public static String maskJdbcUrl(String url) {
        if (url == null || url.isBlank()) {
            return null;
        }
        String trimmed = url.trim();
        if (trimmed.startsWith("jdbc:h2:mem:")) {
            int semi = trimmed.indexOf(';');
            return semi > 0 ? trimmed.substring(0, semi) : trimmed;
        }
        int qIdx = trimmed.indexOf('?');
        String base = qIdx > 0 ? trimmed.substring(0, qIdx) : trimmed;
        int atIdx = base.indexOf('@');
        if (atIdx > 0) {
            int schemeEnd = base.indexOf("://");
            if (schemeEnd > 0) {
                base = base.substring(0, schemeEnd + 3) + base.substring(atIdx + 1);
            }
        }
        return base;
    }
}
