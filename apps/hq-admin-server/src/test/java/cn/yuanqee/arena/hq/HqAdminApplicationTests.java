package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.repository.AsyncOutboxRepository;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.security.OnlineDeviceBodyCachingFilter;
import cn.yuanqee.arena.hq.security.TotpService;
import cn.yuanqee.arena.hq.service.AlertDispatchService;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@AutoConfigureObservability(metrics = false, tracing = true)
@ActiveProfiles("test")
class HqAdminApplicationTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private DbEncryptionEngine encryptionEngine;

    @Autowired
    private TotpService totpService;

    @Autowired
    private CryptoService cryptoService;

    @Autowired
    private AuditChainService auditChainService;

    @Autowired
    private LicenseVoucherService licenseVoucherService;

    @Autowired
    private OrganizationRepository organizationRepository;

    @Autowired
    private LicenseRecordRepository licenseRecordRepository;

    @Autowired
    private AsyncOutboxRepository asyncOutboxRepository;

    @Autowired
    private AlertDispatchService alertDispatchService;

    @Autowired
    private HqAdminUserRepository adminUserRepository;

    @Autowired
    private RedisMiddlewareService redisMiddlewareService;

    private JsonNode login(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refresh_token").isNotEmpty())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString());
    }

    @Test
    void fullEnterpriseSecurityFlywayRbacHmacAndEncryptionLifecycle() throws Exception {
        // 1. Health, Actuator & OpenAPI 3 spec
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.version").value("3.0.0"));

        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));

        // OpenAPI spec is restricted by default in production (unauthenticated -> 401)
        mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isUnauthorized());

        // 2. Verify raw SQL columns & BYTEA files are 100% encrypted (ZERO plaintext!)
        List<Map<String, Object>> rawOrgs = jdbcTemplate.queryForList(
                "SELECT org_code, school_name, server_serial, device_secret FROM hq_organizations"
        );
        assertThat(rawOrgs).isNotEmpty();
        for (Map<String, Object> row : rawOrgs) {
            assertThat(String.valueOf(row.get("school_name"))).startsWith("ENC:v1:").doesNotContain("小学");
            assertThat(String.valueOf(row.get("server_serial"))).startsWith("ENC:v1:").doesNotContain("YQSRV");
            assertThat(String.valueOf(row.get("device_secret"))).startsWith("ENC:v1:").doesNotContain("yqdev_");
        }

        byte[] rawPrivBlob = jdbcTemplate.queryForObject(
                "SELECT encrypted_blob FROM hq_encrypted_files WHERE file_id = 'FILE-KEY-SIGNING-PRIV'",
                byte[].class
        );
        assertThat(rawPrivBlob).isNotNull();
        assertThat(new String(rawPrivBlob, StandardCharsets.ISO_8859_1))
                .startsWith("YQEF01").doesNotContain("BEGIN PRIVATE KEY");

        // 3. Login all 4 RBAC roles + verify single-use refresh token rotation
        JsonNode superLogin = login("admin", "admin123");
        String superToken = superLogin.path("token").asText();
        String superRefresh = superLogin.path("refresh_token").asText();

        MvcResult refreshRes = mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refresh_token\":\"" + superRefresh + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.refresh_token").isNotEmpty())
                .andReturn();
        superToken = objectMapper.readTree(refreshRes.getResponse().getContentAsString()).path("token").asText();

        // Reusing rotated refresh token must fail with 401
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refresh_token\":\"" + superRefresh + "\"}"))
                .andExpect(status().isUnauthorized());

        String licenseMgrToken = login("hqadmin", "hqadmin123").path("token").asText();
        String opsToken = login("opsadmin", "opsadmin123").path("token").asText();
        String auditorToken = login("auditor", "auditor123").path("token").asText();

        // 4. Verify 4-tier Spring Security 6 RBAC enforcement
        // Auditor can read overview & audit logs, but CANNOT mutate or access Actuator metrics or admin users
        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/audit-logs?page=0&size=10").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pagination.size").value(10));
        mockMvc.perform(post("/api/v1/orgs").header("Authorization", "Bearer " + auditorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"school_name\":\"无权新建学校\",\"region\":\"广东\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        mockMvc.perform(get("/actuator/metrics").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/admin-users").header("Authorization", "Bearer " + licenseMgrToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/control/commands").header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"all_orgs\":true,\"command_type\":\"FORCE_HEARTBEAT\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/actuator/metrics").header("Authorization", "Bearer " + opsToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/v3/api-docs").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/v3/api-docs").header("Authorization", "Bearer " + opsToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.openapi").isNotEmpty());
        mockMvc.perform(get("/api/v1/admin-users").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.users.length()").value(4));

        // 5. Verify Bean Validation (@Valid) + GlobalExceptionHandler structured response
        mockMvc.perform(post("/api/v1/orgs").header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"school_name\":\"\",\"region\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.trace_id").isNotEmpty())
                .andExpect(jsonPath("$.field_errors").isNotEmpty());

        // 6. Create org in strict_hmac mode + test Anti-Replay HMAC device authentication
        MvcResult createOrgRes = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "珠海企业级HMAC验证实验校",
                                  "region": "广东省珠海市香洲区",
                                  "venue_name": "具身智能 1 号机房",
                                  "server_serial": "YQSRV-HMAC-3001",
                                  "device_auth_mode": "strict_hmac",
                                  "contact_name": "李主任",
                                  "contact_phone": "13800138001"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_secret").isNotEmpty())
                .andReturn();
        JsonNode orgJson = objectMapper.readTree(createOrgRes.getResponse().getContentAsString());
        String orgId = orgJson.path("organization").path("org_id").asText();
        String deviceSecret = orgJson.path("device_secret").asText();

        // Issue license as license_manager
        mockMvc.perform(post("/api/v1/licenses")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "license_type": "subscription",
                                  "student_seats": 45,
                                  "teacher_accounts": 6,
                                  "pack_ids": ["base_v2", "secondary_virtual_lab"],
                                  "service_start_date": "2026-12-01",
                                  "service_end_date": "2027-12-01",
                                  "expire_at": "2027-12-01"
                                }
                                """.formatted(orgId)))
                .andExpect(status().isOk());

        // Dispatch cloud command as ops_operator
        MvcResult cmdRes = mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + opsToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "command_type": "PUSH_ANNOUNCEMENT",
                                  "payload": { "message": "企业级 HMAC 云控通道已就绪" }
                                }
                                """.formatted(orgId)))
                .andExpect(status().isOk())
                .andReturn();
        String cmdId = objectMapper.readTree(cmdRes.getResponse().getContentAsString())
                .path("commands").get(0).path("command_id").asText();

        // Unsigned heartbeat to strict_hmac org must be rejected (401 DEVICE_AUTH_FAILED)
        mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-HMAC-3001\",\"client_version\":\"3.0.0\",\"online_seats\":10}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("DEVICE_AUTH_FAILED"));

        // Valid HMAC-signed heartbeat succeeds
        String ts = String.valueOf(Instant.now().getEpochSecond());
        String nonce = "nonce-unique-12345678";
        String canonicalHb = "POST\n/api/v1/online/heartbeat\n" + ts + "\n" + nonce + "\nYQSRV-HMAC-3001";
        String sigHb = encryptionEngine.signDeviceHmac(deviceSecret, canonicalHb);

        mockMvc.perform(post("/api/v1/online/heartbeat")
                        .header("X-YQ-Timestamp", ts)
                        .header("X-YQ-Nonce", nonce)
                        .header("X-YQ-Signature", sigHb)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-HMAC-3001\",\"client_version\":\"3.0.0\",\"online_seats\":10}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true))
                .andExpect(jsonPath("$.pending_commands.length()").value(1));

        // Replaying the EXACT same nonce must be blocked (401 DEVICE_AUTH_FAILED)
        mockMvc.perform(post("/api/v1/online/heartbeat")
                        .header("X-YQ-Timestamp", ts)
                        .header("X-YQ-Nonce", nonce)
                        .header("X-YQ-Signature", sigHb)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-HMAC-3001\",\"client_version\":\"3.0.0\",\"online_seats\":10}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("DEVICE_AUTH_FAILED"));

        // HMAC-signed command ACK with X-YQ-Body-SHA256 succeeds (P2-15 default strict write body binding)
        String nonceAck = "nonce-ack-98765432";
        String ackPath = "/api/v1/online/commands/" + cmdId + "/ack";
        String ackBodyStrict = "{\"server_serial\":\"YQSRV-HMAC-3001\",\"status\":\"acked\",\"message\":\"已发布公告\"}";
        String ackBodySha = DbEncryptionEngine.sha256Hex(ackBodyStrict.getBytes(StandardCharsets.UTF_8));
        String sigAck = encryptionEngine.signDeviceHmac(
                deviceSecret,
                "POST\n" + ackPath + "\n" + ts + "\n" + nonceAck + "\nYQSRV-HMAC-3001\n" + ackBodySha
        );
        mockMvc.perform(post(ackPath)
                        .header("X-YQ-Timestamp", ts)
                        .header("X-YQ-Nonce", nonceAck)
                        .header("X-YQ-Body-SHA256", ackBodySha)
                        .header("X-YQ-Signature", sigAck)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(ackBodyStrict))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true));

        // 7. Online encryption key rotation (SUPER_ADMIN only) + Private Key 403 guard
        mockMvc.perform(post("/api/v1/vault/rotate-encryption").header("Authorization", "Bearer " + opsToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/vault/rotate-encryption").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.re_encrypted_files").isNumber());
        mockMvc.perform(get("/api/v1/vault/files/FILE-KEY-SIGNING-PRIV/download").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isForbidden());

        // 7b. Enterprise monitoring dashboard snapshot (accessible by all authenticated RBAC roles)
        mockMvc.perform(get("/api/v1/monitor/snapshot").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.health_status").isNotEmpty())
                .andExpect(jsonPath("$.services.length()").value(4))
                .andExpect(jsonPath("$.runtime.jvm_heap_max_mb").isNumber())
                .andExpect(jsonPath("$.database.connected").value(true))
                .andExpect(jsonPath("$.fleet.total_nodes").isNumber())
                .andExpect(jsonPath("$.history.length()").isNumber());

        // 7c. Spring AOP @Idempotent (explicit Idempotency-Key & automatic payload SHA-256 fingerprint)
        String voucherPayloadA = "{\"org_id\":\"" + orgId + "\",\"points\":200,\"note\":\"显式幂等键测试\"}";
        mockMvc.perform(post("/api/v1/vouchers/issue")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .header("Idempotency-Key", "idem-voucher-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(voucherPayloadA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));
        mockMvc.perform(post("/api/v1/vouchers/issue")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .header("Idempotency-Key", "idem-voucher-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(voucherPayloadA))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_REQUEST"));

        String voucherPayloadB = "{\"org_id\":\"" + orgId + "\",\"points\":350,\"note\":\"自动载荷指纹防重测试\"}";
        mockMvc.perform(post("/api/v1/vouchers/issue")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(voucherPayloadB))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/vouchers/issue")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(voucherPayloadB))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_REQUEST"));

        // 7d. Bucket4j tiered rate limiting headers & 429 burst enforcement on HEAVY tier
        mockMvc.perform(get("/api/v1/dashboard/overview")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("X-Real-IP", "10.99.0.88"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Rate-Limit-Remaining"))
                .andExpect(header().string("X-Rate-Limit-Policy", "api_general;limit=500;w=60"));

        for (int i = 0; i < 5; i++) {
            mockMvc.perform(get("/api/v1/audit-logs/export")
                            .header("Authorization", "Bearer " + auditorToken)
                            .header("X-Real-IP", "10.99.0.88"))
                    .andExpect(status().isOk())
                    .andExpect(header().string("X-Rate-Limit-Policy", "heavy;limit=5;w=60"));
        }
        mockMvc.perform(get("/api/v1/audit-logs/export")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("X-Real-IP", "10.99.0.88"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value("RATE_LIMITED"));

        // 7e. Async alert dispatch channel test (RBAC + @Idempotent + dry-run + monitor telemetry)
        mockMvc.perform(post("/api/v1/monitor/alerts/test")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/monitor/alerts/test")
                        .header("Authorization", "Bearer " + superToken)
                        .header("Idempotency-Key", "idem-alert-test-001"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.dispatch.status").value("dry_run"));
        mockMvc.perform(post("/api/v1/monitor/alerts/test")
                        .header("Authorization", "Bearer " + superToken)
                        .header("Idempotency-Key", "idem-alert-test-001"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_REQUEST"));

        MvcResult telemetryRes = mockMvc.perform(get("/api/v1/monitor/snapshot")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rate_limit.enabled").value(true))
                .andExpect(jsonPath("$.alert_dispatch.enabled").value(true))
                .andReturn();
        JsonNode telemetryJson = objectMapper.readTree(telemetryRes.getResponse().getContentAsString());
        assertThat(telemetryJson.path("rate_limit").path("blocked_total").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(telemetryJson.path("idempotency").path("blocked_total").asLong()).isGreaterThanOrEqualTo(3L);
        assertThat(telemetryJson.path("alert_dispatch").path("total_dry_run").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(telemetryJson.path("scheduler_lock").path("enabled").asBoolean()).isTrue();
        assertThat(telemetryJson.path("alert_dispatch").path("outbox").path("dry_run").asLong()).isGreaterThanOrEqualTo(1L);

        // 7f. Lightweight complex analytics (JPA Specification + NamedParameterJdbcTemplate + EasyExcel .xlsx & CSV)
        mockMvc.perform(post("/api/v1/analytics/summary")
                        .header("Authorization", "Bearer " + auditorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"granularity\":\"month\",\"device_auth_mode\":\"strict_hmac\",\"region_keyword\":\"珠海\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.kpis.total_orgs").value(1))
                .andExpect(jsonPath("$.by_org_type.length()").value(1))
                .andExpect(jsonPath("$.by_sku.length()").value(1))
                .andExpect(jsonPath("$.by_region.length()").value(1))
                .andExpect(jsonPath("$.renewal_pipeline.buckets.length()").value(5));

        mockMvc.perform(post("/api/v1/analytics/orgs/query")
                        .header("Authorization", "Bearer " + auditorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sort_by\":\"student_seats\",\"sort_dir\":\"desc\",\"page\":0,\"size\":10}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.subtotal.matched_orgs").isNumber())
                .andExpect(jsonPath("$.items.length()").isNumber());

        MvcResult xlsxRes = mockMvc.perform(get("/api/v1/analytics/export-xlsx?granularity=day")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("X-Real-IP", "10.99.0.77"))
                .andExpect(status().isOk())
                .andReturn();
        byte[] xlsxBytes = xlsxRes.getResponse().getContentAsByteArray();
        assertThat(xlsxBytes.length).isGreaterThan(1000);
        // ZIP / OpenXML .xlsx magic bytes "PK"
        assertThat(xlsxBytes[0]).isEqualTo((byte) 0x50);
        assertThat(xlsxBytes[1]).isEqualTo((byte) 0x4B);

        mockMvc.perform(get("/api/v1/analytics/export?granularity=day")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("X-Real-IP", "10.99.0.77"))
                .andExpect(status().isOk());

        // 7g. Persistent Outbox encryption-at-rest + manual retry
        String outboxEventId = telemetryJson.path("alert_dispatch").path("outbox").path("recent").get(0).path("event_id").asText();
        assertThat(outboxEventId).startsWith("OUT-");
        String rawOutboxTitle = jdbcTemplate.queryForObject(
                "SELECT title FROM hq_async_outbox WHERE event_id = ?", String.class, outboxEventId
        );
        assertThat(rawOutboxTitle).startsWith("ENC:v1:").doesNotContain("监控告警");
        mockMvc.perform(post("/api/v1/monitor/outbox/" + outboxEventId + "/retry")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        // 7h. Tamper-evident SHA-256 audit hash chain verification
        mockMvc.perform(get("/api/v1/audit-logs/verify-chain")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.intact").value(true))
                .andExpect(jsonPath("$.chained_logs").isNumber());

        // 7i. RFC 6238 TOTP MFA full lifecycle (setup -> enable -> encrypted DB check -> login MFA gate -> disable)
        // Ensure we are not within 1.5s of a 30s TOTP boundary so steps S-1, S, S+1 remain valid across the 3 calls
        if (Instant.now().toEpochMilli() % 30_000L > 28_500L) {
            Thread.sleep(1_600L);
        }
        long mfaBaseSec = Instant.now().getEpochSecond();
        MvcResult setupRes = mockMvc.perform(post("/api/v1/auth/mfa/setup")
                        .header("Authorization", "Bearer " + opsToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.secret").isNotEmpty())
                .andExpect(jsonPath("$.otpauth_uri").isNotEmpty())
                .andReturn();
        String mfaSecret = objectMapper.readTree(setupRes.getResponse().getContentAsString()).path("secret").asText();
        String enableCode = totpService.generateCode(mfaSecret, mfaBaseSec - 30);

        mockMvc.perform(post("/api/v1/auth/mfa/enable")
                        .header("Authorization", "Bearer " + opsToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"secret\":\"" + mfaSecret + "\",\"code\":\"" + enableCode + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mfa_enabled").value(true));

        // Re-enabling MFA while already enabled must fail with 409 CONFLICT
        mockMvc.perform(post("/api/v1/auth/mfa/enable")
                        .header("Authorization", "Bearer " + opsToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"secret\":\"" + mfaSecret + "\",\"code\":\"" + enableCode + "\"}"))
                .andExpect(status().isConflict());

        String rawMfaSecret = jdbcTemplate.queryForObject(
                "SELECT mfa_secret FROM hq_admin_users WHERE mfa_enabled = TRUE", String.class
        );
        assertThat(rawMfaSecret).startsWith("ENC:v1:").doesNotContain(mfaSecret);

        // Login without TOTP must be blocked with MFA_REQUIRED
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"opsadmin\",\"password\":\"opsadmin123\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("MFA_REQUIRED"));

        // Login with distinct TOTP step succeeds
        String loginCode = totpService.generateCode(mfaSecret, mfaBaseSec);
        MvcResult mfaLoginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"opsadmin\",\"password\":\"opsadmin123\",\"totp_code\":\"" + loginCode + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.mfa_enabled").value(true))
                .andReturn();
        String mfaOpsToken = objectMapper.readTree(mfaLoginRes.getResponse().getContentAsString()).path("token").asText();

        // Disable MFA using distinct next TOTP step cleanly
        String disableCode = totpService.generateCode(mfaSecret, mfaBaseSec + 30);
        mockMvc.perform(post("/api/v1/auth/mfa/disable")
                        .header("Authorization", "Bearer " + mfaOpsToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"opsadmin123\",\"code\":\"" + disableCode + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mfa_enabled").value(false));

        // 8. Instant logout revocation
        mockMvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void p0ConcurrencyAuditChainAtomicPointsAndProjectionsWorkCleanly() throws Exception {
        // 1. Virtual-thread concurrent tamper-evident audit hash chain (DB row lock, zero JVM synchronized)
        int auditThreads = 12;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(auditThreads);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < auditThreads; i++) {
                final int idx = i;
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    auditChainService.logAudit(null, "并发测试", "vt_tester", "ops_operator",
                            "p0_concurrent_audit", "虚拟线程并发审计 #" + idx);
                    return null;
                }));
            }
            ready.await();
            start.countDown();
            for (Future<?> f : futures) {
                f.get();
            }
        }
        Map<String, Object> chainCheck = auditChainService.verifyAuditChain();
        assertThat(chainCheck.get("intact")).isEqualTo(true);
        assertThat(chainCheck.get("broken_at_seq")).isNull();

        // 2. Concurrent voucher recharge on same organization must not lose updates
        Organization target = organizationRepository.findAllByOrderByCreatedAtDesc().get(0);
        int initialBalance = target.getPointBalance();
        int rechargeThreads = 10;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(rechargeThreads);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < rechargeThreads; i++) {
                final int idx = i;
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    licenseVoucherService.issueVoucher(target, 10, "并发点卡", "并发 #" + idx, "admin");
                    return null;
                }));
            }
            ready.await();
            start.countDown();
            for (Future<?> f : futures) {
                f.get();
            }
        }
        Organization afterRecharge = organizationRepository.findById(target.getOrgId()).orElseThrow();
        assertThat(afterRecharge.getPointBalance()).isEqualTo(initialBalance + rechargeThreads * 10);

        // 3. Concurrent license issuance must leave strictly one is_current=true record
        int licThreads = 6;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(licThreads);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < licThreads; i++) {
                final int seats = 45 + i;
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    licenseVoucherService.issueLicense(
                            target, "perpetual", seats, 5, List.of("base_v2"),
                            "2026-09-01", "2027-08-31", null, null, "CN", "zh-CN", "并发签发测试", "admin"
                    );
                    return null;
                }));
            }
            ready.await();
            start.countDown();
            for (Future<?> f : futures) {
                f.get();
            }
        }
        long currentCount = licenseRecordRepository.findByOrgIdOrderByIssuedAtDesc(target.getOrgId()).stream()
                .filter(LicenseRecord::isCurrent)
                .count();
        assertThat(currentCount).isEqualTo(1L);

        // 4. EncryptedFileSummaryView projection excludes BYTEA while still decrypting file_name via @Convert
        String superToken = login("admin", "admin123").path("token").asText();
        MvcResult vaultRes = mockMvc.perform(get("/api/v1/vault/status")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode files = objectMapper.readTree(vaultRes.getResponse().getContentAsString()).path("files");
        assertThat(files.isArray() && !files.isEmpty()).isTrue();
        for (JsonNode f : files) {
            assertThat(f.path("file_name").asText()).doesNotStartWith("ENC:");
        }
    }

    @Test
    void p1ResilienceCaffeineSingleflightAndOutboxClaimWorkCleanly() throws Exception {
        String superToken = login("admin", "admin123").path("token").asText();

        // 1. Resilience4j & Caffeine L1 telemetry exposed on monitoring snapshot
        MvcResult snap1 = mockMvc.perform(get("/api/v1/monitor/snapshot")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resilience.circuit_breakers.redis.state").value("CLOSED"))
                .andExpect(jsonPath("$.resilience.circuit_breakers.alertWebhook.state").value("CLOSED"))
                .andExpect(jsonPath("$.resilience.circuit_breakers.alertMail.state").value("CLOSED"))
                .andExpect(jsonPath("$.resilience.bulkheads.alertWebhook.max_allowed_concurrent_calls").value(8))
                .andExpect(jsonPath("$.l1_cache.overview").exists())
                .andReturn();
        assertThat(snap1.getResponse().getStatus()).isEqualTo(200);

        // 2. Micrometer Actuator exposes Resilience4j metrics and custom HQ gauges
        // (Prometheus scrape endpoint requires a live web server / PrometheusMeterRegistry export enabled)
        mockMvc.perform(get("/actuator/metrics/resilience4j.circuitbreaker.state")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("resilience4j.circuitbreaker.state"));
        mockMvc.perform(get("/actuator/metrics/yq_hq_online_nodes")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("yq_hq_online_nodes"));

        // 3. Caffeine L1 cache hit increment + flush-cache invalidation
        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk());
        JsonNode beforeHit = objectMapper.readTree(mockMvc.perform(get("/api/v1/monitor/snapshot")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .path("l1_cache").path("overview");
        long hitsBefore = beforeHit.path("hits").asLong();
        long missesBefore = beforeHit.path("misses").asLong();

        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk());
        JsonNode afterHit = objectMapper.readTree(mockMvc.perform(get("/api/v1/monitor/snapshot")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .path("l1_cache").path("overview");
        assertThat(afterHit.path("hits").asLong()).isGreaterThan(hitsBefore);

        mockMvc.perform(post("/api/v1/vault/redis/flush-cache").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk());
        JsonNode afterFlush = objectMapper.readTree(mockMvc.perform(get("/api/v1/monitor/snapshot")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .path("l1_cache").path("overview");
        assertThat(afterFlush.path("misses").asLong()).isGreaterThan(missesBefore);

        // 4. Atomic multi-worker Outbox claim (no duplicate processing)
        String oldCreated = Instant.now().minus(Duration.ofMinutes(20)).toString();
        List<String> createdIds = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            AsyncOutboxEvent ev = new AsyncOutboxEvent();
            String id = "OUT-P1-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase();
            ev.setEventId(id);
            ev.setTopic("alert_dispatch");
            ev.setSeverity("info");
            ev.setSource("p1_test");
            ev.setTitle("并发抢占测试 #" + i);
            ev.setPayloadJson("{\"detail\":\"test\"}");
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
        Set<String> allClaimed = new HashSet<>(workerA);
        allClaimed.addAll(workerB);
        assertThat(workerA).hasSize(2);
        assertThat(workerB).hasSize(2);
        assertThat(allClaimed).hasSize(4);
        assertThat(allClaimed).containsExactlyInAnyOrderElementsOf(createdIds);
        for (String id : createdIds) {
            assertThat(asyncOutboxRepository.findById(id).orElseThrow().getStatus()).isEqualTo("processing");
        }

        // 5. Stale 'processing' recovery moves abandoned row back to 'retry_wait'
        String staleId = createdIds.get(0);
        AsyncOutboxEvent staleEv = asyncOutboxRepository.findById(staleId).orElseThrow();
        staleEv.setUpdatedAt(Instant.now().minus(Duration.ofMinutes(10)).toString());
        asyncOutboxRepository.saveAndFlush(staleEv);
        int recovered = alertDispatchService.recoverStaleProcessingEvents(Duration.ofMinutes(5));
        assertThat(recovered).isGreaterThanOrEqualTo(1);
        assertThat(asyncOutboxRepository.findById(staleId).orElseThrow().getStatus()).isEqualTo("retry_wait");
    }

    @Test
    void p2DistributedTracingAndTopologyTelemetryWorkCleanly() throws Exception {
        // 1. Incoming W3C traceparent propagates into X-Trace-Id, X-Span-Id, and traceparent response header
        String superToken = login("admin", "admin123").path("token").asText();

        String traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
        String incomingTp = "00-" + traceId + "-00f067aa0ba902b7-01";
        MvcResult tracedRes = mockMvc.perform(get("/api/v1/health")
                        .header("traceparent", incomingTp))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Trace-Id", traceId))
                .andExpect(header().exists("X-Span-Id"))
                .andExpect(header().exists("traceparent"))
                .andReturn();
        assertThat(tracedRes.getResponse().getHeader("X-Span-Id")).matches("[0-9a-f]{16}");
        assertThat(tracedRes.getResponse().getHeader("traceparent")).contains(traceId);

        // 2. Request without traceparent automatically gets a valid W3C 32-hex traceId + 16-hex spanId
        MvcResult freshRes = mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(header().exists("X-Span-Id"))
                .andReturn();
        assertThat(freshRes.getResponse().getHeader("X-Trace-Id")).matches("[0-9a-f]{32}");
        assertThat(freshRes.getResponse().getHeader("X-Span-Id")).matches("[0-9a-f]{16}");

        // 3. Monitoring snapshot exposes tracing, read/write routing, s3Vault resilience, and vault storage telemetry
        mockMvc.perform(get("/api/v1/monitor/snapshot")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tracing.engine").value("Micrometer Tracing + OpenTelemetry"))
                .andExpect(jsonPath("$.tracing.w3c_traceparent").value(true))
                .andExpect(jsonPath("$.database.read_write_split.mode").value("SINGLE_PRIMARY"))
                .andExpect(jsonPath("$.database.hikari.max_pool_size").isNumber())
                .andExpect(jsonPath("$.vault_storage.configured_storage_type").value("postgres"))
                .andExpect(jsonPath("$.resilience.circuit_breakers.s3Vault.state").value("CLOSED"));

        // 4. Vault status exposes storage telemetry and per-file storage_backend metadata
        MvcResult vaultRes = mockMvc.perform(get("/api/v1/vault/status")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode vaultJson = objectMapper.readTree(vaultRes.getResponse().getContentAsString());
        assertThat(vaultJson.path("vault_storage").path("postgres_file_count").asLong()).isGreaterThanOrEqualTo(1L);
        assertThat(vaultJson.path("files").isArray() && !vaultJson.path("files").isEmpty()).isTrue();
        for (JsonNode f : vaultJson.path("files")) {
            assertThat(f.path("storage_backend").asText()).isEqualTo("postgres");
        }
    }

    @Test
    void serialLicenseApplicationApproveAndAutoPushLifecycleWorks() throws Exception {
        String serial = "YQSRV-APP-8801";

        // 1. Before submission, status endpoint returns "none"
        mockMvc.perform(get("/api/v1/online/license-apply/status")
                        .param("server_serial", serial))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.status").value("none"))
                .andExpect(jsonPath("$.registered").value(false));

        // 2. Public self-service license application submission by serial
        String applyBody = """
                {
                  "server_serial": "yqsrv-app-8801",
                  "school_name": "深圳序列号申请实验学校",
                  "venue_name": "信息科技 2 号机房",
                  "region": "广东省 · 深圳市",
                  "contact_name": "王老师",
                  "contact_phone": "13900139001",
                  "requested_license_type": "perpetual",
                  "requested_seats": 45,
                  "requested_teachers": 5,
                  "requested_packs": ["base_v2", "park_expansion"],
                  "client_version": "2.0.0",
                  "note": "机房教师主机首次开通申请"
                }
                """;
        MvcResult applyRes = mockMvc.perform(post("/api/v1/online/license-apply")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(applyBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.status").value("pending"))
                .andExpect(jsonPath("$.server_serial").value(serial))
                .andReturn();
        String appId = objectMapper.readTree(applyRes.getResponse().getContentAsString())
                .path("application_id").asText();
        assertThat(appId).startsWith("APP-");

        // 3. Re-submitting while pending does NOT allow unauthenticated overwrite (returns already_pending=true + PII-stripped status)
        MvcResult reapplyRes = mockMvc.perform(post("/api/v1/online/license-apply")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(applyBody.replace("\"requested_seats\": 45", "\"requested_seats\": 60")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.already_pending").value(true))
                .andExpect(jsonPath("$.application_id").value(appId))
                .andExpect(jsonPath("$.application.requested_seats").value(45))
                .andExpect(jsonPath("$.application.contact_name").doesNotExist())
                .andExpect(jsonPath("$.application.contact_phone").doesNotExist())
                .andReturn();
        assertThat(reapplyRes.getResponse().getStatus()).isEqualTo(200);

        // Verify sensitive columns in DB are encrypted at rest
        String rawSerial = jdbcTemplate.queryForObject(
                "SELECT server_serial FROM hq_license_applications WHERE application_id = ?",
                String.class, appId
        );
        assertThat(rawSerial).startsWith("ENC:v1:").doesNotContain(serial);

        // 4. Status endpoint reflects pending
        mockMvc.perform(get("/api/v1/online/license-apply/status")
                        .param("server_serial", serial))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("pending"))
                .andExpect(jsonPath("$.application_id").value(appId));

        // 5. HQ Admin lists and approves application (auto-creates Org + signs EDU-H1 license + queues PUSH_LICENSE)
        String superToken = login("admin", "admin123").path("token").asText();
        String auditorToken = login("auditor", "auditor123").path("token").asText();

        mockMvc.perform(get("/api/v1/license-applications?status=pending")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pending_count").isNumber());

        // Auditor cannot approve
        mockMvc.perform(post("/api/v1/license-applications/" + appId + "/approve")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isForbidden());

        MvcResult approveRes = mockMvc.perform(post("/api/v1/license-applications/" + appId + "/approve")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "license_type": "perpetual",
                                  "student_seats": 45,
                                  "teacher_accounts": 5,
                                  "pack_ids": ["base_v2", "park_expansion", "secondary_virtual_lab"],
                                  "auto_push": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.application.status").value("approved"))
                .andExpect(jsonPath("$.license.sku").value("EDU-H1"))
                .andExpect(jsonPath("$.command.command_type").value("PUSH_LICENSE"))
                .andExpect(jsonPath("$.device_secret").isNotEmpty())
                .andReturn();
        JsonNode approveJson = objectMapper.readTree(approveRes.getResponse().getContentAsString());
        String issuedLicId = approveJson.path("license").path("license_id").asText();
        String appDeviceSecret = approveJson.path("device_secret").asText();

        // 6. Status endpoint now shows approved + registered + active license, includes non-PII review_note, and strips PII
        mockMvc.perform(get("/api/v1/online/license-apply/status")
                        .param("server_serial", serial))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("approved"))
                .andExpect(jsonPath("$.registered").value(true))
                .andExpect(jsonPath("$.has_active_license").value(true))
                .andExpect(jsonPath("$.issued_license_id").value(issuedLicId))
                .andExpect(jsonPath("$.review_note").isNotEmpty())
                .andExpect(jsonPath("$.application.review_note").isNotEmpty())
                .andExpect(jsonPath("$.application.contact_name").doesNotExist())
                .andExpect(jsonPath("$.application.contact_phone").doesNotExist())
                .andExpect(jsonPath("$.application.reviewed_by").doesNotExist())
                .andExpect(jsonPath("$.application.org_id").doesNotExist());

        // 7. School node heartbeat pulls PUSH_LICENSE + signed_license_json + signed cloud_policy + current_signed_license_json
        MvcResult initialHeartbeat = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "server_serial": "YQSRV-APP-8801",
                                  "client_version": "2.0.0",
                                  "online_seats": 0,
                                  "silent": false
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.registered").value(true))
                .andExpect(jsonPath("$.hq_public_key_pem").isNotEmpty())
                .andExpect(jsonPath("$.cloud_policy.server_serial").value(serial))
                .andExpect(jsonPath("$.cloud_policy_sig").isNotEmpty())
                .andExpect(jsonPath("$.pending_commands[0].command_type").value("PUSH_LICENSE"))
                .andExpect(jsonPath("$.pending_commands[0].payload.signed_license_json").isNotEmpty())
                .andExpect(jsonPath("$.current_signed_license_json").isNotEmpty())
                .andReturn();
        JsonNode initial = objectMapper.readTree(initialHeartbeat.getResponse().getContentAsString());
        assertThat(cryptoService.verifyCanonical(initial.path("cloud_policy"), initial.path("cloud_policy_sig").asText())).isTrue();
        String initialSignature = objectMapper.readTree(initial.path("current_signed_license_json").asText())
                .path("signature").asText();
        String commandId = initial.path("pending_commands").get(0).path("command_id").asText();
        String ackPath = "/api/v1/online/commands/" + commandId + "/ack";
        String ackBody = objectMapper.writeValueAsString(Map.of("server_serial", serial, "status", "acked"));
        // Even in hybrid mode, a forged/invalid HMAC signature header MUST be rejected
        mockMvc.perform(post(ackPath)
                        .header("X-YQ-Timestamp", String.valueOf(Instant.now().getEpochSecond()))
                        .header("X-YQ-Nonce", "nonce-bad-sig-123456")
                        .header("X-YQ-Signature", "deadbeef-invalid-sig")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(ackBody))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("DEVICE_AUTH_FAILED"));

        // HMAC-signed ACK succeeds
        String ackTs = String.valueOf(Instant.now().getEpochSecond());
        String ackNonce = "nonce-app-ack-" + UUID.randomUUID().toString().substring(0, 8);
        String ackSig = encryptionEngine.signDeviceHmac(appDeviceSecret,
                "POST\n" + ackPath + "\n" + ackTs + "\n" + ackNonce + "\n" + serial);
        mockMvc.perform(post(ackPath)
                        .header("X-YQ-Timestamp", ackTs)
                        .header("X-YQ-Nonce", ackNonce)
                        .header("X-YQ-Signature", ackSig)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(ackBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true));

        String silentHeartbeat = objectMapper.writeValueAsString(Map.of(
                "server_serial", serial, "silent", true, "installed_license_signature", initialSignature
        ));
        mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(silentHeartbeat))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.current_signed_license_json").doesNotExist());
        mockMvc.perform(put("/api/v1/licenses/{id}", issuedLicId)
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"student_seats\":90}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.license.license_id").value(issuedLicId));
        MvcResult renewedHeartbeat = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(silentHeartbeat))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.current_signed_license_json").isNotEmpty())
                .andReturn();
        JsonNode renewed = objectMapper.readTree(renewedHeartbeat.getResponse().getContentAsString());
        JsonNode renewedLicense = objectMapper.readTree(renewed.path("current_signed_license_json").asText());
        assertThat(renewedLicense.path("payload").path("student_seats").asInt()).isEqualTo(90);
        assertThat(renewedLicense.path("signature").asText()).isNotEqualTo(initialSignature);
    }

    @Test
    void hqTeacherSyncDispatchesSignedRosterWithPbkdf2Hash() throws Exception {
        String superToken = login("admin", "admin123").path("token").asText();
        Organization org = organizationRepository.findAllByOrderByCreatedAtDesc().get(0);

        mockMvc.perform(post("/api/v1/teachers")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "username": "sync_t_01",
                                  "display_name": "同步测试教师",
                                  "password": "SyncPass#2027"
                                }
                                """.formatted(org.getOrgId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        // Unsigned heartbeat does NOT expose teacher roster when require-hmac-for-teacher-roster=true (default)
        mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "server_serial": "%s",
                                  "client_version": "2.0.0",
                                  "online_seats": 0,
                                  "silent": false
                                }
                                """.formatted(org.getServerSerial())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.signed_teacher_roster").doesNotExist())
                .andExpect(jsonPath("$.roster_requires_hmac").value(true));

        // HMAC-signed heartbeat receives signed_teacher_roster containing PBKDF2 password hash
        String tsRoster = String.valueOf(Instant.now().getEpochSecond());
        String nonceRoster = "nonce-roster-" + UUID.randomUUID().toString().substring(0, 8);
        String sigRoster = encryptionEngine.signDeviceHmac(org.getDeviceSecret(),
                "POST\n/api/v1/online/heartbeat\n" + tsRoster + "\n" + nonceRoster + "\n" + org.getServerSerial().toUpperCase());

        MvcResult hbRes = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .header("X-YQ-Timestamp", tsRoster)
                        .header("X-YQ-Nonce", nonceRoster)
                        .header("X-YQ-Signature", sigRoster)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "server_serial": "%s",
                                  "client_version": "2.0.0",
                                  "online_seats": 0,
                                  "silent": false
                                }
                                """.formatted(org.getServerSerial())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true))
                .andExpect(jsonPath("$.signed_teacher_roster.format").value("yq-teacher-roster-v1"))
                .andExpect(jsonPath("$.signed_teacher_roster.signature").isNotEmpty())
                .andReturn();

        JsonNode hbJson = objectMapper.readTree(hbRes.getResponse().getContentAsString());
        JsonNode teachers = hbJson.path("signed_teacher_roster").path("payload").path("teachers");
        boolean foundSynced = false;
        for (JsonNode t : teachers) {
            if ("sync_t_01".equals(t.path("username").asText())) {
                assertThat(t.path("password_hash").asText()).startsWith("pbkdf2$120000$");
                assertThat(t.path("active").asBoolean()).isTrue();
                foundSynced = true;
            }
        }
        assertThat(foundSynced).isTrue();
    }

    @Test
    void p0EnterpriseHardeningSecurityKeyRotationMeterConsumeAndConcurrentApprovalWork() throws Exception {
        String superToken = login("admin", "admin123").path("token").asText();

        // 1. Query-string ?token= authentication MUST be rejected (prevents URL/log token leakage)
        mockMvc.perform(get("/api/v1/auth/me").param("token", superToken))
                .andExpect(status().isUnauthorized());

        // 2. Security response headers MUST be present
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Referrer-Policy", "strict-origin-when-cross-origin"))
                .andExpect(header().exists("Content-Security-Policy"));

        // 3. Anti-enumeration login error message must be identical for unknown user vs wrong password
        MvcResult unknownUserRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"no_such_user_xyz\",\"password\":\"wrongpass123\"}"))
                .andExpect(status().isUnauthorized())
                .andReturn();
        MvcResult badPassRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"wrongpass123\"}"))
                .andExpect(status().isUnauthorized())
                .andReturn();
        assertThat(objectMapper.readTree(unknownUserRes.getResponse().getContentAsString()).path("message").asText())
                .isEqualTo(objectMapper.readTree(badPassRes.getResponse().getContentAsString()).path("message").asText());

        // 4. Untrusted direct peer spoofing X-Real-IP MUST NOT bypass rate limit
        for (int i = 0; i < 5; i++) {
            final int idx = i;
            mockMvc.perform(get("/api/v1/audit-logs/export")
                            .header("Authorization", "Bearer " + superToken)
                            .header("X-Real-IP", "198.51.100." + (idx + 1))
                            .with(req -> {
                                req.setRemoteAddr("203.0.113.99");
                                return req;
                            }))
                    .andExpect(status().isOk());
        }
        mockMvc.perform(get("/api/v1/audit-logs/export")
                        .header("Authorization", "Bearer " + superToken)
                        .header("X-Real-IP", "198.51.100.250")
                        .with(req -> {
                            req.setRemoteAddr("203.0.113.99");
                            return req;
                        }))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("RATE_LIMITED"));

        // 5. Role demotion immediately revokes active sessions + TOTP same-step replay blocked
        MvcResult createAdminRes = mockMvc.perform(post("/api/v1/admin-users")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"p0_sec_user\",\"display_name\":\"P0测试员\",\"role\":\"ops_operator\",\"password\":\"P0SecPass#2026\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String tempUid = objectMapper.readTree(createAdminRes.getResponse().getContentAsString()).path("uid").asText();
        String tempToken = login("p0_sec_user", "P0SecPass#2026").path("token").asText();

        // Enable MFA and verify same-step replay is rejected
        if (Instant.now().toEpochMilli() % 30_000L > 28_500L) {
            Thread.sleep(1_600L);
        }
        long secBase = Instant.now().getEpochSecond();
        MvcResult mfaSetup = mockMvc.perform(post("/api/v1/auth/mfa/setup")
                        .header("Authorization", "Bearer " + tempToken))
                .andExpect(status().isOk())
                .andReturn();
        String mfaSecret = objectMapper.readTree(mfaSetup.getResponse().getContentAsString()).path("secret").asText();
        String enableOtp = totpService.generateCode(mfaSecret, secBase - 30);
        mockMvc.perform(post("/api/v1/auth/mfa/enable")
                        .header("Authorization", "Bearer " + tempToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"secret\":\"" + mfaSecret + "\",\"code\":\"" + enableOtp + "\"}"))
                .andExpect(status().isOk());

        String otp = totpService.generateCode(mfaSecret, secBase);
        MvcResult mfaFirstLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"p0_sec_user\",\"password\":\"P0SecPass#2026\",\"totp_code\":\"" + otp + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String mfaToken = objectMapper.readTree(mfaFirstLogin.getResponse().getContentAsString()).path("token").asText();

        // Replaying exact same TOTP code in the same 30s window must fail
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"p0_sec_user\",\"password\":\"P0SecPass#2026\",\"totp_code\":\"" + otp + "\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("MFA_REQUIRED"));

        // Demoting role from ops_operator -> auditor must instantly invalidate mfaToken
        mockMvc.perform(patch("/api/v1/admin-users/" + tempUid)
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"auditor\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + mfaToken))
                .andExpect(status().isUnauthorized());

        // 6. EDU-Y1 metered point consumption closed-loop (HMAC verified + idempotent by batch_id + overdraft guard)
        Organization org = organizationRepository.findAllByOrderByCreatedAtDesc().get(0);
        licenseVoucherService.issueVoucher(org, 100, "P0核销测试充值", "test", "admin");
        Organization refreshedOrg = organizationRepository.findById(org.getOrgId()).orElseThrow();
        int balanceBefore = refreshedOrg.getPointBalance();
        String batchId = "BATCH-P0-" + UUID.randomUUID().toString().substring(0, 8);
        String consumeJson = objectMapper.writeValueAsString(Map.of(
                "server_serial", refreshedOrg.getServerSerial(),
                "batch_id", batchId,
                "points", 30,
                "billing_mode", "seat_session",
                "detail", "P0 闭环扣点测试"
        ));
        String tsMeter = String.valueOf(Instant.now().getEpochSecond());
        String consumeSha = DbEncryptionEngine.sha256Hex(consumeJson.getBytes(StandardCharsets.UTF_8));
        String nonce1 = "nonce-meter-1-" + UUID.randomUUID().toString().substring(0, 8);
        String sig1 = encryptionEngine.signDeviceHmac(refreshedOrg.getDeviceSecret(),
                "POST\n/api/v1/online/meter-consume\n" + tsMeter + "\n" + nonce1 + "\n" + refreshedOrg.getServerSerial().toUpperCase() + "\n" + consumeSha);
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .header("X-YQ-Timestamp", tsMeter)
                        .header("X-YQ-Nonce", nonce1)
                        .header("X-YQ-Body-SHA256", consumeSha)
                        .header("X-YQ-Signature", sig1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true))
                .andExpect(jsonPath("$.idempotent_replay").value(false))
                .andExpect(jsonPath("$.point_balance").value(balanceBefore - 30));

        // Replaying same batch_id with fresh HMAC nonce returns idempotent_replay=true without double-deducting
        String nonce2 = "nonce-meter-2-" + UUID.randomUUID().toString().substring(0, 8);
        String sig2 = encryptionEngine.signDeviceHmac(refreshedOrg.getDeviceSecret(),
                "POST\n/api/v1/online/meter-consume\n" + tsMeter + "\n" + nonce2 + "\n" + refreshedOrg.getServerSerial().toUpperCase() + "\n" + consumeSha);
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .header("X-YQ-Timestamp", tsMeter)
                        .header("X-YQ-Nonce", nonce2)
                        .header("X-YQ-Body-SHA256", consumeSha)
                        .header("X-YQ-Signature", sig2)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(consumeJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.idempotent_replay").value(true))
                .andExpect(jsonPath("$.point_balance").value(balanceBefore - 30));

        // Overdraft attempt is rejected with 400
        String nonce3 = "nonce-meter-3-" + UUID.randomUUID().toString().substring(0, 8);
        String overdraftJson = objectMapper.writeValueAsString(Map.of(
                "server_serial", refreshedOrg.getServerSerial(),
                "batch_id", "BATCH-OVER-" + UUID.randomUUID().toString().substring(0, 8),
                "points", balanceBefore + 500
        ));
        String overdraftSha = DbEncryptionEngine.sha256Hex(overdraftJson.getBytes(StandardCharsets.UTF_8));
        String sig3 = encryptionEngine.signDeviceHmac(refreshedOrg.getDeviceSecret(),
                "POST\n/api/v1/online/meter-consume\n" + tsMeter + "\n" + nonce3 + "\n" + refreshedOrg.getServerSerial().toUpperCase() + "\n" + overdraftSha);
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .header("X-YQ-Timestamp", tsMeter)
                        .header("X-YQ-Nonce", nonce3)
                        .header("X-YQ-Body-SHA256", overdraftSha)
                        .header("X-YQ-Signature", sig3)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(overdraftJson))
                .andExpect(status().isBadRequest());

        // 7. Concurrent license application approvals: strictly 1 succeeds, others fail cleanly
        String concSerial = "YQSRV-CONC-9901";
        MvcResult concApply = mockMvc.perform(post("/api/v1/online/license-apply")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"" + concSerial + "\",\"school_name\":\"并发审批实验校\",\"region\":\"广东省深圳市\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String concAppId = objectMapper.readTree(concApply.getResponse().getContentAsString()).path("application_id").asText();

        int approveThreads = 4;
        int succeededApprovals = 0;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(approveThreads);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < approveThreads; i++) {
                final int idx = i;
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return mockMvc.perform(post("/api/v1/license-applications/" + concAppId + "/approve")
                                    .header("Authorization", "Bearer " + superToken)
                                    .header("Idempotency-Key", "conc-approve-" + idx)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("{\"license_type\":\"perpetual\",\"student_seats\":45}"))
                            .andReturn().getResponse().getStatus();
                }));
            }
            ready.await();
            start.countDown();
            for (Future<Integer> f : futures) {
                if (f.get() == 200) succeededApprovals++;
            }
        }
        assertThat(succeededApprovals).isEqualTo(1);

        // 8. Guaranteed raw JDBC key rotation re-encrypts all 11 tables (including vouchers, audit_logs, applications)
        Map<String, Object> voucherRowBefore = jdbcTemplate.queryForMap(
                "SELECT voucher_id, note FROM hq_vouchers WHERE note IS NOT NULL LIMIT 1"
        );
        String targetVoucherId = String.valueOf(voucherRowBefore.get("voucher_id"));
        String rawVoucherNoteBefore = String.valueOf(voucherRowBefore.get("note"));
        Map<String, Object> auditRowBefore = jdbcTemplate.queryForMap(
                "SELECT log_id, detail FROM hq_audit_logs ORDER BY created_at DESC LIMIT 1"
        );
        String targetLogId = String.valueOf(auditRowBefore.get("log_id"));
        String rawAuditDetailBefore = String.valueOf(auditRowBefore.get("detail"));

        mockMvc.perform(post("/api/v1/vault/rotate-encryption")
                        .header("Authorization", "Bearer " + superToken)
                        .header("X-Real-IP", "10.99.0.66")
                        .header("Idempotency-Key", "p0-rotate-verify"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.encrypted_tables").value(cn.yuanqee.arena.hq.service.VaultMaintenanceService.ENCRYPTED_TABLE_COUNT));

        String rawVoucherNoteAfter = jdbcTemplate.queryForObject(
                "SELECT note FROM hq_vouchers WHERE voucher_id = ?", String.class, targetVoucherId
        );
        String rawAuditDetailAfter = jdbcTemplate.queryForObject(
                "SELECT detail FROM hq_audit_logs WHERE log_id = ?", String.class, targetLogId
        );
        assertThat(rawVoucherNoteAfter).startsWith("ENC:v1:").isNotEqualTo(rawVoucherNoteBefore);
        assertThat(rawAuditDetailAfter).startsWith("ENC:v1:").isNotEqualTo(rawAuditDetailBefore);

        // Audit hash chain remains 100% intact after re-encrypting hq_audit_logs (keyset-streamed verification)
        mockMvc.perform(get("/api/v1/audit-logs/verify-chain")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.intact").value(true))
                .andExpect(jsonPath("$.verified_logs").isNumber());

        // 9. P1 true database SQL pagination across licenses, vouchers, teachers, and applications
        mockMvc.perform(get("/api/v1/licenses?page=0&size=2")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.licenses.length()").value(2))
                .andExpect(jsonPath("$.pagination.size").value(2))
                .andExpect(jsonPath("$.pagination.total").isNumber());

        mockMvc.perform(get("/api/v1/vouchers?page=0&size=1")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.vouchers.length()").value(1))
                .andExpect(jsonPath("$.pagination.size").value(1));

        mockMvc.perform(get("/api/v1/teachers?page=0&size=2")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teachers.length()").value(2))
                .andExpect(jsonPath("$.pagination.size").value(2));

        mockMvc.perform(get("/api/v1/license-applications?page=0&size=1")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.applications.length()").value(1))
                .andExpect(jsonPath("$.pagination.size").value(1));

        // 10. P1 streaming audit CSV export with bounded limit
        MvcResult csvStreamRes = mockMvc.perform(get("/api/v1/audit-logs/export?limit=5")
                        .header("Authorization", "Bearer " + superToken)
                        .header("X-Real-IP", "10.99.0.55"))
                .andExpect(status().isOk())
                .andReturn();
        String csvText = csvStreamRes.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(csvText).startsWith("\uFEFF日志编号,");
        String[] csvLines = csvText.trim().split("\\r?\\n");
        assertThat(csvLines.length).isLessThanOrEqualTo(6); // header + at most 5 rows
    }

    @Test
    void wave3EnterpriseSecurityConcurrencyAndHardeningWork() throws Exception {
        String superToken = login("admin", "admin123").path("token").asText();
        String auditorToken = login("auditor", "auditor123").path("token").asText();
        String licenseMgrToken = login("hqadmin", "hqadmin123").path("token").asText();

        // 1. OpenAPI /v3/api-docs.yaml 401 gate + default-deny on unknown paths
        mockMvc.perform(get("/v3/api-docs.yaml"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/v3/api-docs.yaml").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/v3/api-docs.yaml").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/unlisted-internal-endpoint"))
                .andExpect(status().isUnauthorized());

        // 2. Forged X-Forwarded-For rate-limit protection (both untrusted direct peer AND multi-hop behind trusted proxy)
        for (int i = 0; i < 5; i++) {
            final int idx = i;
            mockMvc.perform(get("/api/v1/audit-logs/export?limit=2")
                            .header("Authorization", "Bearer " + superToken)
                            .header("X-Forwarded-For", "198.51.100." + (idx + 10) + ", 198.51.100.222")
                            .with(req -> {
                                req.setRemoteAddr("127.0.0.1");
                                return req;
                            }))
                    .andExpect(status().isOk());
        }
        // Rotating forged left-most XFF hop while rightmost real client IP is 198.51.100.222 MUST still hit 429
        mockMvc.perform(get("/api/v1/audit-logs/export?limit=2")
                        .header("Authorization", "Bearer " + superToken)
                        .header("X-Forwarded-For", "203.0.113.250, 198.51.100.222")
                        .with(req -> {
                            req.setRemoteAddr("127.0.0.1");
                            return req;
                        }))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("RATE_LIMITED"));

        // 3. must_change_password 403 PASSWORD_CHANGE_REQUIRED enforcement & tokens_invalid_before watermark
        String pwdUser = "w3_pwd_user_" + UUID.randomUUID().toString().substring(0, 6);
        MvcResult createdPwdUser = mockMvc.perform(post("/api/v1/admin-users")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + pwdUser + "\",\"display_name\":\"首次改密测试\",\"role\":\"ops_operator\",\"password\":\"InitPass#2026\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String pwdUid = objectMapper.readTree(createdPwdUser.getResponse().getContentAsString()).path("uid").asText();
        jdbcTemplate.update("UPDATE hq_admin_users SET must_change_password = TRUE WHERE uid = ?", pwdUid);

        JsonNode mustChangeLogin = login(pwdUser, "InitPass#2026");
        assertThat(mustChangeLogin.path("user").path("must_change_password").asBoolean()).isTrue();
        String mustChangeToken = mustChangeLogin.path("token").asText();

        // Accessing protected APIs while must_change_password=true MUST return 403 PASSWORD_CHANGE_REQUIRED
        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + mustChangeToken))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PASSWORD_CHANGE_REQUIRED"));
        // /api/v1/auth/me remains allowed
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + mustChangeToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.must_change_password").value(true));
        // Changing password clears must_change_password, advances tokens_invalid_before, and invalidates old token
        mockMvc.perform(post("/api/v1/auth/change-password")
                        .header("Authorization", "Bearer " + mustChangeToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"old_password\":\"InitPass#2026\",\"new_password\":\"NewStrongPass#2026\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + mustChangeToken))
                .andExpect(status().isUnauthorized());

        String postPwdToken = login(pwdUser, "NewStrongPass#2026").path("token").asText();
        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + postPwdToken))
                .andExpect(status().isOk());

        // logout-all advances tokens_invalid_before and immediately invalidates the session
        mockMvc.perform(post("/api/v1/auth/logout-all").header("Authorization", "Bearer " + postPwdToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + postPwdToken))
                .andExpect(status().isUnauthorized());

        // Short reset_password rejected by @Valid @Size(min=6)
        mockMvc.perform(patch("/api/v1/admin-users/" + pwdUid)
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reset_password\":\"123\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // Self-demotion of SUPER_ADMIN is forbidden
        mockMvc.perform(patch("/api/v1/admin-users/hq_super_01")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"auditor\"}"))
                .andExpect(status().isBadRequest());

        // 4. /api/v1/online/verify dynamic canonical path + X-YQ-Body-SHA256 + device_auth_mode downgrade RBAC
        MvcResult orgRes = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "=CMD|' /C calc'!A0 实验校",
                                  "region": "广东省珠海市",
                                  "venue_name": "波次3安全机房",
                                  "server_serial": "YQSRV-WAVE3-7701",
                                  "device_auth_mode": "strict_hmac"
                                }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode w3OrgJson = objectMapper.readTree(orgRes.getResponse().getContentAsString());
        String w3OrgId = w3OrgJson.path("organization").path("org_id").asText();
        String w3Secret = w3OrgJson.path("device_secret").asText();

        // LICENSE_MANAGER cannot downgrade strict_hmac -> hybrid
        mockMvc.perform(put("/api/v1/orgs/" + w3OrgId)
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"device_auth_mode\":\"hybrid\"}"))
                .andExpect(status().isForbidden());

        // /api/v1/online/verify signed with canonical path "/api/v1/online/verify" and X-YQ-Body-SHA256
        Map<String, Object> verifyPayload = Map.of(
                "server_serial", "YQSRV-WAVE3-7701",
                "client_version", "3.0.0",
                "online_seats", 12
        );
        String verifyJson = objectMapper.writeValueAsString(verifyPayload);
        String canonicalVerifyBody = cryptoService.toCanonicalJson(objectMapper.valueToTree(verifyPayload));
        String bodySha = DbEncryptionEngine.sha256Hex(canonicalVerifyBody.getBytes(StandardCharsets.UTF_8));
        String tsV = String.valueOf(Instant.now().getEpochSecond());
        String nonceV = "nonce-verify-v2-" + UUID.randomUUID().toString().substring(0, 8);
        String sigV2 = encryptionEngine.signDeviceHmac(w3Secret,
                "POST\n/api/v1/online/verify\n" + tsV + "\n" + nonceV + "\nYQSRV-WAVE3-7701\n" + bodySha);
        mockMvc.perform(post("/api/v1/online/verify")
                        .header("X-YQ-Timestamp", tsV)
                        .header("X-YQ-Nonce", nonceV)
                        .header("X-YQ-Body-SHA256", bodySha)
                        .header("X-YQ-Signature", sigV2)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(verifyJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true));

        // Tampered body with stale X-YQ-Body-SHA256 must fail with 401 DEVICE_AUTH_FAILED
        String nonceTamper = "nonce-verify-tamper-" + UUID.randomUUID().toString().substring(0, 8);
        String sigTamper = encryptionEngine.signDeviceHmac(w3Secret,
                "POST\n/api/v1/online/verify\n" + tsV + "\n" + nonceTamper + "\nYQSRV-WAVE3-7701\n" + bodySha);
        mockMvc.perform(post("/api/v1/online/verify")
                        .header("X-YQ-Timestamp", tsV)
                        .header("X-YQ-Nonce", nonceTamper)
                        .header("X-YQ-Body-SHA256", bodySha)
                        .header("X-YQ-Signature", sigTamper)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-WAVE3-7701\",\"client_version\":\"3.0.0\",\"online_seats\":99}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("DEVICE_AUTH_FAILED"));

        // 5. Concurrent meter-consume locking + unsigned rejection + mismatched replay 409
        Organization w3Org = organizationRepository.findById(w3OrgId).orElseThrow();
        licenseVoucherService.issueVoucher(w3Org, 200, "Wave3并发测试点卡", "w3", "admin");

        // Unsigned meter-consume rejected even on hybrid orgs
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-WAVE3-7701\",\"batch_id\":\"W3-UNSIG-01\",\"points\":5}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("DEVICE_AUTH_FAILED"));

        // 5 concurrent meter-consume requests of 15 points each -> zero lost updates (balance = 200 - 75 = 125)
        int consumeThreads = 5;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(consumeThreads);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < consumeThreads; i++) {
                final int idx = i;
                futures.add(executor.submit(() -> {
                    String bId = "W3-CONC-" + idx + "-" + UUID.randomUUID().toString().substring(0, 6);
                    String bodyStr = objectMapper.writeValueAsString(Map.of(
                            "server_serial", "YQSRV-WAVE3-7701",
                            "batch_id", bId,
                            "points", 15
                    ));
                    String tsC = String.valueOf(Instant.now().getEpochSecond());
                    String nonceC = "nonce-conc-m-" + idx + "-" + UUID.randomUUID().toString().substring(0, 8);
                    String shaC = DbEncryptionEngine.sha256Hex(bodyStr.getBytes(StandardCharsets.UTF_8));
                    String sigC = encryptionEngine.signDeviceHmac(w3Secret,
                            "POST\n/api/v1/online/meter-consume\n" + tsC + "\n" + nonceC + "\nYQSRV-WAVE3-7701\n" + shaC);
                    ready.countDown();
                    start.await();
                    return mockMvc.perform(post("/api/v1/online/meter-consume")
                                    .header("X-YQ-Timestamp", tsC)
                                    .header("X-YQ-Nonce", nonceC)
                                    .header("X-YQ-Body-SHA256", shaC)
                                    .header("X-YQ-Signature", sigC)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(bodyStr))
                            .andReturn().getResponse().getStatus();
                }));
            }
            ready.await();
            start.countDown();
            for (Future<Integer> f : futures) {
                assertThat(f.get()).isEqualTo(200);
            }
        }
        assertThat(organizationRepository.findById(w3OrgId).orElseThrow().getPointBalance()).isEqualTo(125);

        // Idempotent replay includes deducted_points; mismatched points on same batch_id returns 409 CONFLICT
        String replayBatch = "W3-REPLAY-" + UUID.randomUUID().toString().substring(0, 6);
        String tsR = String.valueOf(Instant.now().getEpochSecond());
        String r1Body = "{\"server_serial\":\"YQSRV-WAVE3-7701\",\"batch_id\":\"" + replayBatch + "\",\"points\":10}";
        String r1Sha = DbEncryptionEngine.sha256Hex(r1Body.getBytes(StandardCharsets.UTF_8));
        String nR1 = "nonce-r1-" + UUID.randomUUID().toString().substring(0, 8);
        String sR1 = encryptionEngine.signDeviceHmac(w3Secret, "POST\n/api/v1/online/meter-consume\n" + tsR + "\n" + nR1 + "\nYQSRV-WAVE3-7701\n" + r1Sha);
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .header("X-YQ-Timestamp", tsR).header("X-YQ-Nonce", nR1).header("X-YQ-Body-SHA256", r1Sha).header("X-YQ-Signature", sR1)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(r1Body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deducted_points").value(10));

        String nR2 = "nonce-r2-" + UUID.randomUUID().toString().substring(0, 8);
        String sR2 = encryptionEngine.signDeviceHmac(w3Secret, "POST\n/api/v1/online/meter-consume\n" + tsR + "\n" + nR2 + "\nYQSRV-WAVE3-7701\n" + r1Sha);
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .header("X-YQ-Timestamp", tsR).header("X-YQ-Nonce", nR2).header("X-YQ-Body-SHA256", r1Sha).header("X-YQ-Signature", sR2)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(r1Body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.idempotent_replay").value(true))
                .andExpect(jsonPath("$.deducted_points").value(10));

        String r3Body = "{\"server_serial\":\"YQSRV-WAVE3-7701\",\"batch_id\":\"" + replayBatch + "\",\"points\":25}";
        String r3Sha = DbEncryptionEngine.sha256Hex(r3Body.getBytes(StandardCharsets.UTF_8));
        String nR3 = "nonce-r3-" + UUID.randomUUID().toString().substring(0, 8);
        String sR3 = encryptionEngine.signDeviceHmac(w3Secret, "POST\n/api/v1/online/meter-consume\n" + tsR + "\n" + nR3 + "\nYQSRV-WAVE3-7701\n" + r3Sha);
        mockMvc.perform(post("/api/v1/online/meter-consume")
                        .header("X-YQ-Timestamp", tsR).header("X-YQ-Nonce", nR3).header("X-YQ-Body-SHA256", r3Sha).header("X-YQ-Signature", sR3)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(r3Body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        // 6. Excel formula neutralization in streamed .xlsx export (school_name starting with =CMD is prefixed with ')
        MvcResult xlsxFormulaRes = mockMvc.perform(get("/api/v1/analytics/export-xlsx?keyword=WAVE3")
                        .header("Authorization", "Bearer " + superToken)
                        .header("X-Real-IP", "10.99.0.123"))
                .andExpect(status().isOk())
                .andReturn();
        Path tmpXlsx = Files.createTempFile("yq-wave3-export-", ".xlsx");
        try {
            Files.write(tmpXlsx, xlsxFormulaRes.getResponse().getContentAsByteArray());
            StringBuilder xmlDump = new StringBuilder();
            try (ZipFile zip = new ZipFile(tmpXlsx.toFile())) {
                Enumeration<? extends ZipEntry> entries = zip.entries();
                while (entries.hasMoreElements()) {
                    ZipEntry entry = entries.nextElement();
                    if (entry.getName().endsWith(".xml")) {
                        try (var is = zip.getInputStream(entry)) {
                            xmlDump.append(new String(is.readAllBytes(), StandardCharsets.UTF_8));
                        }
                    }
                }
            }
            assertThat(xmlDump.toString()).contains("'=CMD|");
            assertThat(xmlDump.toString()).doesNotContain(">=" + "CMD|");
        } finally {
            Files.deleteIfExists(tmpXlsx);
        }
    }

    @Test
    void wave4SecurityConcurrencyHybridAndResilienceHardeningWork() throws Exception {
        String superToken = login("admin", "admin123").path("token").asText();

        // 1. P0-2: Percent-encoded URI MUST NOT bypass RateLimitFilter (still classified as Tier.AUTH)
        mockMvc.perform(post(java.net.URI.create("/%61pi/v1/auth/login"))
                        .header("X-Real-IP", "10.99.4.11")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Rate-Limit-Policy", "auth;limit=50;w=60"));

        mockMvc.perform(post(java.net.URI.create("/api/v1/auth/%6cogin"))
                        .header("X-Real-IP", "10.99.4.12")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Rate-Limit-Policy", "auth;limit=50;w=60"));

        // 2. P1-9: /api/v1/health returns lightweight status without redis_version amplification
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.redis_connected").isBoolean())
                .andExpect(jsonPath("$.redis_version").doesNotExist());

        // 3. P2-11: /api/v1/vault/status exposes openapi_public boolean
        mockMvc.perform(get("/api/v1/vault/status").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.openapi_public").value(false));

        // 4. P1-1 & P0-3: Hybrid org unsigned ACK succeeds (prevents infinite re-delivery loop),
        //    strict_hmac org unsigned ACK fails with 401, signed cloud_policy verifies when locked & unlocked,
        //    and SYNC_TEACHERS is NOT delivered with empty payload on unsigned heartbeat.
        MvcResult hybridOrgRes = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "波次4兼容模式测试校",
                                  "region": "广东省珠海市",
                                  "venue_name": "云控教室",
                                  "server_serial": "YQSRV-W4-HYB-01",
                                  "device_auth_mode": "hybrid"
                                }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode hybJson = objectMapper.readTree(hybridOrgRes.getResponse().getContentAsString());
        String hybOrgId = hybJson.path("organization").path("org_id").asText();
        String hybSecret = hybJson.path("device_secret").asText();

        // Dispatch SET_LOCKDOWN + SYNC_TEACHERS (via teacher creation)
        MvcResult lockCmdRes = mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"org_id\":\"" + hybOrgId + "\",\"command_type\":\"SET_LOCKDOWN\",\"payload\":{\"reason\":\"波次4合规锁机测试\"}}"))
                .andExpect(status().isOk())
                .andReturn();
        String lockCmdId = objectMapper.readTree(lockCmdRes.getResponse().getContentAsString())
                .path("commands").get(0).path("command_id").asText();

        mockMvc.perform(post("/api/v1/teachers")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "username": "w4_sync_t",
                                  "display_name": "波次4教师",
                                  "password": "TeacherPass#2026"
                                }
                                """.formatted(hybOrgId)))
                .andExpect(status().isOk());

        // Release lockdown so signed_teacher_roster gate is strictly HMAC-dependent, and verify SET_LOCKDOWN ACK first
        MvcResult hbLocked = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-W4-HYB-01\",\"client_version\":\"3.0.0\",\"online_seats\":5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cloud_policy.server_serial").value("YQSRV-W4-HYB-01"))
                .andExpect(jsonPath("$.cloud_policy.locked").value(true))
                .andExpect(jsonPath("$.cloud_policy.lock_reason").value("波次4合规锁机测试"))
                .andExpect(jsonPath("$.cloud_policy_sig").isNotEmpty())
                .andReturn();
        JsonNode hbLockedJson = objectMapper.readTree(hbLocked.getResponse().getContentAsString());
        assertThat(cryptoService.verifyCanonical(hbLockedJson.path("cloud_policy"), hbLockedJson.path("cloud_policy_sig").asText())).isTrue();
        // SYNC_TEACHERS must NOT appear in unsigned pending_commands
        for (JsonNode c : hbLockedJson.path("pending_commands")) {
            assertThat(c.path("command_type").asText()).isNotEqualTo("SYNC_TEACHERS");
        }

        // Unsigned ACK on hybrid org MUST succeed (200, device_auth_verified=false)
        mockMvc.perform(post("/api/v1/online/commands/" + lockCmdId + "/ack")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-W4-HYB-01\",\"status\":\"acked\",\"message\":\"已锁机\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.status").value("acked"))
                .andExpect(jsonPath("$.device_auth_verified").value(false));

        // Release lockdown and confirm unsigned heartbeat still holds back SYNC_TEACHERS as 'pending'
        MvcResult relRes = mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"org_id\":\"" + hybOrgId + "\",\"command_type\":\"RELEASE_LOCKDOWN\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String relCmdId = objectMapper.readTree(relRes.getResponse().getContentAsString())
                .path("commands").get(0).path("command_id").asText();

        MvcResult hbUnlockedUnsigned = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-W4-HYB-01\",\"client_version\":\"3.0.0\",\"online_seats\":5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.roster_requires_hmac").value(true))
                .andExpect(jsonPath("$.signed_teacher_roster").doesNotExist())
                .andReturn();
        JsonNode hbUnlockedJson = objectMapper.readTree(hbUnlockedUnsigned.getResponse().getContentAsString());
        for (JsonNode c : hbUnlockedJson.path("pending_commands")) {
            assertThat(c.path("command_type").asText()).isNotEqualTo("SYNC_TEACHERS");
        }
        String syncCmdStatus = jdbcTemplate.queryForObject(
                "SELECT status FROM hq_control_commands WHERE org_id = ? AND command_type = 'SYNC_TEACHERS' LIMIT 1",
                String.class, hybOrgId
        );
        assertThat(syncCmdStatus).isEqualTo("pending");

        // Now send HMAC-signed heartbeat -> SYNC_TEACHERS is delivered WITH signed_teacher_roster
        String tsHyb = String.valueOf(Instant.now().getEpochSecond());
        String nonceHyb = "nonce-w4-hyb-" + UUID.randomUUID().toString().substring(0, 8);
        String sigHyb = encryptionEngine.signDeviceHmac(hybSecret,
                "POST\n/api/v1/online/heartbeat\n" + tsHyb + "\n" + nonceHyb + "\nYQSRV-W4-HYB-01");
        MvcResult hbSigned = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .header("X-YQ-Timestamp", tsHyb)
                        .header("X-YQ-Nonce", nonceHyb)
                        .header("X-YQ-Signature", sigHyb)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-W4-HYB-01\",\"client_version\":\"3.0.0\",\"online_seats\":5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true))
                .andExpect(jsonPath("$.signed_teacher_roster.signature").isNotEmpty())
                .andReturn();
        JsonNode hbSignedJson = objectMapper.readTree(hbSigned.getResponse().getContentAsString());
        boolean sawSyncCmdWithRoster = false;
        for (JsonNode c : hbSignedJson.path("pending_commands")) {
            if ("SYNC_TEACHERS".equals(c.path("command_type").asText())
                    && !c.path("payload").path("signed_teacher_roster").path("signature").asText().isEmpty()) {
                sawSyncCmdWithRoster = true;
            }
        }
        assertThat(sawSyncCmdWithRoster).isTrue();
        // Cleanly ack release command
        mockMvc.perform(post("/api/v1/online/commands/" + relCmdId + "/ack")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-W4-HYB-01\",\"status\":\"acked\"}"))
                .andExpect(status().isOk());

        // 5. Strict_hmac org unsigned ACK MUST still fail with 401 AND raw HTTP body SHA-256 works (P2-2)
        MvcResult strictOrgRes = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "波次4强签名测试校",
                                  "region": "广东省珠海市",
                                  "venue_name": "强签名机房",
                                  "server_serial": "YQSRV-W4-STR-02",
                                  "device_auth_mode": "strict_hmac"
                                }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode strJson = objectMapper.readTree(strictOrgRes.getResponse().getContentAsString());
        String strOrgId = strJson.path("organization").path("org_id").asText();
        String strSecret = strJson.path("device_secret").asText();

        MvcResult strCmdRes = mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"org_id\":\"" + strOrgId + "\",\"command_type\":\"FORCE_HEARTBEAT\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String strCmdId = objectMapper.readTree(strCmdRes.getResponse().getContentAsString())
                .path("commands").get(0).path("command_id").asText();

        mockMvc.perform(post("/api/v1/online/commands/" + strCmdId + "/ack")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-W4-STR-02\",\"status\":\"acked\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("DEVICE_AUTH_FAILED"));

        // Raw HTTP body bytes (non-canonical whitespace + reversed key order) SHA-256 passes X-YQ-Body-SHA256!
        String rawAckBody = "{  \"status\" : \"acked\" ,  \"server_serial\" : \"YQSRV-W4-STR-02\" , \"message\" : \"raw-sha-ok\" }";
        String rawBodySha = DbEncryptionEngine.sha256Hex(rawAckBody.getBytes(StandardCharsets.UTF_8));
        String tsRaw = String.valueOf(Instant.now().getEpochSecond());
        String nonceRaw = "nonce-raw-sha-" + UUID.randomUUID().toString().substring(0, 8);
        String ackPathStr = "/api/v1/online/commands/" + strCmdId + "/ack";
        String sigRaw = encryptionEngine.signDeviceHmac(strSecret,
                "POST\n" + ackPathStr + "\n" + tsRaw + "\n" + nonceRaw + "\nYQSRV-W4-STR-02\n" + rawBodySha);
        mockMvc.perform(post(ackPathStr)
                        .header("X-YQ-Timestamp", tsRaw)
                        .header("X-YQ-Nonce", nonceRaw)
                        .header("X-YQ-Body-SHA256", rawBodySha)
                        .header("X-YQ-Signature", sigRaw)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(rawAckBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.device_auth_verified").value(true));

        // 6. P1-10 & P2-3: Same-password change rejected (400), monotonic token_version survives clock skew,
        //    and 5 concurrent failed logins lock account cleanly without lost updates.
        String w4User = "w4_auth_" + UUID.randomUUID().toString().substring(0, 6);
        MvcResult createW4Res = mockMvc.perform(post("/api/v1/admin-users")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + w4User + "\",\"display_name\":\"波次4认证测试\",\"role\":\"ops_operator\",\"password\":\"Wave4Init#2026\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String w4Uid = objectMapper.readTree(createW4Res.getResponse().getContentAsString()).path("uid").asText();
        String w4Token = login(w4User, "Wave4Init#2026").path("token").asText();

        // Reject identical new_password == old_password
        mockMvc.perform(post("/api/v1/auth/change-password")
                        .header("Authorization", "Bearer " + w4Token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"old_password\":\"Wave4Init#2026\",\"new_password\":\"Wave4Init#2026\"}"))
                .andExpect(status().isBadRequest());

        // logout-all increments monotonic token_version; even if tokens_invalid_before is cleared, old token stays revoked!
        mockMvc.perform(post("/api/v1/auth/logout-all").header("Authorization", "Bearer " + w4Token))
                .andExpect(status().isOk());
        Long tvAfterLogoutAll = jdbcTemplate.queryForObject(
                "SELECT token_version FROM hq_admin_users WHERE uid = ?", Long.class, w4Uid);
        assertThat(tvAfterLogoutAll).isEqualTo(1L);
        jdbcTemplate.update("UPDATE hq_admin_users SET tokens_invalid_before = NULL WHERE uid = ?", w4Uid);
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + w4Token))
                .andExpect(status().isUnauthorized());

        // 5 concurrent wrong-password attempts atomically reach failed_attempts=5 and trigger 423 ACCOUNT_LOCKED
        int badAttempts = 5;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(badAttempts);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < badAttempts; i++) {
                final int idx = i;
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return mockMvc.perform(post("/api/v1/auth/login")
                                    .header("X-Real-IP", "10.99.4." + (50 + idx))
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("{\"username\":\"" + w4User + "\",\"password\":\"WrongPassword#999\"}"))
                            .andReturn().getResponse().getStatus();
                }));
            }
            ready.await();
            start.countDown();
            for (Future<Integer> f : futures) {
                assertThat(f.get()).isIn(401, 423);
            }
        }
        Integer failedCount = jdbcTemplate.queryForObject(
                "SELECT failed_attempts FROM hq_admin_users WHERE uid = ?", Integer.class, w4Uid);
        assertThat(failedCount).isGreaterThanOrEqualTo(5);
        mockMvc.perform(post("/api/v1/auth/login")
                        .header("X-Real-IP", "10.99.4.99")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + w4User + "\",\"password\":\"Wave4Init#2026\"}"))
                .andExpect(status().isLocked())
                .andExpect(jsonPath("$.code").value("ACCOUNT_LOCKED"));

        // 7. P2-8: Rejected license application returns non-PII review_note while stripping reviewed_by
        String rejSerial = "YQSRV-W4-REJ-01";
        MvcResult rejApply = mockMvc.perform(post("/api/v1/online/license-apply")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"" + rejSerial + "\",\"school_name\":\"待驳回测试校\",\"contact_name\":\"隐私联系人\",\"contact_phone\":\"13800001111\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.application.contact_name").doesNotExist())
                .andReturn();
        String rejAppId = objectMapper.readTree(rejApply.getResponse().getContentAsString()).path("application_id").asText();
        mockMvc.perform(post("/api/v1/license-applications/" + rejAppId + "/reject")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"review_note\":\"请核对设备序列号与采购合同编号\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/online/license-apply/status").param("server_serial", rejSerial))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("rejected"))
                .andExpect(jsonPath("$.review_note").value("请核对设备序列号与采购合同编号"))
                .andExpect(jsonPath("$.application.review_note").value("请核对设备序列号与采购合同编号"))
                .andExpect(jsonPath("$.application.reviewed_by").doesNotExist())
                .andExpect(jsonPath("$.application.contact_name").doesNotExist());

        // 8. P3-1: MissingServletRequestParameterException returns 400 BAD_REQUEST (not 500)
        mockMvc.perform(get("/api/v1/online/license-apply/status"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        // 9. P3-3: AuditChainService.nowIso() always formats fixed 3-digit UTC milliseconds
        assertThat(auditChainService.nowIso()).matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z");
    }

    @Test
    void wave5SecurityAuthLockoutVersionlessTokenAndOpenApiHardeningWork() throws Exception {
        String superToken = login("admin", "admin123").path("token").asText();

        // 1. P2-4: OpenAPI summary on /api/v1/online/license-apply accurately reflects read-only pending detection
        MvcResult openApiRes = mockMvc.perform(get("/v3/api-docs")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode openApi = objectMapper.readTree(openApiRes.getResponse().getContentAsString());
        String applySummary = openApi.path("paths").path("/api/v1/online/license-apply").path("post").path("summary").asText();
        assertThat(applySummary).contains("若已有待审核申请则返回当前进度，不覆盖待审记录");

        // 2. P1-1: recordLoginSuccess DB query rejects stale passwordHash / mfaEnabled / tokenVersion
        String w5User = "w5_guard_" + UUID.randomUUID().toString().substring(0, 6);
        MvcResult createRes = mockMvc.perform(post("/api/v1/admin-users")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + w5User + "\",\"display_name\":\"Wave5安全测试\",\"role\":\"ops_operator\",\"password\":\"Wave5Init#2026\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String w5Uid = objectMapper.readTree(createRes.getResponse().getContentAsString()).path("uid").asText();
        try {
            var w5Entity = adminUserRepository.findById(w5Uid).orElseThrow();
            String nowIso = auditChainService.nowIso();

            assertThat(adminUserRepository.recordLoginSuccess(w5Uid, "wrong_hash", false, 0L, nowIso)).isZero();
            assertThat(adminUserRepository.recordLoginSuccess(w5Uid, w5Entity.getPasswordHash(), true, 0L, nowIso)).isZero();
            assertThat(adminUserRepository.recordLoginSuccess(w5Uid, w5Entity.getPasswordHash(), false, 99L, nowIso)).isZero();
            assertThat(adminUserRepository.recordLoginSuccess(w5Uid, w5Entity.getPasswordHash(), false, 0L, nowIso)).isEqualTo(1);

            // 3. P2-2: Pre-V9 legacy versionless access & refresh tokens (no 'tv' claim) rejected once token_version > 0
            //    even if wall-clock tokens_invalid_before is behind token iat due to clock skew
            String initialAccess = login(w5User, "Wave5Init#2026").path("token").asText();
            mockMvc.perform(post("/api/v1/auth/logout-all").header("Authorization", "Bearer " + initialAccess))
                    .andExpect(status().isOk());
            jdbcTemplate.update("UPDATE hq_admin_users SET tokens_invalid_before = ? WHERE uid = ?",
                    Instant.now().minusSeconds(3600).toString(), w5Uid);

            String legacyAccess = forgeLegacyVersionlessToken(w5Uid, w5User, "Wave5安全测试", "ops_operator", "access");
            String legacyRefresh = forgeLegacyVersionlessToken(w5Uid, w5User, "Wave5安全测试", "ops_operator", "refresh");
            redisMiddlewareService.registerSessionPair(legacyAccess, legacyRefresh, w5Uid, w5User, "Wave5安全测试", "ops_operator");

            mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + legacyAccess))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(post("/api/v1/auth/refresh")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"refresh_token\":\"" + legacyRefresh + "\"}"))
                    .andExpect(status().isUnauthorized());

            // 4. P3: Expired locked_until resets failed_attempts to 1 (instead of immediately re-locking on a single typo)
            String expiredLock = Instant.now().minusSeconds(15).truncatedTo(java.time.temporal.ChronoUnit.MILLIS).toString();
            jdbcTemplate.update("UPDATE hq_admin_users SET failed_attempts = 5, locked_until = ? WHERE uid = ?", expiredLock, w5Uid);
            mockMvc.perform(post("/api/v1/auth/login")
                            .header("X-Real-IP", "10.99.5.10")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"" + w5User + "\",\"password\":\"SingleTypo#999\"}"))
                    .andExpect(status().isUnauthorized());
            Map<String, Object> afterExpiredTypo = jdbcTemplate.queryForMap(
                    "SELECT failed_attempts, locked_until FROM hq_admin_users WHERE uid = ?", w5Uid);
            assertThat(((Number) afterExpiredTypo.get("failed_attempts")).intValue()).isEqualTo(1);
            assertThat(afterExpiredTypo.get("locked_until")).isNull();

            // 5. P3: updateAdminUser(reset_password) clears failed_attempts & locked_until so locked user can log in immediately
            for (int i = 0; i < 4; i++) {
                mockMvc.perform(post("/api/v1/auth/login")
                                .header("X-Real-IP", "10.99.5." + (20 + i))
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"username\":\"" + w5User + "\",\"password\":\"WrongLock#" + i + "\"}"))
                        .andExpect(status().isUnauthorized());
            }
            mockMvc.perform(post("/api/v1/auth/login")
                            .header("X-Real-IP", "10.99.5.30")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"" + w5User + "\",\"password\":\"Wave5Init#2026\"}"))
                    .andExpect(status().isLocked())
                    .andExpect(jsonPath("$.code").value("ACCOUNT_LOCKED"));

            mockMvc.perform(patch("/api/v1/admin-users/" + w5Uid)
                            .header("Authorization", "Bearer " + superToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"reset_password\":\"Wave5Reset#2026\"}"))
                    .andExpect(status().isOk());

            Map<String, Object> afterReset = jdbcTemplate.queryForMap(
                    "SELECT failed_attempts, locked_until FROM hq_admin_users WHERE uid = ?", w5Uid);
            assertThat(((Number) afterReset.get("failed_attempts")).intValue()).isZero();
            assertThat(afterReset.get("locked_until")).isNull();
            assertThat(login(w5User, "Wave5Reset#2026").path("ok").asBoolean()).isTrue();
        } finally {
            adminUserRepository.deleteById(w5Uid);
        }

        // 6. P3: OnlineDeviceBodyCachingFilter rejects oversized payload (> 1 MiB) with 413 PAYLOAD_TOO_LARGE
        byte[] oversizedBody = new byte[OnlineDeviceBodyCachingFilter.MAX_BODY_BYTES + 1];
        mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(oversizedBody))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("PAYLOAD_TOO_LARGE"));
    }

    private String forgeLegacyVersionlessToken(String uid, String username, String displayName, String role, String type) throws Exception {
        Instant now = Instant.now().plusSeconds(60);
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("uid", uid);
        claims.put("username", username);
        claims.put("display_name", displayName);
        claims.put("role", role);
        // Intentionally omit 'tv' to emulate a pre-V9 legacy versionless token
        claims.put("type", type);
        claims.put("jti", UUID.randomUUID().toString().replace("-", "").substring(0, 16));
        claims.put("iat", now.getEpochSecond());
        claims.put("iat_iso", now.toString());
        claims.put("exp", now.plusSeconds(3600).getEpochSecond());
        String payloadB64 = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(objectMapper.writeValueAsBytes(claims));
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(encryptionEngine.getTokenHmacKeyBytes(), "HmacSHA256"));
        String sigB64 = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(mac.doFinal(payloadB64.getBytes(StandardCharsets.UTF_8)));
        return payloadB64 + "." + sigB64;
    }
}
