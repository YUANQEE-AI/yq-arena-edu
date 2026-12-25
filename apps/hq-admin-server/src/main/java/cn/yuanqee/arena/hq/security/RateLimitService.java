package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.BucketConfiguration;
import io.github.bucket4j.ConsumptionProbe;
import io.github.bucket4j.distributed.ExpirationAfterWriteStrategy;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import io.github.bucket4j.redis.lettuce.Bucket4jLettuce;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.lettuce.core.AbstractRedisClient;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.cluster.RedisClusterClient;
import io.lettuce.core.cluster.api.StatefulRedisClusterConnection;
import io.lettuce.core.codec.ByteArrayCodec;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.RedisNode;
import org.springframework.data.redis.connection.RedisSentinelConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Distributed token-bucket rate limiter backed by Bucket4j + Spring-managed Lettuce RedisConnectionFactory
 * (supports standalone, Sentinel, and Cluster topologies without duplicating client pools),
 * with automatic bounded local-memory fallback when Redis is disabled or temporarily unavailable.
 */
@Service
public class RateLimitService {

    private static final Logger log = LoggerFactory.getLogger(RateLimitService.class);
    static final long LAZY_REINIT_COOLDOWN_MS = 30_000L;

    public enum Tier {
        AUTH,
        HEAVY,
        API_GENERAL,
        DEVICE_ONLINE
    }

    public record RateLimitResult(boolean allowed, long remainingTokens, long retryAfterSeconds, Tier tier) {}

    private final ObjectProvider<RedisConnectionFactory> redisConnectionFactoryProvider;
    private final CircuitBreaker redisCircuitBreaker;
    private final boolean enabled;
    private final boolean redisEnabled;
    private final long authPerMin;
    private final long heavyPerMin;
    private final long generalPerMin;
    private final long deviceOnlinePerMin;

    private final ReentrantLock initLock = new ReentrantLock();
    private final AtomicLong lastInitAttemptMs = new AtomicLong(0L);
    private volatile boolean shuttingDown = false;
    private volatile StatefulRedisConnection<byte[], byte[]> standaloneConn;
    private volatile StatefulRedisClusterConnection<byte[], byte[]> clusterConn;
    private volatile ProxyManager<byte[]> redisProxyManager;
    private volatile String activeBackend = "bucket4j-local";

    private final Cache<String, Bucket> localBuckets = Caffeine.newBuilder()
            .maximumSize(20_000)
            .expireAfterAccess(Duration.ofMinutes(5))
            .build();
    private final AtomicLong blockedTotal = new AtomicLong();

    public RateLimitService(
            ObjectProvider<RedisConnectionFactory> redisConnectionFactoryProvider,
            CircuitBreakerRegistry circuitBreakerRegistry,
            @Value("${yq.hq.rate-limit.enabled:true}") boolean enabled,
            @Value("${yq.hq.redis-enabled:true}") boolean redisEnabled,
            @Value("${yq.hq.rate-limit.auth-per-min:25}") long authPerMin,
            @Value("${yq.hq.rate-limit.heavy-per-min:30}") long heavyPerMin,
            @Value("${yq.hq.rate-limit.general-per-min:240}") long generalPerMin,
            @Value("${yq.hq.rate-limit.device-online-per-min:180}") long deviceOnlinePerMin
    ) {
        this.redisConnectionFactoryProvider = redisConnectionFactoryProvider;
        this.redisCircuitBreaker = circuitBreakerRegistry.circuitBreaker("redis");
        this.enabled = enabled;
        this.redisEnabled = redisEnabled;
        this.authPerMin = Math.max(1, authPerMin);
        this.heavyPerMin = Math.max(1, heavyPerMin);
        this.generalPerMin = Math.max(1, generalPerMin);
        this.deviceOnlinePerMin = Math.max(1, deviceOnlinePerMin);
    }

    @PostConstruct
    public void init() {
        if (!enabled || !redisEnabled) {
            return;
        }
        attemptRedisInit(currentTimeMillis(), true);
    }

    private void maybeLazyReinit() {
        if (!enabled || !redisEnabled || shuttingDown || redisProxyManager != null) {
            return;
        }
        long nowMs = currentTimeMillis();
        long lastAttempt = lastInitAttemptMs.get();
        if (lastAttempt > 0L && (nowMs - lastAttempt) < LAZY_REINIT_COOLDOWN_MS) {
            return;
        }
        attemptRedisInit(nowMs, false);
    }

    private void attemptRedisInit(long nowMs, boolean startup) {
        if (shuttingDown || redisProxyManager != null) {
            return;
        }
        if (!initLock.tryLock()) {
            return;
        }
        try {
            if (shuttingDown || redisProxyManager != null) {
                return;
            }
            long prevAttempt = lastInitAttemptMs.get();
            if (!startup && prevAttempt > 0L && (nowMs - prevAttempt) < LAZY_REINIT_COOLDOWN_MS) {
                return;
            }
            lastInitAttemptMs.set(Math.max(1L, nowMs));
            ProxyManager<byte[]> initialized = initRedisProxyManager();
            if (initialized != null) {
                this.redisProxyManager = initialized;
            }
        } catch (CallNotPermittedException open) {
            log.debug("Bucket4j Redis lazy re-init deferred while Redis circuit breaker is OPEN");
        } catch (Exception e) {
            closeDedicatedConnections();
            this.redisProxyManager = null;
            this.activeBackend = "bucket4j-local";
            log.warn("Bucket4j Redis {} failed, using local memory fallback: {}",
                    startup ? "init" : "lazy re-init", e.getMessage());
        } finally {
            initLock.unlock();
        }
    }

    /**
     * Connects Bucket4j to the Spring-managed Lettuce Redis client under CircuitBreaker protection.
     * Protected for deterministic unit testing of lazy re-initialization and failover.
     */
    protected ProxyManager<byte[]> initRedisProxyManager() {
        RedisConnectionFactory factory = redisConnectionFactoryProvider.getIfAvailable();
        if (!(factory instanceof LettuceConnectionFactory lcf)) {
            log.info("Bucket4j rate limiter: LettuceConnectionFactory unavailable, using local fallback");
            return null;
        }
        AbstractRedisClient nativeClient = lcf.getNativeClient();
        if (nativeClient == null) {
            log.info("Bucket4j rate limiter: native Lettuce client unavailable, using local fallback");
            return null;
        }
        ExpirationAfterWriteStrategy expiration = ExpirationAfterWriteStrategy
                .basedOnTimeForRefillingBucketUpToMax(Duration.ofMinutes(2));
        if (nativeClient instanceof RedisClusterClient rcc) {
            return redisCircuitBreaker.executeSupplier(() -> {
                StatefulRedisClusterConnection<byte[], byte[]> conn = rcc.connect(ByteArrayCodec.INSTANCE);
                this.clusterConn = conn;
                ProxyManager<byte[]> pm = Bucket4jLettuce.casBasedBuilder(conn)
                        .expirationAfterWrite(expiration)
                        .build();
                this.activeBackend = "bucket4j-redis-cluster";
                log.info("Bucket4j distributed Redis rate limiter initialized (cluster topology)");
                return pm;
            });
        }
        if (nativeClient instanceof RedisClient rc) {
            RedisSentinelConfiguration sentinelCfg = lcf.getSentinelConfiguration();
            if (sentinelCfg != null && sentinelCfg.getMaster() != null && !sentinelCfg.getSentinels().isEmpty()) {
                String fallbackPwd = lcf.getStandaloneConfiguration() != null
                        && lcf.getStandaloneConfiguration().getPassword().isPresent()
                        ? new String(lcf.getStandaloneConfiguration().getPassword().get())
                        : null;
                RedisURI sentinelUri = buildSentinelUri(sentinelCfg, sentinelCfg.getDatabase(), fallbackPwd);
                return redisCircuitBreaker.executeSupplier(() -> {
                    StatefulRedisConnection<byte[], byte[]> conn = rc.connect(ByteArrayCodec.INSTANCE, sentinelUri);
                    this.standaloneConn = conn;
                    ProxyManager<byte[]> pm = Bucket4jLettuce.casBasedBuilder(conn)
                            .expirationAfterWrite(expiration)
                            .build();
                    this.activeBackend = "bucket4j-redis-sentinel";
                    log.info("Bucket4j distributed Redis rate limiter initialized (sentinel topology, master={})",
                            sentinelCfg.getMaster().getName());
                    return pm;
                });
            }
            return redisCircuitBreaker.executeSupplier(() -> {
                StatefulRedisConnection<byte[], byte[]> conn = rc.connect(ByteArrayCodec.INSTANCE);
                this.standaloneConn = conn;
                ProxyManager<byte[]> pm = Bucket4jLettuce.casBasedBuilder(conn)
                        .expirationAfterWrite(expiration)
                        .build();
                this.activeBackend = "bucket4j-redis-lettuce-shared";
                log.info("Bucket4j distributed Redis rate limiter initialized (reusing Spring Lettuce client)");
                return pm;
            });
        }
        return null;
    }

    protected long currentTimeMillis() {
        return System.currentTimeMillis();
    }

    protected void markActiveBackend(String backend) {
        if (backend != null && !backend.isBlank()) {
            this.activeBackend = backend;
        }
    }

    private void closeDedicatedConnections() {
        StatefulRedisConnection<byte[], byte[]> sc = this.standaloneConn;
        this.standaloneConn = null;
        try { if (sc != null) sc.close(); } catch (Exception ignored) {}
        StatefulRedisClusterConnection<byte[], byte[]> cc = this.clusterConn;
        this.clusterConn = null;
        try { if (cc != null) cc.close(); } catch (Exception ignored) {}
    }

    private RedisURI buildSentinelUri(RedisSentinelConfiguration cfg, int database, String fallbackPassword) {
        RedisURI.Builder builder = RedisURI.builder()
                .withSentinelMasterId(cfg.getMaster().getName())
                .withDatabase(Math.max(0, database));
        char[] sentinelPwd = (cfg.getSentinelPassword() != null && cfg.getSentinelPassword().isPresent())
                ? cfg.getSentinelPassword().get()
                : null;
        for (RedisNode node : cfg.getSentinels()) {
            String host = node.getHost() != null ? node.getHost() : "127.0.0.1";
            int port = node.getPort() != null ? node.getPort() : 26379;
            RedisURI.Builder nodeBuilder = RedisURI.Builder.redis(host, port);
            if (sentinelPwd != null && sentinelPwd.length > 0) {
                nodeBuilder.withPassword(sentinelPwd);
            }
            builder.withSentinel(nodeBuilder.build());
        }
        if (cfg.getPassword() != null && cfg.getPassword().isPresent()) {
            builder.withPassword(cfg.getPassword().get());
        } else if (fallbackPassword != null && !fallbackPassword.isEmpty()) {
            builder.withPassword(fallbackPassword.toCharArray());
        }
        return builder.build();
    }

    @PreDestroy
    public void shutdown() {
        // Close only our dedicated ByteArrayCodec connections; Spring owns the shared AbstractRedisClient lifecycle.
        this.shuttingDown = true;
        initLock.lock();
        try {
            this.redisProxyManager = null;
            closeDedicatedConnections();
        } finally {
            initLock.unlock();
        }
    }

    public RateLimitResult tryConsume(Tier tier, String clientKey) {
        if (!enabled) {
            return new RateLimitResult(true, limitFor(tier), 0L, tier);
        }
        String keyHash = DbEncryptionEngine.sha256Hex((tier.name() + ":" + clientKey).getBytes(StandardCharsets.UTF_8));
        BucketConfiguration cfg = configFor(tier);
        ConsumptionProbe probe;

        ProxyManager<byte[]> activeProxy = this.redisProxyManager;
        if (activeProxy == null && redisEnabled) {
            maybeLazyReinit();
            activeProxy = this.redisProxyManager;
        }

        if (activeProxy != null) {
            final ProxyManager<byte[]> pm = activeProxy;
            try {
                byte[] redisKey = ("yq:hq:b4j:" + tier.name().toLowerCase() + ":" + keyHash).getBytes(StandardCharsets.UTF_8);
                probe = redisCircuitBreaker.executeSupplier(() -> {
                    Bucket bucket = pm.builder().build(redisKey, () -> cfg);
                    return bucket.tryConsumeAndReturnRemaining(1);
                });
            } catch (CallNotPermittedException open) {
                probe = consumeLocal(keyHash, cfg);
            } catch (Exception e) {
                log.warn("Bucket4j Redis consume fallback to local memory: {}", e.getMessage());
                probe = consumeLocal(keyHash, cfg);
            }
        } else {
            probe = consumeLocal(keyHash, cfg);
        }

        if (probe.isConsumed()) {
            return new RateLimitResult(true, probe.getRemainingTokens(), 0L, tier);
        }
        blockedTotal.incrementAndGet();
        long waitSec = Math.max(1L, (long) Math.ceil(probe.getNanosToWaitForRefill() / 1_000_000_000.0));
        return new RateLimitResult(false, 0L, waitSec, tier);
    }

    private ConsumptionProbe consumeLocal(String keyHash, BucketConfiguration cfg) {
        Bucket bucket = localBuckets.get(keyHash, k -> {
            var builder = Bucket.builder();
            for (Bandwidth bw : cfg.getBandwidths()) {
                builder.addLimit(bw);
            }
            return builder.build();
        });
        return bucket.tryConsumeAndReturnRemaining(1);
    }

    private BucketConfiguration configFor(Tier tier) {
        long cap = limitFor(tier);
        Bandwidth limit = Bandwidth.builder()
                .capacity(cap)
                .refillGreedy(cap, Duration.ofMinutes(1))
                .build();
        return BucketConfiguration.builder().addLimit(limit).build();
    }

    public long limitFor(Tier tier) {
        return switch (tier) {
            case AUTH -> authPerMin;
            case HEAVY -> heavyPerMin;
            case API_GENERAL -> generalPerMin;
            case DEVICE_ONLINE -> deviceOnlinePerMin;
        };
    }

    public Map<String, Object> getTelemetry() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", enabled);
        m.put("backend", redisProxyManager != null ? activeBackend : "bucket4j-local");
        m.put("circuit_breaker_state", redisCircuitBreaker.getState().name());
        m.put("blocked_total", blockedTotal.get());
        m.put("policies", Map.of(
                "auth_per_min", authPerMin,
                "heavy_per_min", heavyPerMin,
                "general_per_min", generalPerMin,
                "device_online_per_min", deviceOnlinePerMin
        ));
        return m;
    }
}
