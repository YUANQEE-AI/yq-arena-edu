package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.config.DataSeeder;
import cn.yuanqee.arena.hq.config.DataSourceTopologyHolder;
import cn.yuanqee.arena.hq.config.ReadWriteRoutingDataSourceConfig;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.exception.GlobalExceptionHandler;
import cn.yuanqee.arena.hq.repository.AuditLogRepository;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.security.ClientIpResolver;
import cn.yuanqee.arena.hq.security.RateLimitFilter;
import cn.yuanqee.arena.hq.security.RateLimitService;
import cn.yuanqee.arena.hq.security.TotpService;
import cn.yuanqee.arena.hq.security.TraceIdFilter;
import cn.yuanqee.arena.hq.service.AdminAuthService;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.LocalL1CacheService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.service.SystemMonitoringService;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariDataSource;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Pure unit tests for P0 security hardening:
 *  - Multi-version key rotation + blind-index ring compatibility (prevents login lockout during rotation)
 *  - Production DataSeeder fail-fast guard against weak default passwords
 *  - Trusted-proxy-aware ClientIpResolver against X-Real-IP / X-Forwarded-For spoofing
 *  - CSV formula-injection neutralization & RFC 5987 Content-Disposition encoding
 */
class P0SecurityUnitTests {

    @Test
    void keyRotationPreservesBlindIndexLookupAndReEncryptsVersionEnvelope() {
        DbEncryptionEngine v1 = new DbEncryptionEngine("old-master-key-2025", "", "v1", "");
        String v1Cipher = v1.encryptString("admin_secret_school");
        String v1Blind = v1.blindIndex("admin_user", "admin");
        assertThat(v1Cipher).startsWith("ENC:v1:");

        // Switch to v2 active key with v1 as previous key
        DbEncryptionEngine v2 = new DbEncryptionEngine("new-master-key-2026", "old-master-key-2025", "v2", "");
        assertThat(v2.decryptString(v1Cipher)).isEqualTo("admin_secret_school");

        // Blind index candidates MUST include both new v2 hash AND old v1 hash before re-encryption completes
        List<String> candidates = v2.blindIndexCandidates("admin_user", "admin");
        assertThat(candidates).contains(v1Blind);
        assertThat(candidates).contains(v2.blindIndex("admin_user", "admin"));
        assertThat(candidates).hasSize(2);

        // Re-encryption produces fresh ENC:v2: envelope decryptable without v1 key
        String v2Cipher = v2.reEncryptString(v1Cipher);
        assertThat(v2Cipher).startsWith("ENC:v2:");
        DbEncryptionEngine v2Only = new DbEncryptionEngine("new-master-key-2026", "", "v2", "");
        assertThat(v2Only.decryptString(v2Cipher)).isEqualTo("admin_secret_school");

        // Dedicated blind-index pepper stays invariant across master-key rotation
        DbEncryptionEngine pepperV1 = new DbEncryptionEngine("old-master-key-2025", "", "v1", "stable-pepper-key-2026");
        DbEncryptionEngine pepperV2 = new DbEncryptionEngine("new-master-key-2026", "old-master-key-2025", "v2", "stable-pepper-key-2026");
        assertThat(pepperV2.blindIndex("admin_user", "admin")).isEqualTo(pepperV1.blindIndex("admin_user", "admin"));
    }

    @Test
    void productionDataSeederRefusesWeakOrMissingBootstrapPassword() {
        HqAdminUserRepository adminRepo = mock(HqAdminUserRepository.class);
        when(adminRepo.count()).thenReturn(0L);
        LockProvider lockProvider = mock(LockProvider.class);
        SimpleLock lock = mock(SimpleLock.class);
        when(lockProvider.lock(any())).thenReturn(Optional.of(lock));

        DataSeeder missingPwdSeeder = new DataSeeder(
                adminRepo,
                mock(OrganizationRepository.class),
                mock(SchoolTeacherRepository.class),
                mock(CoursePackRepository.class),
                mock(CryptoService.class),
                new DbEncryptionEngine("test-seeder-key-2026", "", "v1", ""),
                mock(HqPlatformService.class),
                lockProvider,
                false,
                "admin",
                "",
                true
        );
        assertThatThrownBy(missingPwdSeeder::run)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("YQ_HQ_BOOTSTRAP_ADMIN_PASSWORD");

        DataSeeder weakPwdSeeder = new DataSeeder(
                adminRepo,
                mock(OrganizationRepository.class),
                mock(SchoolTeacherRepository.class),
                mock(CoursePackRepository.class),
                mock(CryptoService.class),
                new DbEncryptionEngine("test-seeder-key-2026", "", "v1", ""),
                mock(HqPlatformService.class),
                lockProvider,
                false,
                "admin",
                "admin123",
                true
        );
        assertThatThrownBy(weakPwdSeeder::run)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("12 characters");
    }

    @Test
    void clientIpResolverIgnoresSpoofedHeadersFromUntrustedPeersAndHonorsTrustedProxy() {
        ClientIpResolver resolver = new ClientIpResolver("127.0.0.1,::1,172.16.0.0/12,10.0.0.0/8");

        MockHttpServletRequest untrusted = new MockHttpServletRequest();
        untrusted.setRemoteAddr("203.0.113.55");
        untrusted.addHeader("X-Real-IP", "1.2.3.4");
        untrusted.addHeader("X-Forwarded-For", "5.6.7.8, 9.10.11.12");
        assertThat(resolver.resolve(untrusted)).isEqualTo("203.0.113.55");

        MockHttpServletRequest behindNginx = new MockHttpServletRequest();
        behindNginx.setRemoteAddr("127.0.0.1");
        behindNginx.addHeader("X-Real-IP", "198.51.100.77");
        assertThat(resolver.resolve(behindNginx)).isEqualTo("198.51.100.77");

        // Spoofed left XFF hop + spoofed X-Real-IP behind trusted proxy: right-to-left picks real client
        MockHttpServletRequest forgedLeftXff = new MockHttpServletRequest();
        forgedLeftXff.setRemoteAddr("127.0.0.1");
        forgedLeftXff.addHeader("X-Real-IP", "9.9.9.9");
        forgedLeftXff.addHeader("X-Forwarded-For", "1.1.1.1, 198.51.100.91");
        assertThat(resolver.resolve(forgedLeftXff)).isEqualTo("198.51.100.91");

        // Multi-hop XFF behind Docker CIDR ingress: walks right-to-left skipping trusted proxy hops
        MockHttpServletRequest behindDocker = new MockHttpServletRequest();
        behindDocker.setRemoteAddr("172.18.0.2");
        behindDocker.addHeader("X-Forwarded-For", "1.1.1.1, 198.51.100.88, 172.18.0.5");
        assertThat(resolver.resolve(behindDocker)).isEqualTo("198.51.100.88");
    }

    @Test
    void csvAndExcelFormulaInjectionAndDispositionHeadersAreNeutralized() {
        assertThat(StringSupport.csvCell("=CMD|' /C calc'!A0")).isEqualTo("\"'=CMD|' /C calc'!A0\"");
        assertThat(StringSupport.csvCell("+1+1")).isEqualTo("\"'+1+1\"");
        assertThat(StringSupport.csvCell("-2+3")).isEqualTo("\"'-2+3\"");
        assertThat(StringSupport.csvCell("@SUM(A1:A2)")).isEqualTo("\"'@SUM(A1:A2)\"");
        assertThat(StringSupport.csvCell("\n=1+1")).isEqualTo("\"'\n=1+1\"");
        assertThat(StringSupport.csvCell("  =HYPERLINK(\"http://evil\")")).isEqualTo("\"'  =HYPERLINK(\"\"http://evil\"\")\"");
        assertThat(StringSupport.csvCell(-50)).isEqualTo("\"-50\""); // numeric values stay numeric
        assertThat(StringSupport.csvCell("正常学校\"A\"")).isEqualTo("\"正常学校\"\"A\"\"\"");

        assertThat(StringSupport.excelSafeText("=CMD|' /C calc'!A0")).isEqualTo("'=CMD|' /C calc'!A0");
        assertThat(StringSupport.excelSafeText("  +SUM(A1:A5)")).isEqualTo("'  +SUM(A1:A5)");
        assertThat(StringSupport.excelSafeText("\t@EXEC")).isEqualTo("'\t@EXEC");
        assertThat(StringSupport.excelSafeText("\r\n=1+1")).isEqualTo("'\r\n=1+1");
        assertThat(StringSupport.excelSafeText(-42)).isEqualTo("-42");
        assertThat(StringSupport.excelSafeText("香洲区实验小学")).isEqualTo("香洲区实验小学");

        String disp = StringSupport.attachmentDisposition("授权\r\n../test.json");
        assertThat(disp).doesNotContain("\r").doesNotContain("\n").contains("attachment");
    }

    @Test
    void globalExceptionHandlerMapsDataIntegrityViolationTo409Conflict() {
        GlobalExceptionHandler handler = new GlobalExceptionHandler();
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/orgs");
        ResponseEntity<Map<String, Object>> resp = handler.handleDataIntegrityViolation(
                new DataIntegrityViolationException("unique_violation"), req
        );
        assertThat(resp.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(resp.getBody()).isNotNull();
        assertThat(resp.getBody().get("code")).isEqualTo("CONFLICT");
        assertThat(resp.getBody().get("ok")).isEqualTo(false);
    }

    @Test
    void rateLimitFilterClassifiesPercentEncodedAndNormalizedAuthUris() {
        RateLimitFilter filter = new RateLimitFilter(
                mock(RateLimitService.class),
                new ClientIpResolver("127.0.0.1"),
                new ObjectMapper()
        );

        MockHttpServletRequest plain = new MockHttpServletRequest("POST", "/api/v1/auth/login");
        plain.setServletPath("/api/v1/auth/login");
        assertThat(filter.classifyTier(plain)).isEqualTo(RateLimitService.Tier.AUTH);

        MockHttpServletRequest encodedApi = new MockHttpServletRequest("POST", "/%61pi/v1/auth/login");
        assertThat(filter.classifyTier(encodedApi)).isEqualTo(RateLimitService.Tier.AUTH);

        MockHttpServletRequest encodedLogin = new MockHttpServletRequest("POST", "/master/api/v1/auth/%6cogin");
        encodedLogin.setContextPath("/master");
        assertThat(filter.classifyTier(encodedLogin)).isEqualTo(RateLimitService.Tier.AUTH);

        MockHttpServletRequest dupSlashes = new MockHttpServletRequest("POST", "//api//v1/auth/login/");
        assertThat(filter.classifyTier(dupSlashes)).isEqualTo(RateLimitService.Tier.AUTH);
    }

    @Test
    void clientIpResolverParsesNumericIpv4Ipv6WithoutDnsAndHandlesMappedCidrs() {
        ClientIpResolver resolver = new ClientIpResolver("127.0.0.1,::1,2001:db8::1,::ffff:10.0.0.0/104,172.16.0.0/12,not-a-cidr/99");

        // Canonical IPv6 exact matching (expanded & uppercase)
        assertThat(resolver.isTrustedProxy("0:0:0:0:0:0:0:1")).isTrue();
        assertThat(resolver.isTrustedProxy("2001:0DB8:0000:0000:0000:0000:0000:0001")).isTrue();

        // IPv4-mapped IPv6 CIDR matches both mapped IPv6 and plain IPv4; IPv4 CIDR matches mapped IPv6
        assertThat(resolver.isTrustedProxy("::ffff:10.20.30.40")).isTrue();
        assertThat(resolver.isTrustedProxy("10.20.30.40")).isTrue();
        assertThat(resolver.isTrustedProxy("::ffff:172.18.0.5")).isTrue();

        // Hostnames (even pure hex-looking like dead.beef.de) and ip:port are rejected without DNS lookup
        assertThat(resolver.isTrustedProxy("dead.beef.de")).isFalse();
        assertThat(resolver.isTrustedProxy("127.0.0.1:8080")).isFalse();

        MockHttpServletRequest spoofedHostXff = new MockHttpServletRequest();
        spoofedHostXff.setRemoteAddr("127.0.0.1");
        spoofedHostXff.addHeader("X-Forwarded-For", "198.51.100.7, dead.beef.de, 127.0.0.1:8080");
        assertThat(resolver.resolve(spoofedHostXff)).isEqualTo("198.51.100.7");
    }

    @Test
    @SuppressWarnings("unchecked")
    void redisHealthPingCaches5sFailClosedThrows503AndTotpStepIsStrictlyMonotonic() {
        DbEncryptionEngine engine = new DbEncryptionEngine("redis-unit-test-key-2026", "", "v1", "");
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(redisTemplate.execute(any(RedisCallback.class))).thenReturn("PONG");

        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(redisTemplate);

        RedisMiddlewareService svc = new RedisMiddlewareService(
                provider, engine, new ObjectMapper(), mock(LocalL1CacheService.class),
                CircuitBreakerRegistry.ofDefaults(), true, true
        );

        // 5 consecutive health pings only touch Redis ONCE within 5-second cache TTL
        for (int i = 0; i < 5; i++) {
            assertThat(svc.checkHealthPing()).isTrue();
        }
        verify(redisTemplate, times(1)).execute(any(RedisCallback.class));

        // Fail-closed Redis outage throws BusinessException(SERVICE_UNAVAILABLE -> 503), not IllegalStateException
        doThrow(new RuntimeException("redis down")).when(valueOps).set(any(), any(), any(Duration.class));
        when(valueOps.getAndDelete(any())).thenThrow(new RuntimeException("redis down"));
        when(redisTemplate.delete(any(String.class))).thenThrow(new RuntimeException("redis down"));

        assertThatThrownBy(() -> svc.registerSessionPair("acc", "ref", "u1", "admin", "Admin", "super_admin"))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.SERVICE_UNAVAILABLE);
        assertThatThrownBy(() -> svc.storePendingMfaSecret("u1", "JBSWY3DPEHPK3PXP"))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.SERVICE_UNAVAILABLE);
        assertThatThrownBy(() -> svc.consumeRefreshToken("ref"))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.SERVICE_UNAVAILABLE);
        assertThatThrownBy(() -> svc.revokeSession("acc", "ref", "u1"))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.SERVICE_UNAVAILABLE);

        // Fail-open mode falls back cleanly to local refresh session store when Redis errors
        RedisMiddlewareService failOpenSvc = new RedisMiddlewareService(
                provider, engine, new ObjectMapper(), mock(LocalL1CacheService.class),
                CircuitBreakerRegistry.ofDefaults(), true, false
        );
        failOpenSvc.registerSessionPair("acc-open", "ref-open", "u1", "admin", "Admin", "super_admin");
        assertThat(failOpenSvc.consumeRefreshToken("ref-open")).isPresent();

        // RFC 6238 §5.2 monotonic TOTP time-step enforcement (local test mode)
        ObjectProvider<StringRedisTemplate> emptyProvider = mock(ObjectProvider.class);
        when(emptyProvider.getIfAvailable()).thenReturn(null);
        RedisMiddlewareService localSvc = new RedisMiddlewareService(
                emptyProvider, engine, new ObjectMapper(), mock(LocalL1CacheService.class),
                CircuitBreakerRegistry.ofDefaults(), false, true
        );
        assertThat(localSvc.consumeTotpStep("u-totp", 1000L)).isTrue();
        assertThat(localSvc.consumeTotpStep("u-totp", 1000L)).isFalse(); // same step rejected
        assertThat(localSvc.consumeTotpStep("u-totp", 999L)).isFalse();  // older step rejected
        assertThat(localSvc.consumeTotpStep("u-totp", 1001L)).isTrue();  // newer step accepted
    }

    @Test
    void productionAdminAuthServiceEnforces12CharPasswordPolicy() {
        AdminAuthService prodAuth = new AdminAuthService(
                mock(HqAdminUserRepository.class),
                mock(CryptoService.class),
                mock(RedisMiddlewareService.class),
                new TotpService(),
                mock(AuditChainService.class),
                mock(LocalL1CacheService.class),
                "3.0.0",
                false
        );
        CryptoService.TokenClaims actor = new CryptoService.TokenClaims("hq_super_01", "admin", "Admin", "super_admin", null, 0L);

        assertThatThrownBy(() -> prodAuth.changePassword(actor, new HqDtos.ChangePasswordRequest("OldStrong#1234", "short123")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("12-128");
        assertThatThrownBy(() -> prodAuth.createAdminUser(
                new HqDtos.CreateAdminUserRequest("newops", "Ops", "ops_operator", "short123"), actor))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("12-128");
        assertThatThrownBy(() -> prodAuth.updateAdminUser(
                "hq_ops_03", new HqDtos.UpdateAdminUserRequest(null, null, null, "short123"), actor))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("12-128");
    }

    @Test
    void monitoringAlertsEmitCriticalOnRedisEvictedKeysAndReplicaFallsBackToPrimary() throws Exception {
        SystemMonitoringService monitor = new SystemMonitoringService(
                mock(DataSourceTopologyHolder.class),
                mock(JdbcTemplate.class),
                mock(RedisMiddlewareService.class),
                mock(EncryptedFileVaultService.class),
                mock(HqPlatformService.class),
                mock(TraceIdFilter.class),
                mock(OrganizationRepository.class),
                mock(LicenseRecordRepository.class),
                mock(CloudControlCommandRepository.class),
                mock(EncryptedDataFileRepository.class),
                mock(HqAdminUserRepository.class),
                mock(AuditLogRepository.class),
                new SimpleMeterRegistry(),
                "3.0.0", "/tmp", "/tmp", "127.0.0.1", 18790, "127.0.0.1", 16380
        );
        List<Map<String, Object>> alerts = monitor.computeAlerts(
                Map.of("jvm_heap_usage_pct", 20.0, "disk_usage_pct", 20.0),
                Map.of("connected", true),
                Map.of("enabled", true, "connected", true, "evicted_keys", 42L),
                Map.of("status_5xx", 0L),
                Map.of("expiring_licenses", 0, "expired_licenses", 0, "offline_nodes", 0, "pending_commands", 0L, "hybrid_nodes", 0)
        );
        assertThat(alerts).anyMatch(a -> "redis_evicted_keys".equals(a.get("id")) && "critical".equals(a.get("severity")));

        HikariDataSource primary = mock(HikariDataSource.class);
        HikariDataSource replica = mock(HikariDataSource.class);
        Connection primaryConn = mock(Connection.class);
        when(primary.getConnection()).thenReturn(primaryConn);
        when(replica.getConnection()).thenThrow(new SQLException("Replica connection refused"));

        DataSourceTopologyHolder topology = new DataSourceTopologyHolder(primary, replica, "jdbc:postgresql://replica/db");
        assertThat(topology.isReplicaHealthy()).isTrue();

        ReadWriteRoutingDataSourceConfig config = new ReadWriteRoutingDataSourceConfig();
        javax.sql.DataSource routing = config.dataSource(topology);
        javax.sql.DataSource wrapper = new ReadWriteRoutingDataSourceConfig.FallbackReplicaDataSource(replica, primary, topology);
        Connection resolved = wrapper.getConnection();
        assertThat(resolved).isSameAs(primaryConn);
        assertThat(topology.isReplicaHealthy()).isFalse();
        assertThat(topology.getReplicaFallbackTotal()).isEqualTo(1L);
        assertThat(topology.getReadWriteSplitTelemetry().get("replica_healthy")).isEqualTo(false);
        assertThat(routing).isNotNull();
    }

    @Test
    void deviceHeartbeatEmitsDelegationSigAndEnforcesBodyShaOnStrictWriteWhenEnabled() {
        DbEncryptionEngine engine = new DbEncryptionEngine("hb-unit-test-key-2026", "", "v1", "");
        OrganizationRepository orgRepo = mock(OrganizationRepository.class);
        LicenseRecordRepository licRepo = mock(LicenseRecordRepository.class);
        SchoolTeacherRepository teacherRepo = mock(SchoolTeacherRepository.class);
        CloudControlCommandRepository cmdRepo = mock(CloudControlCommandRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        AuditChainService audit = mock(AuditChainService.class);
        LicenseVoucherService licSvc = mock(LicenseVoucherService.class);

        Organization org = new Organization();
        org.setOrgId("org_sig_1");
        org.setOrgCode("ORG-SIG-1");
        org.setSchoolName("验签学校");
        org.setServerSerial("YQSRV-SIG-0001");
        org.setDeviceAuthMode("strict_hmac");
        org.setDeviceSecret("yqdev_test_secret_1234567890");
        org.setStatus("active");
        org.setNetworkStatus("online");

        when(audit.nowIso()).thenReturn("2026-12-24T07:00:00.000Z");
        when(crypto.blindIndex("server_serial", "YQSRV-SIG-0001")).thenReturn("hash1");
        when(crypto.blindIndexCandidates("server_serial", "YQSRV-SIG-0001")).thenReturn(List.of("hash1"));
        when(crypto.getPublicKeyPem()).thenReturn("-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----");
        when(crypto.signCanonical(any())).thenReturn("cloudPolicySigBase64");
        when(redis.allowSchoolHeartbeat("hash1")).thenReturn(true);
        when(redis.consumeDeviceNonce(any(), any())).thenReturn(true);
        when(orgRepo.findFirstByServerSerialHashIn(List.of("hash1"))).thenReturn(Optional.of(org));
        when(orgRepo.findFirstByServerSerialHashInForUpdate(List.of("hash1"))).thenReturn(Optional.of(org));
        when(licRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc("org_sig_1")).thenReturn(Optional.empty());
        when(licSvc.evaluateLicense(null)).thenReturn(Map.of("effective_status", "unlicensed"));
        when(cmdRepo.findByServerSerialHashInAndStatusInOrderByIssuedAtAsc(any(), any())).thenReturn(List.of());
        when(teacherRepo.findByOrgIdOrderByCreatedAtAsc("org_sig_1")).thenReturn(List.of());

        DeviceHeartbeatService svc = new DeviceHeartbeatService(
                orgRepo, licRepo, teacherRepo, cmdRepo, crypto, engine, redis, audit, licSvc,
                new ObjectMapper(), mock(PlatformTransactionManager.class),
                120L, true, "VENDOR-ROOT-DELEGATION-SIG-BASE64", true
        );

        String ts = String.valueOf(Instant.now().getEpochSecond());
        String nonce = "nonce-delegation-1234";
        String sigHb = engine.signDeviceHmac(org.getDeviceSecret(),
                "POST\n/api/v1/online/heartbeat\n" + ts + "\n" + nonce + "\nYQSRV-SIG-0001");
        Map<String, Object> hbResp = svc.handleSchoolHeartbeat(
                "YQSRV-SIG-0001", "3.0.0", 10, null, true, null,
                new DeviceHeartbeatService.DeviceAuthHeaders("POST", "/api/v1/online/heartbeat", ts, nonce, sigHb)
        );
        assertThat(hbResp.get("hq_public_key_sig")).isEqualTo("VENDOR-ROOT-DELEGATION-SIG-BASE64");
        assertThat(hbResp.get("cloud_policy_sig")).isEqualTo("cloudPolicySigBase64");

        // With require-body-sha-on-strict-write=true, strict_hmac /meter-consume without X-YQ-Body-SHA256 is rejected
        String nonceMeter = "nonce-strict-write-1234";
        String sigMeter = engine.signDeviceHmac(org.getDeviceSecret(),
                "POST\n/api/v1/online/meter-consume\n" + ts + "\n" + nonceMeter + "\nYQSRV-SIG-0001");
        HqDtos.MeterConsumeRequest meterReq = new HqDtos.MeterConsumeRequest("YQSRV-SIG-0001", "BATCH-01", 5, "seat_session", "test");
        assertThatThrownBy(() -> svc.handleMeterConsume(
                meterReq,
                new DeviceHeartbeatService.DeviceAuthHeaders("POST", "/api/v1/online/meter-consume", ts, nonceMeter, sigMeter)
        ))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.DEVICE_AUTH_FAILED);
    }
}
