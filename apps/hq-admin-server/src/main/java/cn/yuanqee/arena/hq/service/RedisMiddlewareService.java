package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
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
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Enterprise Redis 7 middleware service (100% non-blocking ZSET/keyed ops, zero KEYS *):
 *  1. Encrypted Access (2h) + Single-Use Refresh (7d) sessions with instant revocation & CircuitBreaker protection
 *  2. Atomic login brute-force lockout, school heartbeat rate-limiting, anti-replay nonce & pending MFA secret guard
 *  3. Real-time school node online presence tracking with 90s TTL
 *  4. Encrypted dashboard overview cache (30s TTL) with write-through eviction
 *  5. Cloud control Pub/Sub event bus (yq:hq:channel:control)
 *  6. Bounded Caffeine local fallbacks (max 20,000 entries + TTL) for unit-test/degraded resilience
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
    private static final String PREFIX_MFA_PENDING = "yq:hq:mfa:pending:";
    private static final String PREFIX_IDEMPOTENT = "yq:hq:idemp:";
    private static final String PREFIX_ALERT_COOLDOWN = "yq:hq:alert:cool:";
    private static final String PREFIX_NODE_ONLINE = "yq:hq:node:online:";
    private static final String KEY_ONLINE_NODES_ZSET = "yq:hq:nodes:online:zset";
    private static final String KEY_SESSIONS_ZSET = "yq:hq:sessions:active:zset";
    private static final String KEY_OVERVIEW_CACHE = "yq:hq:cache:overview";
    private static final String KEY_OVERVIEW_CACHE_KEYS = "yq:hq:cache:overview:keys";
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
    private static final Duration MFA_PENDING_TTL = Duration.ofMinutes(10);
    private static final int HEARTBEAT_MAX_PER_MINUTE = 120;
    private static final long FALLBACK_CACHE_MAX_SIZE = 20_000L;
    private static final long HEALTH_PING_CACHE_TTL_MS = 5_000L;

    private static final DefaultRedisScript<Long> CONSUME_TOTP_MONOTONIC_SCRIPT = new DefaultRedisScript<>(
            "local cur = redis.call('GET', KEYS[1]) "
                    + "local nextStep = tonumber(ARGV[1]) "
                    + "if cur and tonumber(cur) >= nextStep then return 0 end "
                    + "redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2])) "
                    + "return 1",
            Long.class
    );

    private static final DefaultRedisScript<Long> ALLOW_HEARTBEAT_RATE_LIMIT_SCRIPT = new DefaultRedisScript<>(
            "local c = redis.call('INCR', KEYS[1]); "
                    + "if c == 1 or redis.call('TTL', KEYS[1]) == -1 then "
                    + "redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) "
                    + "end; "
                    + "return c",
            Long.class
    );

    private final StringRedisTemplate redis;
    private final DbEncryptionEngine encryptionEngine;
    private final ObjectMapper objectMapper;
    private final LocalL1CacheService localL1Cache;
    private final CircuitBreaker redisCircuitBreaker;
    private final boolean redisEnabled;
    private final boolean redisAuthFailClosed;
    private final String instanceId = UUID.randomUUID().toString().substring(0, 8);

    // Bounded Caffeine in-memory fallbacks (prevents unbounded heap growth in test/fail-open modes)
    private final Cache<String, String> fallbackActiveSessions = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(ACCESS_SESSION_TTL)
            .build();
    private final Cache<String, Boolean> fallbackRevokedSessions = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(ACCESS_SESSION_TTL)
            .build();
    private final Cache<String, Set<String>> fallbackUserAccessSessions = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(REFRESH_SESSION_TTL)
            .build();
    private final Cache<String, Map<String, String>> fallbackRefreshSessions = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(REFRESH_SESSION_TTL)
            .build();
    private final Cache<String, Long> fallbackNonces = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(NONCE_TTL)
            .build();
    private final Cache<String, Long> fallbackTotpSteps = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(TOTP_USED_TTL)
            .build();
    private final Cache<String, String> fallbackPendingMfaSecrets = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(MFA_PENDING_TTL)
            .build();
    private final Cache<String, Long> fallbackIdempLocks = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(Duration.ofMinutes(10))
            .build();
    private final Cache<String, Long> fallbackAlertCooldowns = Caffeine.newBuilder()
            .maximumSize(FALLBACK_CACHE_MAX_SIZE)
            .expireAfterWrite(Duration.ofHours(2))
            .build();

    private final Deque<Map<String, Object>> recentPubSubEvents = new ConcurrentLinkedDeque<>();
    private final AtomicLong cacheHits = new AtomicLong();
    private final AtomicLong cacheMisses = new AtomicLong();
    private final AtomicLong pubSubPublished = new AtomicLong();
    private final AtomicLong pubSubReceived = new AtomicLong();
    private final AtomicLong idempotencyBlocked = new AtomicLong();
    private final AtomicLong sessionFailClosedTotal = new AtomicLong();
    private final ReentrantLock healthPingLock = new ReentrantLock();
    private volatile long lastHealthPingAtMs = 0L;
    private volatile boolean lastHealthPingResult = false;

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
            storeSessionLocal(accessHash, refreshHash, uid, sessionPayload);
            return;
        }
        try {
            String encrypted = encryptionEngine.encryptString(objectMapper.writeValueAsString(sessionPayload));
            long nowMs = System.currentTimeMillis();
            String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
            redisCircuitBreaker.executeRunnable(() -> {
                redis.opsForValue().set(PREFIX_SESSION + accessHash, encrypted, ACCESS_SESSION_TTL);
                redis.opsForValue().set(PREFIX_REFRESH + refreshHash, encrypted, REFRESH_SESSION_TTL);
                redis.opsForZSet().add(KEY_SESSIONS_ZSET, accessHash, nowMs + ACCESS_SESSION_TTL.toMillis());
                redis.opsForZSet().removeRangeByScore(KEY_SESSIONS_ZSET, Double.NEGATIVE_INFINITY, nowMs);
                redis.opsForSet().add(userSetKey, "A:" + accessHash, "R:" + refreshHash);
                redis.expire(userSetKey, REFRESH_SESSION_TTL);
            });
        } catch (CallNotPermittedException open) {
            log.error("Redis circuit breaker OPEN on registerSessionPair");
            if (redisAuthFailClosed) {
                throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "会话存储服务暂不可用，请稍后重试");
            }
            storeSessionLocal(accessHash, refreshHash, uid, sessionPayload);
        } catch (Exception e) {
            log.error("Redis registerSessionPair failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "会话存储服务暂不可用，请稍后重试");
            }
            storeSessionLocal(accessHash, refreshHash, uid, sessionPayload);
        }
    }

    private void storeSessionLocal(String accessHash, String refreshHash, String uid, Map<String, String> sessionPayload) {
        fallbackRevokedSessions.invalidate(accessHash);
        fallbackActiveSessions.put(accessHash, uid);
        fallbackUserAccessSessions.asMap()
                .computeIfAbsent(uid, k -> ConcurrentHashMap.newKeySet())
                .add(accessHash);
        fallbackRefreshSessions.put(refreshHash, sessionPayload);
    }

    public boolean isSessionActive(String token) {
        if (token == null || token.isBlank()) return false;
        String tokenHash = tokenHash(token);
        if (!redisEnabled) {
            return fallbackActiveSessions.getIfPresent(tokenHash) != null
                    && fallbackRevokedSessions.getIfPresent(tokenHash) == null;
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
            return fallbackActiveSessions.getIfPresent(tokenHash) != null
                    && fallbackRevokedSessions.getIfPresent(tokenHash) == null;
        } catch (Exception e) {
            if (redisAuthFailClosed) {
                sessionFailClosedTotal.incrementAndGet();
                log.error("Redis isSessionActive error: failing closed: {}", e.getMessage());
                return false;
            }
            log.warn("Redis isSessionActive fallback: {}", e.getMessage());
            return fallbackActiveSessions.getIfPresent(tokenHash) != null
                    && fallbackRevokedSessions.getIfPresent(tokenHash) == null;
        }
    }

    /**
     * Single-use refresh token consumption (prevents refresh token replay).
     */
    public Optional<Map<String, String>> consumeRefreshToken(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) return Optional.empty();
        String refreshHash = tokenHash(refreshToken);
        if (!redisEnabled) {
            return Optional.ofNullable(fallbackRefreshSessions.asMap().remove(refreshHash));
        }
        try {
            String key = PREFIX_REFRESH + refreshHash;
            String encrypted = redisCircuitBreaker.executeSupplier(() -> redis.opsForValue().getAndDelete(key));
            if (encrypted == null || encrypted.isBlank()) {
                return Optional.empty();
            }
            String plain = encryptionEngine.decryptString(encrypted);
            Map<String, String> data = objectMapper.readValue(plain, new TypeReference<>() {});
            String uid = data.get("uid");
            if (uid != null && !uid.isBlank()) {
                try {
                    redisCircuitBreaker.executeRunnable(() ->
                            redis.opsForSet().remove(PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid), "R:" + refreshHash));
                } catch (Exception ignored) {}
            }
            return Optional.of(data);
        } catch (CallNotPermittedException open) {
            log.error("Redis circuit breaker OPEN on consumeRefreshToken");
            if (!redisAuthFailClosed) {
                return Optional.ofNullable(fallbackRefreshSessions.asMap().remove(refreshHash));
            }
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "会话存储服务暂不可用，请稍后重试");
        } catch (Exception e) {
            log.warn("Redis consumeRefreshToken warning: {}", e.getMessage());
            if (!redisAuthFailClosed) {
                return Optional.ofNullable(fallbackRefreshSessions.asMap().remove(refreshHash));
            }
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "会话存储服务暂不可用，请稍后重试");
        }
    }

    public void revokeSession(String accessToken, String refreshToken, String uid) {
        if (accessToken != null && !accessToken.isBlank()) {
            String accessHash = tokenHash(accessToken);
            fallbackActiveSessions.invalidate(accessHash);
            fallbackRevokedSessions.put(accessHash, Boolean.TRUE);
            if (redisEnabled) {
                try {
                    redisCircuitBreaker.executeRunnable(() -> {
                        redis.delete(PREFIX_SESSION + accessHash);
                        redis.opsForZSet().remove(KEY_SESSIONS_ZSET, accessHash);
                        if (uid != null && !uid.isBlank()) {
                            redis.opsForSet().remove(PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid), "A:" + accessHash);
                        }
                    });
                } catch (Exception e) {
                    log.warn("Redis revokeSession access warning: {}", e.getMessage());
                    if (redisAuthFailClosed) {
                        throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "会话存储暂不可用，未能确认安全退出，请稍后重试");
                    }
                }
            }
        }
        if (refreshToken != null && !refreshToken.isBlank()) {
            String refreshHash = tokenHash(refreshToken);
            fallbackRefreshSessions.invalidate(refreshHash);
            if (redisEnabled) {
                try {
                    redisCircuitBreaker.executeRunnable(() -> {
                        redis.delete(PREFIX_REFRESH + refreshHash);
                        if (uid != null && !uid.isBlank()) {
                            redis.opsForSet().remove(PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid), "R:" + refreshHash);
                        }
                    });
                } catch (Exception e) {
                    log.warn("Redis revokeSession refresh warning: {}", e.getMessage());
                    if (redisAuthFailClosed) {
                        throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "会话存储暂不可用，未能确认刷新令牌注销，请稍后重试");
                    }
                }
            }
        }
    }

    public void revokeAllUserSessions(String uid) {
        if (uid == null || uid.isBlank()) return;
        Set<String> localHashes = fallbackUserAccessSessions.asMap().remove(uid);
        if (localHashes != null) {
            for (String h : localHashes) {
                fallbackActiveSessions.invalidate(h);
                fallbackRevokedSessions.put(h, Boolean.TRUE);
            }
        }
        fallbackRefreshSessions.asMap().entrySet().removeIf(e -> uid.equals(e.getValue().get("uid")));
        if (!redisEnabled) {
            return;
        }
        try {
            String userSetKey = PREFIX_USER_SESSIONS + encryptionEngine.blindIndex("uid_sess", uid);
            redisCircuitBreaker.executeRunnable(() -> {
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
                    // Delete per-key to avoid Redis Cluster CROSSSLOT errors across distinct session hash slots
                    for (String key : keys) {
                        redis.delete(key);
                    }
                    if (!accessHashes.isEmpty()) {
                        redis.opsForZSet().remove(KEY_SESSIONS_ZSET, accessHashes.toArray());
                    }
                }
                redis.delete(userSetKey);
            });
        } catch (Exception e) {
            log.warn("Redis revokeAllUserSessions warning: {}", e.getMessage());
        }
    }

    // ==================== 2. 登录防爆破、心跳限流、防重放 Nonce 与 MFA 挂起密钥 ====================

    private static String loginFailKey(String usernameHash) {
        return PREFIX_LOGIN_FAIL + "{" + usernameHash + "}";
    }

    private static String loginLockKey(String usernameHash) {
        return PREFIX_LOGIN_LOCK + "{" + usernameHash + "}";
    }

    public long getLoginLockRemainingSeconds(String usernameHash) {
        if (!redisEnabled) return 0L;
        try {
            Long ttl = redisCircuitBreaker.executeSupplier(() -> redis.getExpire(loginLockKey(usernameHash)));
            return ttl != null && ttl > 0 ? ttl : 0L;
        } catch (Exception e) {
            return 0L;
        }
    }

    public long recordLoginFailure(String usernameHash) {
        if (!redisEnabled) return 0L;
        try {
            return redisCircuitBreaker.executeSupplier(() -> {
                String failKey = loginFailKey(usernameHash);
                Long count = redis.opsForValue().increment(failKey);
                redis.expire(failKey, LOGIN_FAIL_WINDOW);
                if (count != null && count >= 5) {
                    redis.opsForValue().set(loginLockKey(usernameHash), "1", LOGIN_LOCK_TTL);
                    redis.delete(failKey);
                }
                return count != null ? count : 1L;
            });
        } catch (Exception e) {
            return 0L;
        }
    }

    public void clearLoginFailures(String usernameHash) {
        if (!redisEnabled) return;
        try {
            redisCircuitBreaker.executeRunnable(() ->
                    redis.delete(List.of(loginFailKey(usernameHash), loginLockKey(usernameHash))));
        } catch (Exception ignored) {}
    }

    public boolean allowSchoolHeartbeat(String serialHash) {
        if (!redisEnabled) return true;
        try {
            return redisCircuitBreaker.executeSupplier(() -> {
                String key = PREFIX_HB_RATE + serialHash;
                Long count = redis.execute(
                        ALLOW_HEARTBEAT_RATE_LIMIT_SCRIPT,
                        List.of(key),
                        "60"
                );
                return count == null || count <= HEARTBEAT_MAX_PER_MINUTE;
            });
        } catch (CallNotPermittedException open) {
            return true;
        } catch (Exception e) {
            return true;
        }
    }

    /**
     * Stores server-generated pending MFA TOTP secret with 10-minute TTL to prevent client-injected secret takeover.
     */
    public void storePendingMfaSecret(String uid, String secret) {
        if (uid == null || uid.isBlank() || secret == null || secret.isBlank()) return;
        String normSecret = secret.trim().toUpperCase();
        if (!redisEnabled) {
            fallbackPendingMfaSecrets.put(uid, normSecret);
            return;
        }
        try {
            String key = PREFIX_MFA_PENDING + encryptionEngine.blindIndex("mfa_pending", uid);
            String enc = encryptionEngine.encryptString(normSecret);
            redisCircuitBreaker.executeRunnable(() -> redis.opsForValue().set(key, enc, MFA_PENDING_TTL));
        } catch (Exception e) {
            log.warn("Redis storePendingMfaSecret failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "MFA 初始化存储暂不可用，请稍后重试");
            }
            fallbackPendingMfaSecrets.put(uid, normSecret);
        }
    }

    public Optional<String> getPendingMfaSecret(String uid) {
        if (uid == null || uid.isBlank()) return Optional.empty();
        if (!redisEnabled) {
            return Optional.ofNullable(fallbackPendingMfaSecrets.getIfPresent(uid));
        }
        try {
            String key = PREFIX_MFA_PENDING + encryptionEngine.blindIndex("mfa_pending", uid);
            String enc = redisCircuitBreaker.executeSupplier(() -> redis.opsForValue().get(key));
            if (enc != null && !enc.isBlank()) {
                return Optional.of(encryptionEngine.decryptString(enc));
            }
            return Optional.empty();
        } catch (Exception e) {
            log.warn("Redis getPendingMfaSecret warning: {}", e.getMessage());
            if (redisAuthFailClosed) {
                return Optional.empty();
            }
            return Optional.ofNullable(fallbackPendingMfaSecrets.getIfPresent(uid));
        }
    }

    public void clearPendingMfaSecret(String uid) {
        if (uid == null || uid.isBlank()) return;
        fallbackPendingMfaSecrets.invalidate(uid);
        if (!redisEnabled) return;
        try {
            String key = PREFIX_MFA_PENDING + encryptionEngine.blindIndex("mfa_pending", uid);
            redisCircuitBreaker.executeRunnable(() -> redis.delete(key));
        } catch (Exception ignored) {}
    }

    /**
     * Atomic anti-replay nonce consumption (returns true only on first use within 5-min window).
     */
    public boolean consumeDeviceNonce(String serialHash, String nonce) {
        if (nonce == null || nonce.trim().length() < 8) return false;
        String nonceHash = DbEncryptionEngine.sha256Hex((serialHash + ":" + nonce.trim()).getBytes(StandardCharsets.UTF_8));
        if (!redisEnabled) {
            return tryAcquireTimedCacheKey(fallbackNonces, nonceHash, NONCE_TTL);
        }
        try {
            Boolean firstUse = redisCircuitBreaker.executeSupplier(
                    () -> redis.opsForValue().setIfAbsent(PREFIX_NONCE + nonceHash, "1", NONCE_TTL)
            );
            return Boolean.TRUE.equals(firstUse);
        } catch (Exception e) {
            log.error("Redis consumeDeviceNonce failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                return false;
            }
            return tryAcquireTimedCacheKey(fallbackNonces, nonceHash, NONCE_TTL);
        }
    }

    /**
     * Enforces RFC 6238 §5.2 monotonic TOTP time-step progression: rejects both identical and older
     * time steps (timeStep <= lastUsedStep) within the ±30s validity window.
     */
    public boolean consumeTotpStep(String uid, long timeStep) {
        if (uid == null || uid.isBlank()) return false;
        if (!redisEnabled) {
            return consumeTotpStepLocal(uid, timeStep);
        }
        try {
            String key = PREFIX_TOTP_USED + encryptionEngine.blindIndex("totp_step", uid);
            Long accepted = redisCircuitBreaker.executeSupplier(() -> redis.execute(
                    CONSUME_TOTP_MONOTONIC_SCRIPT,
                    List.of(key),
                    String.valueOf(timeStep),
                    String.valueOf(TOTP_USED_TTL.toSeconds())
            ));
            return Long.valueOf(1L).equals(accepted);
        } catch (Exception e) {
            log.error("Redis consumeTotpStep failed: {}", e.getMessage());
            if (redisAuthFailClosed) {
                return false;
            }
            return consumeTotpStepLocal(uid, timeStep);
        }
    }

    private boolean consumeTotpStepLocal(String uid, long timeStep) {
        AtomicBoolean accepted = new AtomicBoolean(false);
        fallbackTotpSteps.asMap().compute(uid, (k, lastUsedStep) -> {
            if (lastUsedStep == null || timeStep > lastUsedStep) {
                accepted.set(true);
                return timeStep;
            }
            return lastUsedStep;
        });
        return accepted.get();
    }

    /**
     * Atomic distributed idempotency lock via Redis SETNX + TTL (prevents double-click duplicate writes).
     */
    public boolean acquireIdempotencyLock(String idempKey, Duration ttl) {
        if (idempKey == null || idempKey.isBlank()) return true;
        String keyHash = DbEncryptionEngine.sha256Hex(idempKey.getBytes(StandardCharsets.UTF_8));
        if (!redisEnabled) {
            boolean acquired = tryAcquireTimedCacheKey(fallbackIdempLocks, keyHash, ttl);
            if (!acquired) idempotencyBlocked.incrementAndGet();
            return acquired;
        }
        try {
            Boolean acquired = redisCircuitBreaker.executeSupplier(
                    () -> redis.opsForValue().setIfAbsent(PREFIX_IDEMPOTENT + keyHash, "1", ttl)
            );
            if (!Boolean.TRUE.equals(acquired)) {
                idempotencyBlocked.incrementAndGet();
                return false;
            }
            return true;
        } catch (Exception e) {
            log.warn("Redis acquireIdempotencyLock falling back to local lock: {}", e.getMessage());
            boolean acquired = tryAcquireTimedCacheKey(fallbackIdempLocks, keyHash, ttl);
            if (!acquired) idempotencyBlocked.incrementAndGet();
            return acquired;
        }
    }

    public void releaseIdempotencyLock(String idempKey) {
        if (idempKey == null || idempKey.isBlank()) return;
        String keyHash = DbEncryptionEngine.sha256Hex(idempKey.getBytes(StandardCharsets.UTF_8));
        fallbackIdempLocks.invalidate(keyHash);
        if (redisEnabled) {
            try {
                redisCircuitBreaker.executeRunnable(() -> redis.delete(PREFIX_IDEMPOTENT + keyHash));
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
            return tryAcquireTimedCacheKey(fallbackAlertCooldowns, alertId, cooldown);
        }
        try {
            Boolean acquired = redisCircuitBreaker.executeSupplier(
                    () -> redis.opsForValue().setIfAbsent(PREFIX_ALERT_COOLDOWN + alertId, Instant.now().toString(), cooldown)
            );
            return Boolean.TRUE.equals(acquired);
        } catch (Exception e) {
            log.warn("Redis tryConsumeAlertCooldown fallback: {}", e.getMessage());
            return tryAcquireTimedCacheKey(fallbackAlertCooldowns, alertId, cooldown);
        }
    }

    private static boolean tryAcquireTimedCacheKey(Cache<String, Long> cache, String key, Duration ttl) {
        long now = System.currentTimeMillis();
        long expiresAt = now + Math.max(1L, ttl.toMillis());
        AtomicBoolean acquired = new AtomicBoolean(false);
        cache.asMap().compute(key, (k, existingExp) -> {
            if (existingExp == null || existingExp < now) {
                acquired.set(true);
                return expiresAt;
            }
            return existingExp;
        });
        return acquired.get();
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
            String key = KEY_OVERVIEW_CACHE + ":" + TenantContext.currentCacheScopeKey();
            String enc = redisCircuitBreaker.executeSupplier(() -> redis.opsForValue().get(key));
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
            String key = KEY_OVERVIEW_CACHE + ":" + TenantContext.currentCacheScopeKey();
            String json = objectMapper.writeValueAsString(overview);
            String enc = encryptionEngine.encryptString(json);
            redisCircuitBreaker.executeRunnable(() -> {
                redis.opsForValue().set(key, enc, OVERVIEW_CACHE_TTL);
                redis.opsForSet().add(KEY_OVERVIEW_CACHE_KEYS, key);
                redis.expire(KEY_OVERVIEW_CACHE_KEYS, Duration.ofMinutes(10));
            });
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
                Set<String> keys = new HashSet<>();
                keys.add(KEY_OVERVIEW_CACHE);
                Set<String> tracked = redis.opsForSet().members(KEY_OVERVIEW_CACHE_KEYS);
                if (tracked != null) {
                    keys.addAll(tracked);
                }
                Long del = redis.delete(keys);
                redis.delete(KEY_OVERVIEW_CACHE_KEYS);
                return del != null ? del : 0L;
            });
            try {
                String evictMsg = objectMapper.writeValueAsString(Map.of(
                        "event_type", "CACHE_EVICT",
                        "origin", instanceId,
                        "ts", Instant.now().toString()
                ));
                redisCircuitBreaker.executeRunnable(() -> redis.convertAndSend(CONTROL_CHANNEL, evictMsg));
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
            redisCircuitBreaker.executeRunnable(() -> redis.convertAndSend(CONTROL_CHANNEL, payload));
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

    // ==================== 6. 轻量健康探活（5s 缓存）与 O(log N) ZSET 索引遥测 ====================

    /**
     * Lightweight, single-flight 5-second cached Redis PING protected by redisCircuitBreaker
     * for unauthenticated /api/v1/health probes (eliminates 9x Redis INFO/ZSET amplification DoS).
     */
    public boolean checkHealthPing() {
        if (!redisEnabled) {
            return false;
        }
        long nowMs = System.currentTimeMillis();
        if (lastHealthPingAtMs > 0L && (nowMs - lastHealthPingAtMs) < HEALTH_PING_CACHE_TTL_MS) {
            return lastHealthPingResult;
        }
        boolean locked;
        if (lastHealthPingAtMs == 0L) {
            // Cold start: wait briefly for the single in-flight initial ping instead of returning uninitialized false
            try {
                locked = healthPingLock.tryLock(2, TimeUnit.SECONDS);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                return lastHealthPingResult;
            }
        } else {
            locked = healthPingLock.tryLock();
        }
        if (!locked) {
            return lastHealthPingResult;
        }
        try {
            long refreshedNow = System.currentTimeMillis();
            if (lastHealthPingAtMs > 0L && (refreshedNow - lastHealthPingAtMs) < HEALTH_PING_CACHE_TTL_MS) {
                return lastHealthPingResult;
            }
            boolean connected;
            try {
                String pong = redisCircuitBreaker.executeSupplier(
                        () -> redis.execute((RedisConnection conn) -> conn.ping())
                );
                connected = "PONG".equalsIgnoreCase(pong);
            } catch (CallNotPermittedException open) {
                connected = false;
            } catch (Exception e) {
                log.warn("Redis checkHealthPing warning: {}", e.getMessage());
                connected = false;
            }
            lastHealthPingResult = connected;
            lastHealthPingAtMs = System.currentTimeMillis();
            return connected;
        } finally {
            healthPingLock.unlock();
        }
    }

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
            fallbackActiveSessions.cleanUp();
            m.put("connected", false);
            m.put("mode", "测试内存降级模式");
            m.put("redis_version", "N/A (Test Mode)");
            m.put("ping_ms", 0);
            m.put("used_memory_human", "0 B");
            m.put("evicted_keys", 0L);
            m.put("active_sessions", (int) fallbackActiveSessions.estimatedSize());
            m.put("live_online_nodes", 0);
            m.put("cached_keys", 0);
            return m;
        }

        try {
            Map<String, Object> live = redisCircuitBreaker.executeSupplier(() -> {
                long t0 = System.nanoTime();
                String pong = redis.execute((RedisConnection conn) -> conn.ping());
                double pingMs = Math.round(((System.nanoTime() - t0) / 1_000_000.0) * 100.0) / 100.0;

                Properties serverInfo = redis.execute((RedisConnection conn) -> conn.serverCommands().info("server"));
                Properties memInfo = redis.execute((RedisConnection conn) -> conn.serverCommands().info("memory"));
                Properties statsInfo = redis.execute((RedisConnection conn) -> conn.serverCommands().info("stats"));
                String version = extractInfoProperty(serverInfo, "redis_version", "7.x");
                String usedMem = extractInfoProperty(memInfo, "used_memory_human", "—");
                long evictedKeys = sumInfoLongProperty(statsInfo, "evicted_keys");

                long nowMs = System.currentTimeMillis();
                redis.opsForZSet().removeRangeByScore(KEY_SESSIONS_ZSET, Double.NEGATIVE_INFINITY, nowMs);
                redis.opsForZSet().removeRangeByScore(KEY_ONLINE_NODES_ZSET, Double.NEGATIVE_INFINITY, nowMs);
                Long sessCount = redis.opsForZSet().count(KEY_SESSIONS_ZSET, nowMs, Double.POSITIVE_INFINITY);
                Long onlineCount = redis.opsForZSet().count(KEY_ONLINE_NODES_ZSET, nowMs, Double.POSITIVE_INFINITY);
                Long dbSize = redis.execute((RedisConnection conn) -> conn.serverCommands().dbSize());

                Map<String, Object> stats = new LinkedHashMap<>();
                stats.put("connected", "PONG".equalsIgnoreCase(pong));
                stats.put("mode", "Docker Redis 7 密码鉴权 + ZSET 索引 + volatile-lru + AOF");
                stats.put("redis_version", "Redis " + version);
                stats.put("ping_ms", pingMs);
                stats.put("used_memory_human", usedMem);
                stats.put("evicted_keys", evictedKeys);
                stats.put("active_sessions", sessCount != null ? sessCount.intValue() : 0);
                stats.put("live_online_nodes", onlineCount != null ? onlineCount.intValue() : 0);
                stats.put("cached_keys", dbSize != null ? dbSize.intValue() : 0);
                return stats;
            });
            m.putAll(live);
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

    public static String extractInfoProperty(Properties info, String key, String defaultValue) {
        if (info == null || key == null || key.isEmpty()) {
            return defaultValue;
        }
        String direct = info.getProperty(key);
        if (direct != null && !direct.isBlank()) {
            return direct.trim();
        }
        String suffix = "." + key;
        List<String> matchingNames = info.stringPropertyNames().stream()
                .filter(name -> name.endsWith(suffix))
                .sorted()
                .toList();
        for (String name : matchingNames) {
            String val = info.getProperty(name);
            if (val != null && !val.isBlank()) {
                return val.trim();
            }
        }
        return defaultValue;
    }

    public static long sumInfoLongProperty(Properties info, String key) {
        if (info == null || key == null || key.isEmpty()) {
            return 0L;
        }
        String suffix = "." + key;
        long sum = 0L;
        for (String name : info.stringPropertyNames()) {
            if (key.equals(name) || name.endsWith(suffix)) {
                String raw = info.getProperty(name);
                if (raw != null && !raw.isBlank()) {
                    try {
                        sum += Long.parseLong(raw.trim());
                    } catch (NumberFormatException ignored) {}
                }
            }
        }
        return sum;
    }

    private String tokenHash(String token) {
        return DbEncryptionEngine.sha256Hex(token.trim().getBytes(StandardCharsets.UTF_8));
    }
}
