package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Redis 7 middleware service powering:
 *  1. Encrypted distributed admin sessions & instant token revocation on logout/password-change
 *  2. Atomic login brute-force lockout & school heartbeat rate-limiting
 *  3. Real-time school node online presence tracking with 90s TTL
 *  4. Encrypted dashboard overview cache (30s TTL) with write-through eviction
 *  5. Cloud control Pub/Sub event bus (yq:hq:channel:control)
 */
@Service
public class RedisMiddlewareService {

    private static final Logger log = LoggerFactory.getLogger(RedisMiddlewareService.class);

    public static final String CONTROL_CHANNEL = "yq:hq:channel:control";
    private static final String PREFIX_SESSION = "yq:hq:session:";
    private static final String PREFIX_USER_SESSIONS = "yq:hq:user:sessions:";
    private static final String PREFIX_LOGIN_FAIL = "yq:hq:ratelimit:login:fail:";
    private static final String PREFIX_LOGIN_LOCK = "yq:hq:ratelimit:login:lock:";
    private static final String PREFIX_HB_RATE = "yq:hq:ratelimit:hb:";
    private static final String PREFIX_NODE_ONLINE = "yq:hq:node:online:";
    private static final String KEY_OVERVIEW_CACHE = "yq:hq:cache:overview";

    private static final Duration SESSION_TTL = Duration.ofHours(24);
    private static final Duration NODE_ONLINE_TTL = Duration.ofSeconds(90);
    private static final Duration OVERVIEW_CACHE_TTL = Duration.ofSeconds(30);
    private static final Duration LOGIN_FAIL_WINDOW = Duration.ofMinutes(15);
    private static final Duration LOGIN_LOCK_TTL = Duration.ofMinutes(5);
    private static final int HEARTBEAT_MAX_PER_MINUTE = 120;

    private final StringRedisTemplate redis;
    private final DbEncryptionEngine encryptionEngine;
    private final ObjectMapper objectMapper;
    private final boolean redisEnabled;

    // Lightweight local fallback & observability counters
    private final Set<String> fallbackActiveSessions = ConcurrentHashMap.newKeySet();
    private final Set<String> fallbackRevokedSessions = ConcurrentHashMap.newKeySet();
    private final Deque<Map<String, Object>> recentPubSubEvents = new ConcurrentLinkedDeque<>();
    private final AtomicLong cacheHits = new AtomicLong();
    private final AtomicLong cacheMisses = new AtomicLong();
    private final AtomicLong pubSubPublished = new AtomicLong();
    private final AtomicLong pubSubReceived = new AtomicLong();

    public RedisMiddlewareService(
            ObjectProvider<StringRedisTemplate> redisProvider,
            DbEncryptionEngine encryptionEngine,
            ObjectMapper objectMapper,
            @Value("${yq.hq.redis-enabled:true}") boolean redisEnabled
    ) {
        this.redis = redisProvider.getIfAvailable();
        this.encryptionEngine = encryptionEngine;
        this.objectMapper = objectMapper;
        this.redisEnabled = redisEnabled && this.redis != null;
    }

    public boolean isEnabled() {
        return redisEnabled;
    }

    // ==================== 1. 分布式加密会话与即时吊销 ====================

    public void registerSession(String token, String uid, String username) {
        String tokenHash = tokenHash(token);
        if (!redisEnabled) {
            fallbackRevokedSessions.remove(tokenHash);
            fallbackActiveSessions.add(tokenHash);
            return;
        }
        try {
            String plain = objectMapper.writeValueAsString(Map.of(
                    "uid", uid,
                    "username", username,
                    "issued_at", Instant.now().toString()
            ));
            String encrypted = encryptionEngine.encryptString(plain);
            redis.opsForValue().set(PREFIX_SESSION + tokenHash, encrypted, SESSION_TTL);
            String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
            redis.opsForSet().add(userSetKey, tokenHash);
            redis.expire(userSetKey, SESSION_TTL);
        } catch (Exception e) {
            log.warn("Redis registerSession fallback: {}", e.getMessage());
            fallbackActiveSessions.add(tokenHash);
        }
    }

    public boolean isSessionActive(String token) {
        if (token == null || token.isBlank()) return false;
        String tokenHash = tokenHash(token);
        if (!redisEnabled) {
            return !fallbackRevokedSessions.contains(tokenHash);
        }
        try {
            Boolean exists = redis.hasKey(PREFIX_SESSION + tokenHash);
            return Boolean.TRUE.equals(exists);
        } catch (Exception e) {
            log.warn("Redis isSessionActive fallback: {}", e.getMessage());
            return !fallbackRevokedSessions.contains(tokenHash);
        }
    }

    public void revokeSession(String token, String uid) {
        if (token == null || token.isBlank()) return;
        String tokenHash = tokenHash(token);
        fallbackActiveSessions.remove(tokenHash);
        fallbackRevokedSessions.add(tokenHash);
        if (!redisEnabled) return;
        try {
            redis.delete(PREFIX_SESSION + tokenHash);
            if (uid != null && !uid.isBlank()) {
                String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
                redis.opsForSet().remove(userSetKey, tokenHash);
            }
        } catch (Exception e) {
            log.warn("Redis revokeSession warning: {}", e.getMessage());
        }
    }

    public void revokeAllUserSessions(String uid) {
        if (!redisEnabled || uid == null || uid.isBlank()) return;
        try {
            String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
            Set<String> hashes = redis.opsForSet().members(userSetKey);
            if (hashes != null && !hashes.isEmpty()) {
                List<String> keys = hashes.stream().map(h -> PREFIX_SESSION + h).toList();
                redis.delete(keys);
            }
            redis.delete(userSetKey);
        } catch (Exception e) {
            log.warn("Redis revokeAllUserSessions warning: {}", e.getMessage());
        }
    }

    // ==================== 2. 登录防爆破与校端心跳限流 ====================

    public long getLoginLockRemainingSeconds(String usernameHash) {
        if (!redisEnabled) return 0L;
        try {
            Long ttl = redis.getExpire(PREFIX_LOGIN_LOCK + usernameHash);
            return ttl != null && ttl > 0 ? ttl : 0L;
        } catch (Exception e) {
            return 0L;
        }
    }

    public long recordLoginFailure(String usernameHash) {
        if (!redisEnabled) return 0L;
        try {
            String failKey = PREFIX_LOGIN_FAIL + usernameHash;
            Long count = redis.opsForValue().increment(failKey);
            redis.expire(failKey, LOGIN_FAIL_WINDOW);
            if (count != null && count >= 5) {
                redis.opsForValue().set(PREFIX_LOGIN_LOCK + usernameHash, "1", LOGIN_LOCK_TTL);
            }
            return count != null ? count : 1L;
        } catch (Exception e) {
            return 0L;
        }
    }

    public void clearLoginFailures(String usernameHash) {
        if (!redisEnabled) return;
        try {
            redis.delete(List.of(PREFIX_LOGIN_FAIL + usernameHash, PREFIX_LOGIN_LOCK + usernameHash));
        } catch (Exception ignored) {}
    }

    public boolean allowSchoolHeartbeat(String serialHash) {
        if (!redisEnabled) return true;
        try {
            String key = PREFIX_HB_RATE + serialHash;
            Long count = redis.opsForValue().increment(key);
            if (count != null && count == 1L) {
                redis.expire(key, Duration.ofMinutes(1));
            }
            return count == null || count <= HEARTBEAT_MAX_PER_MINUTE;
        } catch (Exception e) {
            return true;
        }
    }

    // ==================== 3. 校端实时在线心跳 TTL 感知 ====================

    public void touchNodeOnline(String orgId, String clientVersion, int onlineSeats) {
        if (!redisEnabled) return;
        try {
            String plain = objectMapper.writeValueAsString(Map.of(
                    "org_id", orgId,
                    "client_version", clientVersion != null ? clientVersion : "2.0.0",
                    "online_seats", onlineSeats,
                    "last_seen", Instant.now().toString()
            ));
            redis.opsForValue().set(PREFIX_NODE_ONLINE + orgId, encryptionEngine.encryptString(plain), NODE_ONLINE_TTL);
        } catch (Exception e) {
            log.warn("Redis touchNodeOnline warning: {}", e.getMessage());
        }
    }

    public Set<String> getLiveOnlineOrgIds() {
        if (!redisEnabled) return Set.of();
        try {
            Set<String> keys = redis.keys(PREFIX_NODE_ONLINE + "*");
            if (keys == null || keys.isEmpty()) return Set.of();
            Set<String> ids = new HashSet<>();
            for (String k : keys) {
                ids.add(k.substring(PREFIX_NODE_ONLINE.length()));
            }
            return ids;
        } catch (Exception e) {
            return Set.of();
        }
    }

    // ==================== 4. 总部大盘 AES-256-GCM 密文缓存 ====================

    public Optional<Map<String, Object>> getCachedOverview() {
        if (!redisEnabled) {
            cacheMisses.incrementAndGet();
            return Optional.empty();
        }
        try {
            String enc = redis.opsForValue().get(KEY_OVERVIEW_CACHE);
            if (enc == null || enc.isBlank()) {
                cacheMisses.incrementAndGet();
                return Optional.empty();
            }
            String plain = encryptionEngine.decryptString(enc);
            Map<String, Object> parsed = objectMapper.readValue(plain, new TypeReference<>() {});
            cacheHits.incrementAndGet();
            return Optional.of(parsed);
        } catch (Exception e) {
            cacheMisses.incrementAndGet();
            return Optional.empty();
        }
    }

    public void putCachedOverview(Map<String, Object> overview) {
        if (!redisEnabled) return;
        try {
            String json = objectMapper.writeValueAsString(overview);
            redis.opsForValue().set(KEY_OVERVIEW_CACHE, encryptionEngine.encryptString(json), OVERVIEW_CACHE_TTL);
        } catch (Exception e) {
            log.warn("Redis putCachedOverview warning: {}", e.getMessage());
        }
    }

    public long evictBusinessCaches() {
        if (!redisEnabled) return 0L;
        try {
            Boolean deleted = redis.delete(KEY_OVERVIEW_CACHE);
            return Boolean.TRUE.equals(deleted) ? 1L : 0L;
        } catch (Exception e) {
            return 0L;
        }
    }

    // ==================== 5. 云端控制 Pub/Sub 事件总线 ====================

    public void publishControlEvent(String eventType, String orgId, String commandId, String summary) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("event_type", eventType);
        event.put("org_id", orgId);
        event.put("command_id", commandId);
        event.put("summary", summary);
        event.put("ts", Instant.now().toString());
        pubSubPublished.incrementAndGet();

        if (!redisEnabled) {
            recordPubSubReceived(event);
            return;
        }
        try {
            String payload = objectMapper.writeValueAsString(event);
            redis.convertAndSend(CONTROL_CHANNEL, payload);
        } catch (Exception e) {
            log.warn("Redis publishControlEvent warning: {}", e.getMessage());
            recordPubSubReceived(event);
        }
    }

    public void onPubSubMessage(String rawMessage) {
        try {
            Map<String, Object> parsed = objectMapper.readValue(rawMessage, new TypeReference<>() {});
            recordPubSubReceived(parsed);
        } catch (Exception ignored) {}
    }

    private void recordPubSubReceived(Map<String, Object> event) {
        pubSubReceived.incrementAndGet();
        recentPubSubEvents.addFirst(event);
        while (recentPubSubEvents.size() > 15) {
            recentPubSubEvents.pollLast();
        }
    }

    // ==================== 6. Redis 中间件实时遥测 ====================

    public Map<String, Object> getTelemetry() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", redisEnabled);
        m.put("channel", CONTROL_CHANNEL);
        m.put("encrypted_values", true);
        m.put("cache_hits", cacheHits.get());
        m.put("cache_misses", cacheMisses.get());
        m.put("pubsub_published", pubSubPublished.get());
        m.put("pubsub_received", pubSubReceived.get());
        m.put("recent_events", new ArrayList<>(recentPubSubEvents));

        if (!redisEnabled) {
            m.put("connected", false);
            m.put("mode", "测试内存降级模式");
            m.put("redis_version", "N/A (Test Mode)");
            m.put("ping_ms", 0);
            m.put("used_memory_human", "0 B");
            m.put("active_sessions", fallbackActiveSessions.size());
            m.put("live_online_nodes", 0);
            m.put("cached_keys", 0);
            return m;
        }

        try {
            long t0 = System.nanoTime();
            String pong = redis.execute((RedisConnection conn) -> conn.ping());
            double pingMs = Math.round(((System.nanoTime() - t0) / 1_000_000.0) * 100.0) / 100.0;

            Properties serverInfo = redis.execute((RedisConnection conn) -> conn.serverCommands().info("server"));
            Properties memInfo = redis.execute((RedisConnection conn) -> conn.serverCommands().info("memory"));
            String version = serverInfo != null ? serverInfo.getProperty("redis_version", "7.x") : "7.x";
            String usedMem = memInfo != null ? memInfo.getProperty("used_memory_human", "—") : "—";

            Set<String> sessKeys = redis.keys(PREFIX_SESSION + "*");
            Set<String> onlineKeys = redis.keys(PREFIX_NODE_ONLINE + "*");
            Set<String> allYqKeys = redis.keys("yq:hq:*");

            m.put("connected", "PONG".equalsIgnoreCase(pong));
            m.put("mode", "Docker Redis 7 密码鉴权 + AOF 持久化");
            m.put("redis_version", "Redis " + version);
            m.put("ping_ms", pingMs);
            m.put("used_memory_human", usedMem);
            m.put("active_sessions", sessKeys != null ? sessKeys.size() : 0);
            m.put("live_online_nodes", onlineKeys != null ? onlineKeys.size() : 0);
            m.put("cached_keys", allYqKeys != null ? allYqKeys.size() : 0);
        } catch (Exception e) {
            m.put("connected", false);
            m.put("mode", "Redis 连接异常（自动降级保护中）");
            m.put("redis_version", "Unavailable");
            m.put("ping_ms", -1);
            m.put("used_memory_human", "—");
            m.put("active_sessions", 0);
            m.put("live_online_nodes", 0);
            m.put("cached_keys", 0);
        }
        return m;
    }

    private String tokenHash(String token) {
        return DbEncryptionEngine.sha256Hex(token.trim().getBytes(StandardCharsets.UTF_8));
    }
}
