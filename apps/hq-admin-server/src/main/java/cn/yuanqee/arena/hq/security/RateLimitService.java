package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.BucketConfiguration;
import io.github.bucket4j.ConsumptionProbe;
import io.github.bucket4j.distributed.ExpirationAfterWriteStrategy;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import io.github.bucket4j.redis.lettuce.Bucket4jLettuce;
import io.lettuce.core.AbstractRedisClient;
import io.lettuce.core.RedisClient;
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
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Distributed token-bucket rate limiter backed by Bucket4j + Spring-managed Lettuce RedisConnectionFactory
 * (supports standalone, Sentinel, and Cluster topologies without duplicating client pools),
 * with automatic bounded local-memory fallback when Redis is disabled or temporarily unavailable.
 */
@Service
public class RateLimitService {

    private static final Logger log = LoggerFactory.getLogger(RateLimitService.class);

    public enum Tier {
        AUTH,
        HEAVY,
        API_GENERAL
    }

    public record RateLimitResult(boolean allowed, long remainingTokens, long retryAfterSeconds, Tier tier) {}

    private final ObjectProvider<RedisConnectionFactory> redisConnectionFactoryProvider;
    private final boolean enabled;
    private final boolean redisEnabled;
    private final long authPerMin;
    private final long heavyPerMin;
    private final long generalPerMin;

    private StatefulRedisConnection<byte[], byte[]> standaloneConn;
    private StatefulRedisClusterConnection<byte[], byte[]> clusterConn;
    private ProxyManager<byte[]> redisProxyManager;

    private final ConcurrentHashMap<String, Bucket> localBuckets = new ConcurrentHashMap<>();
    private final AtomicLong blockedTotal = new AtomicLong();

    public RateLimitService(
            ObjectProvider<RedisConnectionFactory> redisConnectionFactoryProvider,
            @Value("${yq.hq.rate-limit.enabled:true}") boolean enabled,
            @Value("${yq.hq.redis-enabled:true}") boolean redisEnabled,
            @Value("${yq.hq.rate-limit.auth-per-min:25}") long authPerMin,
            @Value("${yq.hq.rate-limit.heavy-per-min:30}") long heavyPerMin,
            @Value("${yq.hq.rate-limit.general-per-min:240}") long generalPerMin
    ) {
        this.redisConnectionFactoryProvider = redisConnectionFactoryProvider;
        this.enabled = enabled;
        this.redisEnabled = redisEnabled;
        this.authPerMin = Math.max(1, authPerMin);
        this.heavyPerMin = Math.max(1, heavyPerMin);
        this.generalPerMin = Math.max(1, generalPerMin);
    }

    @PostConstruct
    public void init() {
        if (!enabled || !redisEnabled) {
            return;
        }
        try {
            RedisConnectionFactory factory = redisConnectionFactoryProvider.getIfAvailable();
            if (!(factory instanceof LettuceConnectionFactory lcf)) {
                log.info("Bucket4j rate limiter: LettuceConnectionFactory unavailable, using local fallback");
                return;
            }
            AbstractRedisClient nativeClient = lcf.getNativeClient();
            if (nativeClient == null) {
                log.info("Bucket4j rate limiter: native Lettuce client unavailable, using local fallback");
                return;
            }
            ExpirationAfterWriteStrategy expiration = ExpirationAfterWriteStrategy
                    .basedOnTimeForRefillingBucketUpToMax(Duration.ofMinutes(2));
            if (nativeClient instanceof RedisClusterClient rcc) {
                this.clusterConn = rcc.connect(ByteArrayCodec.INSTANCE);
                this.redisProxyManager = Bucket4jLettuce.casBasedBuilder(this.clusterConn)
                        .expirationAfterWrite(expiration)
                        .build();
                log.info("Bucket4j distributed Redis rate limiter initialized (cluster topology)");
            } else if (nativeClient instanceof RedisClient rc) {
                this.standaloneConn = rc.connect(ByteArrayCodec.INSTANCE);
                this.redisProxyManager = Bucket4jLettuce.casBasedBuilder(this.standaloneConn)
                        .expirationAfterWrite(expiration)
                        .build();
                log.info("Bucket4j distributed Redis rate limiter initialized (reusing Spring Lettuce client)");
            }
        } catch (Exception e) {
            log.warn("Bucket4j Redis init failed, using local memory fallback: {}", e.getMessage());
            this.redisProxyManager = null;
        }
    }

    @PreDestroy
    public void shutdown() {
        // Close only our dedicated ByteArrayCodec connections; Spring owns the shared AbstractRedisClient lifecycle.
        try { if (standaloneConn != null) standaloneConn.close(); } catch (Exception ignored) {}
        try { if (clusterConn != null) clusterConn.close(); } catch (Exception ignored) {}
    }

    public RateLimitResult tryConsume(Tier tier, String clientKey) {
        if (!enabled) {
            return new RateLimitResult(true, limitFor(tier), 0L, tier);
        }
        String keyHash = DbEncryptionEngine.sha256Hex((tier.name() + ":" + clientKey).getBytes(StandardCharsets.UTF_8));
        BucketConfiguration cfg = configFor(tier);
        ConsumptionProbe probe;

        if (redisProxyManager != null) {
            try {
                byte[] redisKey = ("yq:hq:b4j:" + tier.name().toLowerCase() + ":" + keyHash).getBytes(StandardCharsets.UTF_8);
                Bucket bucket = redisProxyManager.builder().build(redisKey, () -> cfg);
                probe = bucket.tryConsumeAndReturnRemaining(1);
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
        if (localBuckets.size() > 10_000) {
            localBuckets.clear();
        }
        Bucket bucket = localBuckets.computeIfAbsent(keyHash, k -> {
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
        };
    }

    public Map<String, Object> getTelemetry() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", enabled);
        m.put("backend", redisProxyManager != null ? "bucket4j-redis-lettuce-shared" : "bucket4j-local");
        m.put("blocked_total", blockedTotal.get());
        m.put("policies", Map.of(
                "auth_per_min", authPerMin,
                "heavy_per_min", heavyPerMin,
                "general_per_min", generalPerMin
        ));
        return m;
    }
}
