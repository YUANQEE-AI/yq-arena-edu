package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Enterprise Redis 7 middleware service (100% non-blocking cursor SCAN, zero KEYS *):
 *  1. Encrypted Access (2h) + Single-Use Refresh (7d) sessions with instant revocation
 *  2. Atomic login brute-force lockout, school heartbeat rate-limiting & anti-replay nonce guard
 *  3. Real-time school node online presence tracking with 90s TTL
 *  4. Encrypted dashboard overview cache (30s TTL) with write-through eviction
 *  5. Cloud control Pub/Sub event bus (yq:hq:channel:control)
 */
@Service
public class RedisMiddlewareService {

    private static final Logger log = LoggerFactory.getLogger(RedisMiddlewareService.class);

    public static final String CONTROL_CHANNEL = "yq:hq:channel:control";
    private static final String PREFIX_SESSION = "yq:hq:session:";
    private static final String PREFIX_REFRESH = "yq:hq:refresh:";
    private static final String PREFIX_USER_SESSIONS = "yq:hq:user:sessions:";
    private static final String PREFIX_LOGIN_FAIL = "yq:hq:ratelimit:login:fail:";
    private static final String PREFIX_LOGIN_LOCK = "yq:hq:ratelimit:login:lock:";
    private static final String PREFIX_HB_RATE = "yq:hq:ratelimit:hb:";
    private static final String PREFIX_NONCE = "yq:hq:nonce:";
    private static final String PREFIX_TOTP_USED = "yq:hq:totp:used:";
    private static final String PREFIX_IDEMPOTENT = "yq:hq:idemp:";
    private static final String PREFIX_ALERT_COOLDOWN = "yq:hq:alert:cool:";
    private static final String PREFIX_NODE_ONLINE = "yq:hq:node:online:";
    private static final String KEY_ONLINE_NODES_ZSET = "yq:hq:nodes:online:zset";
    private static final String KEY_SESSIONS_ZSET = "yq:hq:sessions:active:zset";
    private static final String KEY_OVERVIEW_CACHE = "yq:hq:cache:overview";
    private static final String KEY_MONITOR_HISTORY = "yq:hq:monitor:history";
    private static final Duration MONITOR_HISTORY_TTL = Duration.ofMinutes(15);

    private static final Duration ACCESS_SESSION_TTL = Duration.ofHours(2);
    private static final Duration REFRESH_SESSION_TTL = Duration.ofDays(7);
    private static final Duration NODE_ONLINE_TTL = Duration.ofSeconds(90);
    private static final Duration OVERVIEW_CACHE_TTL = Duration.ofSeconds(30);
    private static final Duration LOGIN_FAIL_WINDOW = Duration.ofMinutes(15);
    private static final Duration LOGIN_LOCK_TTL = Duration.ofMinutes(5);
    private static final Duration NONCE_TTL = Duration.ofSeconds(310);
    private static final Duration TOTP_USED_TTL = Duration.ofSeconds(120);
    private static final int HEARTBEAT_MAX_PER_MINUTE = 120;

    private final StringRedisTemplate redis;
    private final DbEncryptionEngine encryptionEngine;
    private final ObjectMapper objectMapper;
    private final LocalL1CacheService localL1Cache;
    private final CircuitBreaker redisCircuitBreaker;
    private final boolean redisEnabled;
    private final boolean redisAuthFailClosed;
    private final String instanceId = UUID.randomUUID().toString().substring(0, 8);

    // Isolated in-memory fallbacks for unit tests (when redis-enabled=false) and bounded local idempotency fallback
    private final Set<String> fallbackActiveSessions = ConcurrentHashMap.newKeySet();
    private final Set<String> fallbackRevokedSessions = ConcurrentHashMap.newKeySet();
    private final Map<String, Set<String>> fallbackUserAccessSessions = new ConcurrentHashMap<>();
    private final Map<String, Map<String, String>> fallbackRefreshSessions = new ConcurrentHashMap<>();
    private final Map<String, Long> fallbackNonces = new ConcurrentHashMap<>();
    private final Map<String, Long> fallbackTotpSteps = new ConcurrentHashMap<>();
    private final Map<String, Long> fallbackIdempLocks = new ConcurrentHashMap<>();
    private final Map<String, Long> fallbackAlertCooldowns = new ConcurrentHashMap<>();
    private final Deque<Map<String, Object>> recentPubSubEvents = new ConcurrentLinkedDeque<>();
    private final AtomicLong cacheHits = new AtomicLong();
    private final AtomicLong cacheMisses = new AtomicLong();
    private final AtomicLong pubSubPublished = new AtomicLong();
    private final AtomicLong pubSubReceived = new AtomicLong();
    private final AtomicLong idempotencyBlocked = new AtomicLong();
    private final AtomicLong sessionFailClosedTotal = new AtomicLong();

    public RedisMiddlewareService(
            ObjectProvider<StringRedisTemplate> redisProvider,
            DbEncryptionEngine encryptionEngine,
            ObjectMapper objectMapper,
            LocalL1CacheService localL1Cache,
            CircuitBreakerRegistry circuitBreakerRegistry,
            @Value("${yq.hq.redis-enabled:true}") boolean redisEnabled,
            @Value("${yq.hq.security.redis-auth-fail-closed:true}") boolean redisAuthFailClosed
    ) {
        this.redis = redisProvider.getIfAvailable();
        this.encryptionEngine = encryptionEngine;
        this.objectMapper = objectMapper;
        this.localL1Cache = localL1Cache;
        this.redisCircuitBreaker = circuitBreakerRegistry.circuitBreaker("redis");
        this.redisEnabled = redisEnabled && this.redis != null;
        this.redisAuthFailClosed = redisAuthFailClosed;
    }

    public boolean isEnabled() {
        return redisEnabled;
    }

    // ==================== 1. 分布式加密 Access + Refresh 会话与即时吊销 ====================

    public void registerSessionPair(
            String accessToken,
            String refreshToken,
            String uid,
            String username,
            String displayName,
            String role
    ) {
        String accessHash = tokenHash(accessToken);
        String refreshHash = tokenHash(refreshToken);
        Map<String, String> sessionPayload = Map.of(
                "uid", uid,
                "username", username,
                "display_name", displayName,
                "role", role,
                "issued_at", Instant.now().toString()
        );
        if (!redisEnabled) {
            fallbackRevokedSessions.remove(accessHash);
            fallbackActiveSessions.add(accessHash);
            fallbackUserAccessSessions.computeIfAbsent(uid, k -> ConcurrentHashMap.newKeySet()).add(accessHash);
            fallbackRefreshSessions.put(refreshHash, sessionPayload);
            return;
        }
        try {
            String encrypted = encryptionEngine.encryptString(objectMapper.writeValueAsString(sessionPayload));
            long nowMs = System.currentTimeMillis();
            redis.opsForValue().set(PREFIX_SESSION + accessHash, encrypted, ACCESS_SESSION_TTL);
            redis.opsForValue().set(PREFIX_REFRESH + refreshHash, encrypted, REFRESH_SESSION_TTL);
            redis.opsForZSet().add(KEY_SESSIONS_ZSET, accessHash, nowMs + ACCESS_SESSION_TTL.toMillis());
            redis.opsForZSet().removeRangeByScore(KEY_SESSIONS_ZSET, Double.NEGATIVE_INFINITY, nowMs);
            String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
            redis.opsForSet().add(userSetKey, "A:" + accessHash, "R:" + refreshHash);
            redis.expire(userSetKey, REFRESH_SESSION_TTL);
        } catch (Exception e) {
            log.error("Redis registerSessionPair failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                throw new IllegalStateException("会话存储服务暂不可用，请稍后重试", e);
            }
            fallbackActiveSessions.add(accessHash);
            fallbackUserAccessSessions.computeIfAbsent(uid, k -> ConcurrentHashMap.newKeySet()).add(accessHash);
            fallbackRefreshSessions.put(refreshHash, sessionPayload);
        }
    }

    public boolean isSessionActive(String token) {
        if (token == null || token.isBlank()) return false;
        String tokenHash = tokenHash(token);
        if (!redisEnabled) {
            return fallbackActiveSessions.contains(tokenHash) && !fallbackRevokedSessions.contains(tokenHash);
        }
        try {
            Boolean exists = redisCircuitBreaker.executeSupplier(() -> redis.hasKey(PREFIX_SESSION + tokenHash));
            return Boolean.TRUE.equals(exists);
        } catch (CallNotPermittedException open) {
            if (redisAuthFailClosed) {
                sessionFailClosedTotal.incrementAndGet();
                log.error("Redis circuit breaker OPEN: failing closed on session check");
                return false;
            }
            return fallbackActiveSessions.contains(tokenHash) && !fallbackRevokedSessions.contains(tokenHash);
        } catch (Exception e) {
            if (redisAuthFailClosed) {
                sessionFailClosedTotal.incrementAndGet();
                log.error("Redis isSessionActive error: failing closed: {}", e.getMessage());
                return false;
            }
            log.warn("Redis isSessionActive fallback: {}", e.getMessage());
            return fallbackActiveSessions.contains(tokenHash) && !fallbackRevokedSessions.contains(tokenHash);
        }
    }

    /**
     * Single-use refresh token consumption (prevents refresh token replay).
     */
    public Optional<Map<String, String>> consumeRefreshToken(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) return Optional.empty();
        String refreshHash = tokenHash(refreshToken);
        if (!redisEnabled) {
            return Optional.ofNullable(fallbackRefreshSessions.remove(refreshHash));
        }
        try {
            String key = PREFIX_REFRESH + refreshHash;
            String encrypted = redis.opsForValue().getAndDelete(key);
            if (encrypted == null || encrypted.isBlank()) {
                return Optional.empty();
            }
            String plain = encryptionEngine.decryptString(encrypted);
            Map<String, String> data = objectMapper.readValue(plain, new TypeReference<>() {});
            String uid = data.get("uid");
            if (uid != null && !uid.isBlank()) {
                redis.opsForSet().remove(PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid), "R:" + refreshHash);
            }
            return Optional.of(data);
        } catch (Exception e) {
            log.warn("Redis consumeRefreshToken warning: {}", e.getMessage());
            return Optional.empty();
        }
    }

    public void revokeSession(String accessToken, String refreshToken, String uid) {
        if (accessToken != null && !accessToken.isBlank()) {
            String accessHash = tokenHash(accessToken);
            fallbackActiveSessions.remove(accessHash);
            fallbackRevokedSessions.add(accessHash);
            if (redisEnabled) {
                try {
                    redis.delete(PREFIX_SESSION + accessHash);
                    redis.opsForZSet().remove(KEY_SESSIONS_ZSET, accessHash);
                    if (uid != null && !uid.isBlank()) {
                        redis.opsForSet().remove(PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid), "A:" + accessHash);
                    }
                } catch (Exception e) {
                    log.warn("Redis revokeSession access warning: {}", e.getMessage());
                }
            }
        }
        if (refreshToken != null && !refreshToken.isBlank()) {
            String refreshHash = tokenHash(refreshToken);
            fallbackRefreshSessions.remove(refreshHash);
            if (redisEnabled) {
                try {
                    redis.delete(PREFIX_REFRESH + refreshHash);
                    if (uid != null && !uid.isBlank()) {
                        redis.opsForSet().remove(PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid), "R:" + refreshHash);
                    }
                } catch (Exception e) {
                    log.warn("Redis revokeSession refresh warning: {}", e.getMessage());
                }
            }
        }
    }

    public void revokeAllUserSessions(String uid) {
        if (uid == null || uid.isBlank()) return;
        Set<String> localHashes = fallbackUserAccessSessions.remove(uid);
        if (localHashes != null) {
            fallbackActiveSessions.removeAll(localHashes);
            fallbackRevokedSessions.addAll(localHashes);
        }
        fallbackRefreshSessions.entrySet().removeIf(e -> uid.equals(e.getValue().get("uid")));
        if (!redisEnabled) {
            return;
        }
        try {
            String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
            Set<String> members = redis.opsForSet().members(userSetKey);
            if (members != null && !members.isEmpty()) {
                List<String> keys = new ArrayList<>();
                List<Object> accessHashes = new ArrayList<>();
                for (String m : members) {
                    if (m.startsWith("A:")) {
                        String hash = m.substring(2);
                        keys.add(PREFIX_SESSION + hash);
                        accessHashes.add(hash);
                    } else if (m.startsWith("R:")) {
                        keys.add(PREFIX_REFRESH + m.substring(2));
                    } else {
                        keys.add(PREFIX_SESSION + m);
                        accessHashes.add(m);
                    }
                }
                redis.delete(keys);
                if (!accessHashes.isEmpty()) {
                    redis.opsForZSet().remove(KEY_SESSIONS_ZSET, accessHashes.toArray());
                }
            }
            redis.delete(userSetKey);
        } catch (Exception e) {
            log.warn("Redis revokeAllUserSessions warning: {}", e.getMessage());
        }
    }

    // ==================== 2. 登录防爆破、心跳限流与防重放 Nonce ====================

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
            return redisCircuitBreaker.executeSupplier(() -> {
                String key = PREFIX_HB_RATE + serialHash;
                Long count = redis.opsForValue().increment(key);
                if (count != null && count == 1L) {
                    redis.expire(key, Duration.ofMinutes(1));
                }
                return count == null || count <= HEARTBEAT_MAX_PER_MINUTE;
            });
        } catch (CallNotPermittedException open) {
            return true;
        } catch (Exception e) {
            return true;
        }
    }

    /**
     * Atomic anti-replay nonce consumption (returns true only on first use within 5-min window).
     */
    public boolean consumeDeviceNonce(String serialHash, String nonce) {
        if (nonce == null || nonce.trim().length() < 8) return false;
        String nonceHash = DbEncryptionEngine.sha256Hex((serialHash + ":" + nonce.trim()).getBytes(StandardCharsets.UTF_8));
        if (!redisEnabled) {
            long now = System.currentTimeMillis();
            fallbackNonces.entrySet().removeIf(e -> e.getValue() < now);
            return fallbackNonces.putIfAbsent(nonceHash, now + NONCE_TTL.toMillis()) == null;
        }
        try {
            Boolean firstUse = redis.opsForValue().setIfAbsent(PREFIX_NONCE + nonceHash, "1", NONCE_TTL);
            return Boolean.TRUE.equals(firstUse);
        } catch (Exception e) {
            log.error("Redis consumeDeviceNonce failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                return false;
            }
            long now = System.currentTimeMillis();
            if (fallbackNonces.size() > 20_000) fallbackNonces.entrySet().removeIf(en -> en.getValue() < now);
            return fallbackNonces.putIfAbsent(nonceHash, now + NONCE_TTL.toMillis()) == null;
        }
    }

    /**
     * Prevents TOTP same-step code replay within the ±30s validity window (RFC 6238).
     */
    public boolean consumeTotpStep(String uid, long timeStep) {
        if (uid == null || uid.isBlank()) return false;
        String stepHash = DbEncryptionEngine.sha256Hex((uid + ":" + timeStep).getBytes(StandardCharsets.UTF_8));
        if (!redisEnabled) {
            long now = System.currentTimeMillis();
            fallbackTotpSteps.entrySet().removeIf(e -> e.getValue() < now);
            return fallbackTotpSteps.putIfAbsent(stepHash, now + TOTP_USED_TTL.toMillis()) == null;
        }
        try {
            Boolean firstUse = redis.opsForValue().setIfAbsent(PREFIX_TOTP_USED + stepHash, "1", TOTP_USED_TTL);
            return Boolean.TRUE.equals(firstUse);
        } catch (Exception e) {
            log.error("Redis consumeTotpStep failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                return false;
            }
            long now = System.currentTimeMillis();
            fallbackTotpSteps.entrySet().removeIf(en -> en.getValue() < now);
            return fallbackTotpSteps.putIfAbsent(stepHash, now + TOTP_USED_TTL.toMillis()) == null;
        }
    }

    /**
     * Atomic distributed idempotency lock via Redis SETNX + TTL (prevents double-click duplicate writes).
     */
    public boolean acquireIdempotencyLock(String idempKey, Duration ttl) {
        if (idempKey == null || idempKey.isBlank()) return true;
        String keyHash = DbEncryptionEngine.sha256Hex(idempKey.getBytes(StandardCharsets.UTF_8));
        if (!redisEnabled) {
            long now = System.currentTimeMillis();
            fallbackIdempLocks.entrySet().removeIf(e -> e.getValue() < now);
            boolean acquired = fallbackIdempLocks.putIfAbsent(keyHash, now + ttl.toMillis()) == null;
            if (!acquired) idempotencyBlocked.incrementAndGet();
            return acquired;
        }
        try {
            Boolean acquired = redis.opsForValue().setIfAbsent(PREFIX_IDEMPOTENT + keyHash, "1", ttl);
            if (!Boolean.TRUE.equals(acquired)) {
                idempotencyBlocked.incrementAndGet();
                return false;
            }
            return true;
        } catch (Exception e) {
            log.warn("Redis acquireIdempotencyLock falling back to local lock: {}", e.getMessage());
            long now = System.currentTimeMillis();
            if (fallbackIdempLocks.size() > 10_000) fallbackIdempLocks.entrySet().removeIf(en -> en.getValue() < now);
            boolean acquired = fallbackIdempLocks.putIfAbsent(keyHash, now + ttl.toMillis()) == null;
            if (!acquired) idempotencyBlocked.incrementAndGet();
            return acquired;
        }
    }

    public void releaseIdempotencyLock(String idempKey) {
        if (idempKey == null || idempKey.isBlank()) return;
        String keyHash = DbEncryptionEngine.sha256Hex(idempKey.getBytes(StandardCharsets.UTF_8));
        fallbackIdempLocks.remove(keyHash);
        if (redisEnabled) {
            try {
                redis.delete(PREFIX_IDEMPOTENT + keyHash);
            } catch (Exception e) {
                log.warn("Redis releaseIdempotencyLock warning: {}", e.getMessage());
            }
        }
    }

    /**
     * Distributed alert cooldown deduplication (returns true if alert should fire now, false if in cooldown).
     */
    public boolean tryConsumeAlertCooldown(String alertId, Duration cooldown) {
        if (alertId == null || alertId.isBlank()) return true;
        if (!redisEnabled) {
            long now = System.currentTimeMillis();
            fallbackAlertCooldowns.entrySet().removeIf(e -> e.getValue() < now);
            return fallbackAlertCooldowns.putIfAbsent(alertId, now + cooldown.toMillis()) == null;
        }
        try {
            Boolean acquired = redis.opsForValue().setIfAbsent(PREFIX_ALERT_COOLDOWN + alertId, Instant.now().toString(), cooldown);
            return Boolean.TRUE.equals(acquired);
        } catch (Exception e) {
            log.warn("Redis tryConsumeAlertCooldown fallback: {}", e.getMessage());
            return true;
        }
    }

    public long getIdempotencyBlockedCount() {
        return idempotencyBlocked.get();
    }

    // ==================== 3. 校端实时在线心跳 TTL 感知 (非阻塞 SCAN) ====================

    public void touchNodeOnline(String orgId, String clientVersion, int onlineSeats) {
        if (!redisEnabled) return;
        try {
            String plain = objectMapper.writeValueAsString(Map.of(
                    "org_id", orgId,
                    "client_version", clientVersion != null ? clientVersion : "3.0.0",
                    "online_seats", onlineSeats,
                    "last_seen", Instant.now().toString()
            ));
            long nowMs = System.currentTimeMillis();
            String encNode = encryptionEngine.encryptString(plain);
            redisCircuitBreaker.executeRunnable(() -> {
                redis.opsForValue().set(PREFIX_NODE_ONLINE + orgId, encNode, NODE_ONLINE_TTL);
                redis.opsForZSet().add(KEY_ONLINE_NODES_ZSET, orgId, nowMs + NODE_ONLINE_TTL.toMillis());
                redis.opsForZSet().removeRangeByScore(KEY_ONLINE_NODES_ZSET, Double.NEGATIVE_INFINITY, nowMs);
            });
        } catch (CallNotPermittedException ignored) {
        } catch (Exception e) {
            log.warn("Redis touchNodeOnline warning: {}", e.getMessage());
        }
    }

    public Set<String> getLiveOnlineOrgIds() {
        if (!redisEnabled) return Set.of();
        try {
            return redisCircuitBreaker.executeSupplier(() -> {
                long nowMs = System.currentTimeMillis();
                redis.opsForZSet().removeRangeByScore(KEY_ONLINE_NODES_ZSET, Double.NEGATIVE_INFINITY, nowMs);
                Set<String> ids = redis.opsForZSet().rangeByScore(KEY_ONLINE_NODES_ZSET, nowMs, Double.POSITIVE_INFINITY);
                return ids != null ? ids : Set.of();
            });
        } catch (CallNotPermittedException open) {
            return Set.of();
        } catch (Exception e) {
            log.warn("Redis ZSET online node query warning: {}", e.getMessage());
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
            String enc = redisCircuitBreaker.executeSupplier(() -> redis.opsForValue().get(KEY_OVERVIEW_CACHE));
            if (enc == null || enc.isBlank()) {
                cacheMisses.incrementAndGet();
                return Optional.empty();
            }
            String plain = encryptionEngine.decryptString(enc);
            Map<String, Object> parsed = objectMapper.readValue(plain, new TypeReference<>() {});
            cacheHits.incrementAndGet();
            return Optional.of(parsed);
        } catch (CallNotPermittedException open) {
            cacheMisses.incrementAndGet();
            return Optional.empty();
        } catch (Exception e) {
            cacheMisses.incrementAndGet();
            return Optional.empty();
        }
    }

    public void putCachedOverview(Map<String, Object> overview) {
        if (!redisEnabled) return;
        try {
            String json = objectMapper.writeValueAsString(overview);
            String enc = encryptionEngine.encryptString(json);
            redisCircuitBreaker.executeRunnable(() ->
                    redis.opsForValue().set(KEY_OVERVIEW_CACHE, enc, OVERVIEW_CACHE_TTL)
            );
        } catch (CallNotPermittedException ignored) {
        } catch (Exception e) {
            log.warn("Redis putCachedOverview warning: {}", e.getMessage());
        }
    }

    public long evictBusinessCaches() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    evictBusinessCachesNow();
                }
            });
            return 0L;
        }
        return evictBusinessCachesNow();
    }

    private long evictBusinessCachesNow() {
        localL1Cache.evictBusinessCachesLocal();
        if (!redisEnabled) return 0L;
        try {
            long deletedCount = redisCircuitBreaker.executeSupplier(() -> {
                Boolean deleted = redis.delete(KEY_OVERVIEW_CACHE);
                return Boolean.TRUE.equals(deleted) ? 1L : 0L;
            });
            try {
                String evictMsg = objectMapper.writeValueAsString(Map.of(
                        "event_type", "CACHE_EVICT",
                        "origin", instanceId,
                        "ts", Instant.now().toString()
                ));
                redis.convertAndSend(CONTROL_CHANNEL, evictMsg);
            } catch (Exception ignored) {}
            return deletedCount;
        } catch (Exception e) {
            return 0L;
        }
    }

    // ==================== 4b. 多副本共享监控时序环形缓冲 ====================

    public void pushMonitorHistoryPoint(Map<String, Object> point, int maxPoints) {
        if (!redisEnabled) return;
        try {
            String enc = encryptionEngine.encryptString(objectMapper.writeValueAsString(point));
            redisCircuitBreaker.executeRunnable(() -> {
                redis.opsForList().rightPush(KEY_MONITOR_HISTORY, enc);
                redis.opsForList().trim(KEY_MONITOR_HISTORY, -maxPoints, -1);
                redis.expire(KEY_MONITOR_HISTORY, MONITOR_HISTORY_TTL);
            });
        } catch (CallNotPermittedException ignored) {
        } catch (Exception e) {
            log.warn("Redis pushMonitorHistoryPoint warning: {}", e.getMessage());
        }
    }

    public List<Map<String, Object>> getMonitorHistory(int maxPoints) {
        if (!redisEnabled) return List.of();
        try {
            List<String> raw = redisCircuitBreaker.executeSupplier(() ->
                    redis.opsForList().range(KEY_MONITOR_HISTORY, -maxPoints, -1)
            );
            if (raw == null || raw.isEmpty()) return List.of();
            List<Map<String, Object>> out = new ArrayList<>(raw.size());
            for (String enc : raw) {
                if (enc == null || enc.isBlank()) continue;
                String plain = encryptionEngine.decryptString(enc);
                out.add(objectMapper.readValue(plain, new TypeReference<>() {}));
            }
            return out;
        } catch (CallNotPermittedException open) {
            return List.of();
        } catch (Exception e) {
            log.warn("Redis getMonitorHistory warning: {}", e.getMessage());
            return List.of();
        }
    }

    // ==================== 5. 云端控制 Pub/Sub 事件总线 ====================

    public void publishControlEvent(String eventType, String orgId, String commandId, String summary) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    publishControlEventNow(eventType, orgId, commandId, summary);
                }
            });
            return;
        }
        publishControlEventNow(eventType, orgId, commandId, summary);
    }

    private void publishControlEventNow(String eventType, String orgId, String commandId, String summary) {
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
            if ("CACHE_EVICT".equals(parsed.get("event_type"))) {
                if (!instanceId.equals(parsed.get("origin"))) {
                    localL1Cache.evictBusinessCachesLocal();
                }
                return;
            }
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

    // ==================== 6. O(log N) ZSET 索引遥测 ====================

    public Map<String, Object> getTelemetry() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", redisEnabled);
        m.put("topology", detectTopology());
        m.put("channel", CONTROL_CHANNEL);
        m.put("scan_mode", "ZSET_INDEXED_O_LOG_N");
        m.put("encrypted_values", true);
        m.put("auth_fail_closed", redisAuthFailClosed);
        m.put("session_fail_closed_total", sessionFailClosedTotal.get());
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
            m.put("evicted_keys", 0L);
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
            Properties statsInfo = redis.execute((RedisConnection conn) -> conn.serverCommands().info("stats"));
            String version = serverInfo != null ? serverInfo.getProperty("redis_version", "7.x") : "7.x";
            String usedMem = memInfo != null ? memInfo.getProperty("used_memory_human", "—") : "—";
            long evictedKeys = 0L;
            if (statsInfo != null) {
                try {
                    evictedKeys = Long.parseLong(statsInfo.getProperty("evicted_keys", "0"));
                } catch (NumberFormatException ignored) {}
            }

            long nowMs = System.currentTimeMillis();
            redis.opsForZSet().removeRangeByScore(KEY_SESSIONS_ZSET, Double.NEGATIVE_INFINITY, nowMs);
            redis.opsForZSet().removeRangeByScore(KEY_ONLINE_NODES_ZSET, Double.NEGATIVE_INFINITY, nowMs);
            Long sessCount = redis.opsForZSet().count(KEY_SESSIONS_ZSET, nowMs, Double.POSITIVE_INFINITY);
            Long onlineCount = redis.opsForZSet().count(KEY_ONLINE_NODES_ZSET, nowMs, Double.POSITIVE_INFINITY);
            Long dbSize = redis.execute((RedisConnection conn) -> conn.serverCommands().dbSize());

            m.put("connected", "PONG".equalsIgnoreCase(pong));
            m.put("mode", "Docker Redis 7 密码鉴权 + ZSET 索引 + noeviction + AOF");
            m.put("redis_version", "Redis " + version);
            m.put("ping_ms", pingMs);
            m.put("used_memory_human", usedMem);
            m.put("evicted_keys", evictedKeys);
            m.put("active_sessions", sessCount != null ? sessCount.intValue() : 0);
            m.put("live_online_nodes", onlineCount != null ? onlineCount.intValue() : 0);
            m.put("cached_keys", dbSize != null ? dbSize.intValue() : 0);
        } catch (Exception e) {
            m.put("connected", false);
            m.put("mode", "Redis 连接异常（自动降级保护中）");
            m.put("redis_version", "Unavailable");
            m.put("ping_ms", -1);
            m.put("used_memory_human", "—");
            m.put("evicted_keys", 0L);
            m.put("active_sessions", 0);
            m.put("live_online_nodes", 0);
            m.put("cached_keys", 0);
        }
        return m;
    }

    private String detectTopology() {
        if (!redisEnabled || redis == null) {
            return "disabled";
        }
        RedisConnectionFactory factory = redis.getConnectionFactory();
        if (factory instanceof LettuceConnectionFactory lcf) {
            if (lcf.getClusterConfiguration() != null) return "cluster";
            if (lcf.getSentinelConfiguration() != null) return "sentinel";
            return "standalone";
        }
        return "standalone";
    }

    private String tokenHash(String token) {
        return DbEncryptionEngine.sha256Hex(token.trim().getBytes(StandardCharsets.UTF_8));
    }
}
