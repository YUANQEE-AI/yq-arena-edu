package cn.yuanqee.arena.hq.config;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.LongAdder;

/**
 * Holds references to the primary and optional read-replica HikariCP pools,
 * tracks replica health for automatic primary fallback, and exposes lock-free routing counters.
 */
public class DataSourceTopologyHolder {

    private static final long REPLICA_RECOVERY_COOLDOWN_MS = 15_000L;

    private final HikariDataSource primaryDataSource;
    private final HikariDataSource replicaDataSource;
    private final boolean replicaEnabled;
    private final String replicaEndpointMasked;
    private final LongAdder routedPrimaryCount = new LongAdder();
    private final LongAdder routedReplicaCount = new LongAdder();
    private final LongAdder replicaFallbackCount = new LongAdder();
    private final AtomicBoolean replicaHealthy = new AtomicBoolean(true);
    private final AtomicLong replicaUnhealthySinceMs = new AtomicLong(0L);

    public DataSourceTopologyHolder(
            HikariDataSource primaryDataSource,
            HikariDataSource replicaDataSource,
            String replicaEndpointMasked
    ) {
        this.primaryDataSource = primaryDataSource;
        this.replicaDataSource = replicaDataSource;
        this.replicaEnabled = replicaDataSource != null;
        this.replicaEndpointMasked = replicaEndpointMasked;
        this.replicaHealthy.set(this.replicaEnabled);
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

    public boolean isReplicaHealthy() {
        return replicaEnabled && replicaHealthy.get();
    }

    /**
     * Returns true if read-only routing should attempt the replica pool (either currently healthy,
     * or this caller won the single-flight CAS for the half-open recovery probe after cooldown).
     */
    public boolean shouldAttemptReplica() {
        return shouldAttemptReplicaAt(System.currentTimeMillis());
    }

    public boolean shouldAttemptReplicaAt(long nowMs) {
        if (!replicaEnabled) {
            return false;
        }
        if (replicaHealthy.get()) {
            return true;
        }
        long unhealthySince = replicaUnhealthySinceMs.get();
        if (unhealthySince > 0L && (nowMs - unhealthySince) < REPLICA_RECOVERY_COOLDOWN_MS) {
            return false;
        }
        // Single-flight half-open recovery: strictly ONE caller advances the timestamp to probe the replica
        // while concurrent readers fail over immediately to PRIMARY without a 3s thundering herd.
        long nextWindowMs = Math.max(1L, nowMs);
        return replicaUnhealthySinceMs.compareAndSet(unhealthySince, nextWindowMs);
    }

    public void markReplicaHealthy() {
        if (replicaEnabled) {
            replicaHealthy.set(true);
            replicaUnhealthySinceMs.set(0L);
        }
    }

    public void markReplicaUnhealthy() {
        if (replicaEnabled) {
            replicaUnhealthySinceMs.set(Math.max(1L, System.currentTimeMillis()));
            replicaHealthy.set(false);
            replicaFallbackCount.increment();
        }
    }

    public void recordReplicaFallback() {
        replicaFallbackCount.increment();
    }

    public long getReplicaFallbackTotal() {
        return replicaFallbackCount.sum();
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
        m.put("replica_healthy", isReplicaHealthy());
        m.put("routed_primary_total", getRoutedPrimaryTotal());
        m.put("routed_replica_total", getRoutedReplicaTotal());
        m.put("replica_fallback_total", getReplicaFallbackTotal());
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
