package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.config.ShedLockConfig;
import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import cn.yuanqee.arena.hq.repository.AsyncOutboxRepository;
import cn.yuanqee.arena.hq.security.RateLimitService;
import cn.yuanqee.arena.hq.service.AlertDispatchService;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Real PostgreSQL 16 + Real Redis 7 integration test suite.
 * Activated in CI (.github/workflows/ci.yml) and staging verification whenever YQ_IT_PG_URL is provided.
 * Exercises PostgreSQL migrations and concurrent outbox claims, Redis 7 rate limiting,
 * JDBC ShedLock and session revocation.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "YQ_IT_PG_URL", matches = ".+")
class RealPostgresRedisIntegrationTests {

    @DynamicPropertySource
    static void registerRealInfraProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("YQ_IT_PG_URL"));
        registry.add("spring.datasource.username", () -> envOr("YQ_IT_PG_USER", "yq_ci_user"));
        registry.add("spring.datasource.password", () -> envOr("YQ_IT_PG_PASSWORD", ""));
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("spring.data.redis.host", () -> envOr("YQ_IT_REDIS_HOST", "127.0.0.1"));
        registry.add("spring.data.redis.port", () -> envOr("YQ_IT_REDIS_PORT", "6379"));
        registry.add("spring.data.redis.password", () -> envOr("YQ_IT_REDIS_PASSWORD", ""));
        registry.add("spring.data.redis.database", () -> envOr("YQ_IT_REDIS_DB", "0"));
        registry.add("yq.hq.redis-enabled", () -> "true");
        registry.add("management.health.redis.enabled", () -> "true");
        registry.add("yq.hq.seed-demo", () -> "true");
    }

    private static String envOr(String key, String fallback) {
        String val = System.getenv(key);
        return (val != null && !val.isBlank()) ? val : fallback;
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private Flyway flyway;

    @Autowired
    private RedisMiddlewareService redisMiddleware;

    @Autowired
    private RateLimitService rateLimitService;

    @Autowired
    private ShedLockConfig shedLockConfig;

    @Autowired
    private AsyncOutboxRepository asyncOutboxRepository;

    @Autowired
    private AlertDispatchService alertDispatchService;

    @Autowired
    private AuditChainService auditChainService;

    @Test
    void realPostgreSql16AndRedis7EnterpriseStackWorksEndToEnd() throws Exception {
        // Check all bundled migrations and the V10 optimistic locking column, even after later upgrades.
        String pgVer = jdbcTemplate.queryForObject("SELECT version()", String.class);
        assertThat(pgVer).containsIgnoringCase("PostgreSQL");
        assertThat(flyway.info().pending()).isEmpty();
        assertThat(jdbcTemplate.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM flyway_schema_history WHERE success AND version = '10')
                   AND EXISTS (SELECT 1 FROM information_schema.columns
                                WHERE table_schema = current_schema() AND table_name = 'hq_control_commands'
                                  AND column_name = 'version' AND data_type = 'bigint' AND is_nullable = 'NO')
                """, Boolean.class)).isTrue();

        // 2. Verify genuine Redis 7 Lettuce + Bucket4j distributed limiter + deterministic JDBC ShedLock
        Map<String, Object> redisTel = redisMiddleware.getTelemetry();
        assertThat(redisTel.get("connected")).isEqualTo(true);
        assertThat(String.valueOf(redisTel.get("redis_version"))).startsWith("Redis 7");
        assertThat(redisTel.get("auth_fail_closed")).isEqualTo(true);
        assertThat(String.valueOf(rateLimitService.getTelemetry().get("backend"))).startsWith("bucket4j-redis");
        assertThat(shedLockConfig.getTelemetry().get("backend")).isEqualTo("jdbc");

        // 3. Real Redis encrypted session login + logout revocation + distributed Bucket4j rate limit
        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andReturn();
        JsonNode loginJson = objectMapper.readTree(loginRes.getResponse().getContentAsString());
        String token = loginJson.path("token").asText();

        mockMvc.perform(get("/api/v1/dashboard/overview")
                        .header("Authorization", "Bearer " + token)
                        .header("X-Real-IP", "10.88.0.1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        // Streaming Excel export works against real PostgreSQL 16
        MvcResult xlsxRes = mockMvc.perform(get("/api/v1/analytics/export-xlsx")
                        .header("Authorization", "Bearer " + token)
                        .header("X-Real-IP", "10.88.0.2"))
                .andExpect(status().isOk())
                .andReturn();
        byte[] xlsxBytes = xlsxRes.getResponse().getContentAsByteArray();
        assertThat(xlsxBytes.length).isGreaterThan(1000);
        assertThat(xlsxBytes[0]).isEqualTo((byte) 0x50);
        assertThat(xlsxBytes[1]).isEqualTo((byte) 0x4B);

        // 4. Genuine PostgreSQL UPDATE ... FOR UPDATE SKIP LOCKED RETURNING concurrent outbox claim
        String oldCreated = Instant.now().minus(Duration.ofMinutes(30)).toString();
        List<String> createdIds = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            AsyncOutboxEvent ev = new AsyncOutboxEvent();
            String id = "OUT-PG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase();
            ev.setEventId(id);
            ev.setTopic("alert_dispatch");
            ev.setSeverity("info");
            ev.setSource("pg_it");
            ev.setTitle("PG16 SKIP LOCKED 测试 #" + i);
            ev.setPayloadJson("{\"detail\":\"pg16\"}");
            ev.setStatus("pending");
            ev.setAttempts(0);
            ev.setMaxAttempts(5);
            ev.setCreatedAt(oldCreated);
            ev.setUpdatedAt(oldCreated);
            asyncOutboxRepository.saveAndFlush(ev);
            createdIds.add(id);
        }

        List<String> workerA;
        List<String> workerB;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch start = new CountDownLatch(1);
            Future<List<String>> f1 = executor.submit(() -> {
                ready.countDown();
                start.await();
                return alertDispatchService.claimDueOutboxEvents(2);
            });
            Future<List<String>> f2 = executor.submit(() -> {
                ready.countDown();
                start.await();
                return alertDispatchService.claimDueOutboxEvents(2);
            });
            ready.await();
            start.countDown();
            workerA = f1.get();
            workerB = f2.get();
        }
        Set<String> claimed = new HashSet<>(workerA);
        claimed.addAll(workerB);
        assertThat(workerA).hasSize(2);
        assertThat(workerB).hasSize(2);
        assertThat(claimed).containsExactlyInAnyOrderElementsOf(createdIds);

        // 5. Keyset-streamed audit chain intact on real PostgreSQL 16
        Map<String, Object> chain = auditChainService.verifyAuditChain();
        assertThat(chain.get("intact")).isEqualTo(true);

        // 6. Real Redis logout immediately revokes token
        mockMvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
    }
}
