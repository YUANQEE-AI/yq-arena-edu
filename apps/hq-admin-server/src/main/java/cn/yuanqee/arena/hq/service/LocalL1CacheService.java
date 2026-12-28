package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.tenant.TenantContext;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.stats.CacheStats;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.cache.CaffeineCacheMetrics;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Supplier;

/**
 * Bounded short-TTL Caffeine L1 cache with atomic per-key Singleflight computation to prevent cache stampedes
 * on hot read endpoints (dashboard overview, course pack catalog, Ed25519 public key).
 * Cross-replica invalidation is broadcast through Redis Pub/Sub CONTROL_CHANNEL.
 */
@Service
public class LocalL1CacheService {

    private static final String KEY_OVERVIEW = "overview";
    private static final String KEY_PACKS = "packs";
    private static final String KEY_PUBKEY = "public_key";

    private final Cache<String, Map<String, Object>> overviewCache;
    private final Cache<String, Map<String, Object>> coursePacksCache;
    private final Cache<String, Map<String, Object>> publicKeyCache;

    public LocalL1CacheService(MeterRegistry meterRegistry) {
        this.overviewCache = Caffeine.newBuilder()
                .expireAfterWrite(Duration.ofSeconds(10))
                .maximumSize(128)
                .recordStats()
                .build();
        this.coursePacksCache = Caffeine.newBuilder()
                .expireAfterWrite(Duration.ofSeconds(30))
                .maximumSize(128)
                .recordStats()
                .build();
        this.publicKeyCache = Caffeine.newBuilder()
                .expireAfterWrite(Duration.ofMinutes(10))
                .maximumSize(4)
                .recordStats()
                .build();

        CaffeineCacheMetrics.monitor(meterRegistry, overviewCache, "hq_l1_overview");
        CaffeineCacheMetrics.monitor(meterRegistry, coursePacksCache, "hq_l1_course_packs");
        CaffeineCacheMetrics.monitor(meterRegistry, publicKeyCache, "hq_l1_public_key");
    }

    public Map<String, Object> getOrLoadOverview(boolean refresh, Supplier<Map<String, Object>> loader) {
        String key = KEY_OVERVIEW + ":" + TenantContext.currentCacheScopeKey();
        if (refresh) {
            overviewCache.invalidate(key);
        }
        return overviewCache.get(key, k -> loader.get());
    }

    public Map<String, Object> getOrLoadPacks(Supplier<Map<String, Object>> loader) {
        String key = KEY_PACKS + ":" + TenantContext.currentCacheScopeKey();
        return coursePacksCache.get(key, k -> loader.get());
    }

    public Map<String, Object> getOrLoadPublicKey(Supplier<Map<String, Object>> loader) {
        return publicKeyCache.get(KEY_PUBKEY, k -> loader.get());
    }

    public void evictBusinessCachesLocal() {
        overviewCache.invalidateAll();
        coursePacksCache.invalidateAll();
    }

    public Map<String, Object> getTelemetry() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("overview", statsOf(overviewCache));
        out.put("course_packs", statsOf(coursePacksCache));
        out.put("public_key", statsOf(publicKeyCache));
        return out;
    }

    private static Map<String, Object> statsOf(Cache<String, ?> cache) {
        CacheStats s = cache.stats();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("hits", s.hitCount());
        m.put("misses", s.missCount());
        m.put("hit_rate_pct", Math.round(s.hitRate() * 1000.0) / 10.0);
        m.put("evictions", s.evictionCount());
        m.put("estimated_size", cache.estimatedSize());
        return m;
    }
}
