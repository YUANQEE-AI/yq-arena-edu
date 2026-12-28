package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.config.DataSeeder;
import cn.yuanqee.arena.hq.config.DataSourceTopologyHolder;
import cn.yuanqee.arena.hq.config.ReadWriteRoutingDataSourceConfig;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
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
import cn.yuanqee.arena.hq.security.BearerTokenAuthenticationFilter;
import cn.yuanqee.arena.hq.security.ClientIpResolver;
import cn.yuanqee.arena.hq.security.OnlineDeviceBodyCachingFilter;
import cn.yuanqee.arena.hq.security.RateLimitFilter;
import cn.yuanqee.arena.hq.security.RateLimitService;
import cn.yuanqee.arena.hq.security.RequestPathSupport;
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
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import cn.yuanqee.arena.hq.util.StringSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariDataSource;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletInputStream;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.SetOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.ZSetOperations;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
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

    @Test
    void wave5P1LoginToctouGuardRejectsStaleStateAndLogsActualMfaVerification() {
        HqAdminUserRepository adminRepo = mock(HqAdminUserRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        TotpService totp = new TotpService();
        AuditChainService audit = mock(AuditChainService.class);

        HqAdminUser user = new HqAdminUser();
        user.setUid("hq_toctou_1");
        user.setUsername("toctou_admin");
        user.setDisplayName("TOCTOU Admin");
        user.setRole("ops_operator");
        user.setPasswordHash("pbkdf2$120000$salt$hashV1");
        user.setActive(true);
        user.setMfaEnabled(false);
        user.setTokenVersion(2L);

        when(crypto.blindIndex("admin_user", "toctou_admin")).thenReturn("hash_toctou");
        when(crypto.blindIndexCandidates("admin_user", "toctou_admin")).thenReturn(List.of("hash_toctou"));
        when(redis.getLoginLockRemainingSeconds("hash_toctou")).thenReturn(0L);
        when(adminRepo.findFirstByUsernameHashIn(List.of("hash_toctou"))).thenReturn(Optional.of(user));
        when(crypto.verifyPassword("ValidPass#2026", "pbkdf2$120000$salt$hashV1")).thenReturn(true);
        when(audit.nowIso()).thenReturn("2026-12-24T10:00:00.000Z");

        // Concurrent password/MFA/tokenVersion change causes recordLoginSuccess to update 0 rows -> reject login
        when(adminRepo.recordLoginSuccess("hq_toctou_1", "pbkdf2$120000$salt$hashV1", false, 2L, "2026-12-24T10:00:00.000Z"))
                .thenReturn(0);

        AdminAuthService authService = new AdminAuthService(
                adminRepo, crypto, redis, totp, audit, mock(LocalL1CacheService.class), "3.0.0", false
        );

        assertThatThrownBy(() -> authService.login(new HqDtos.LoginRequest("toctou_admin", "ValidPass#2026", null)))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("账号状态已变更")
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.UNAUTHORIZED);
        verify(crypto, never()).issueToken(anyString(), anyString(), anyString(), anyString(), anyLong());

        // When recordLoginSuccess updates 1 row and mfaEnabled=false, audit detail MUST NOT claim "MFA 已核验"
        when(adminRepo.recordLoginSuccess("hq_toctou_1", "pbkdf2$120000$salt$hashV1", false, 2L, "2026-12-24T10:00:00.000Z"))
                .thenReturn(1);
        when(adminRepo.findById("hq_toctou_1")).thenReturn(Optional.of(user));
        when(crypto.issueToken("hq_toctou_1", "toctou_admin", "TOCTOU Admin", "ops_operator", 2L)).thenReturn("acc-tok");
        when(crypto.issueRefreshToken("hq_toctou_1", "toctou_admin", "TOCTOU Admin", "ops_operator", 2L)).thenReturn("ref-tok");

        Map<String, Object> loginRes = authService.login(new HqDtos.LoginRequest("toctou_admin", "ValidPass#2026", null));
        assertThat(loginRes.get("ok")).isEqualTo(true);

        ArgumentCaptor<String> auditDetailCaptor = ArgumentCaptor.forClass(String.class);
        verify(audit).logAudit(eq(null), eq("总部平台"), eq("toctou_admin"), eq("ops_operator"), eq("login"), auditDetailCaptor.capture());
        assertThat(auditDetailCaptor.getValue()).doesNotContain("MFA 已核验");
    }

    @Test
    void wave5P1VaultVersionSuffixStripsUppercaseAndNormalizesVersionTag() {
        String base = "hq-vault/license_bundle/org-1/FILE-1.enc";
        assertThat(EncryptedFileVaultService.stripVersionSuffix(base + ".V2")).isEqualTo(base);
        assertThat(EncryptedFileVaultService.stripVersionSuffix(base + ".V3.a1b2c3d4")).isEqualTo(base);
        assertThat(EncryptedFileVaultService.stripVersionSuffix(base + ".v1.deadbeef")).isEqualTo(base);

        // Rotating across uppercase V2 -> V3 -> v4 never stacks suffixes and always normalizes to lowercase v
        String k1 = EncryptedFileVaultService.buildVersionedKey(base, "V2", null);
        assertThat(k1).matches("hq-vault/license_bundle/org-1/FILE-1\\.enc\\.v2\\.[0-9a-f]{8}");
        String k2 = EncryptedFileVaultService.buildVersionedKey(EncryptedFileVaultService.stripVersionSuffix(k1), "V3", k1);
        assertThat(k2).matches("hq-vault/license_bundle/org-1/FILE-1\\.enc\\.v3\\.[0-9a-f]{8}");
        String k3 = EncryptedFileVaultService.buildVersionedKey(EncryptedFileVaultService.stripVersionSuffix(k2), "V3", k2);
        assertThat(k3).isNotEqualTo(k2).matches("hq-vault/license_bundle/org-1/FILE-1\\.enc\\.v3\\.[0-9a-f]{8}");
    }

    @Test
    void wave5P2RequestPathSupportBlocksSubstringBypassDoubleDecodeAndMatrixParams() {
        // 1. Substring /api/v1/ suffix MUST NOT match as an API v1 path
        MockHttpServletRequest suffixBypass = new MockHttpServletRequest("GET", "/master/anything/api/v1/health");
        suffixBypass.setContextPath("/master");
        assertThat(RequestPathSupport.extractApiV1Path(suffixBypass)).isNull();

        MockHttpServletRequest evilOnlineSuffix = new MockHttpServletRequest("POST", "/evil/api/v1/online/heartbeat");
        assertThat(RequestPathSupport.extractApiV1Path(evilOnlineSuffix)).isNull();

        // 2. Raw-URI matrix params stripped before decoding (cannot bypass RateLimitFilter)
        MockHttpServletRequest matrixReq = new MockHttpServletRequest("POST", "/api;v=1/v1/auth/login;jsessionid=abc");
        assertThat(RequestPathSupport.extractApiV1Path(matrixReq)).isEqualTo("/api/v1/auth/login");

        RateLimitFilter filter = new RateLimitFilter(mock(RateLimitService.class), new ClientIpResolver("127.0.0.1"), new ObjectMapper());
        assertThat(filter.classifyTier(matrixReq)).isEqualTo(RateLimitService.Tier.AUTH);
        assertThat(filter.classifyTier(suffixBypass)).isNull();

        // 3. Never double-decode servletPath/pathInfo (already decoded once by container)
        MockHttpServletRequest alreadyDecoded = new MockHttpServletRequest("GET", "/api/v1/files/%252e%252e");
        alreadyDecoded.setServletPath("/api/v1/files/%2e%2e");
        assertThat(RequestPathSupport.normalizeApplicationPath(alreadyDecoded)).isEqualTo("/api/v1/files/%2e%2e");

        // Literal decoded semicolon in servletPath is preserved; raw URI percent-encoded %252e decodes only once
        MockHttpServletRequest decodedSemicolon = new MockHttpServletRequest("GET", "/api/v1/items/a%3Bb");
        decodedSemicolon.setServletPath("/api/v1/items/a;b");
        assertThat(RequestPathSupport.normalizeApplicationPath(decodedSemicolon)).isEqualTo("/api/v1/items/a;b");

        MockHttpServletRequest rawSingleDecode = new MockHttpServletRequest("GET", "/api/v1/files/%252e%252e");
        assertThat(RequestPathSupport.normalizeApplicationPath(rawSingleDecode)).isEqualTo("/api/v1/files/%2e%2e");
    }

    @Test
    void wave5P2LegacyVersionlessTokensRejectedOnceTokenVersionPositive() throws Exception {
        CryptoService crypto = mock(CryptoService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        HqAdminUserRepository adminRepo = mock(HqAdminUserRepository.class);

        HqAdminUser rotatedUser = new HqAdminUser();
        rotatedUser.setUid("hq_legacy_1");
        rotatedUser.setUsername("legacy_admin");
        rotatedUser.setDisplayName("Legacy Admin");
        rotatedUser.setRole("ops_operator");
        rotatedUser.setActive(true);
        rotatedUser.setTokenVersion(1L);
        // Simulate severe NTP clock skew where tokensInvalidBefore appears EARLIER than token iat
        rotatedUser.setTokensInvalidBefore(Instant.now().minusSeconds(600).toString());

        CryptoService.TokenClaims legacyClaims = new CryptoService.TokenClaims(
                "hq_legacy_1", "legacy_admin", "Legacy Admin", "ops_operator",
                Instant.now().plusSeconds(600), null
        );
        when(crypto.verifyToken("legacy-access")).thenReturn(Optional.of(legacyClaims));
        when(crypto.verifyRefreshToken("legacy-refresh")).thenReturn(Optional.of(legacyClaims));
        when(redis.isSessionActive("legacy-access")).thenReturn(true);
        when(redis.consumeRefreshToken("legacy-refresh")).thenReturn(Optional.of(Map.of("uid", "hq_legacy_1", "username", "legacy_admin")));
        when(adminRepo.findById("hq_legacy_1")).thenReturn(Optional.of(rotatedUser));

        // 1. BearerTokenAuthenticationFilter rejects tv == null when token_version > 0
        BearerTokenAuthenticationFilter authFilter =
                new BearerTokenAuthenticationFilter(crypto, redis, adminRepo, mock(TenantRepository.class), new ObjectMapper());
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/auth/me");
        req.addHeader("Authorization", "Bearer legacy-access");
        MockHttpServletResponse res = new MockHttpServletResponse();
        SecurityContextHolder.clearContext();
        try {
            authFilter.doFilter(req, res, mock(FilterChain.class));
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        } finally {
            SecurityContextHolder.clearContext();
        }

        // 2. AdminAuthService.refresh() rejects tv == null when token_version > 0
        AdminAuthService authService = new AdminAuthService(
                adminRepo, crypto, redis, new TotpService(), mock(AuditChainService.class),
                mock(LocalL1CacheService.class), "3.0.0", false
        );
        assertThatThrownBy(() -> authService.refresh(new HqDtos.RefreshTokenRequest("legacy-refresh")))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.UNAUTHORIZED);
    }

    @Test
    void wave5P2ReplicaSingleFlightRecoveryAccurateTelemetryAndMidQueryFailover() throws Exception {
        HikariDataSource primary = mock(HikariDataSource.class);
        HikariDataSource replica = mock(HikariDataSource.class);
        Connection primaryConn = mock(Connection.class);
        when(primary.getConnection()).thenReturn(primaryConn);

        DataSourceTopologyHolder topology = new DataSourceTopologyHolder(primary, replica, "jdbc:postgresql://replica/db");

        // 1. Single-flight half-open recovery: after 15s cooldown, strictly ONE of 16 concurrent threads probes replica
        topology.markReplicaUnhealthy();
        long probeTime = System.currentTimeMillis() + 16_000L;
        AtomicInteger probeWinners = new AtomicInteger(0);
        int threads = 16;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(threads);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    if (topology.shouldAttemptReplicaAt(probeTime)) {
                        probeWinners.incrementAndGet();
                    }
                    return null;
                }));
            }
            ready.await();
            start.countDown();
            for (Future<?> f : futures) {
                f.get();
            }
        }
        assertThat(probeWinners.get()).isEqualTo(1);

        // 2. Accurate routing telemetry: failed replica checkout MUST NOT increment routedReplicaTotal
        when(primaryConn.getAutoCommit()).thenReturn(true);
        when(primaryConn.getTransactionIsolation()).thenReturn(Connection.TRANSACTION_READ_COMMITTED);
        DataSourceTopologyHolder freshTopology = new DataSourceTopologyHolder(primary, replica, "jdbc:postgresql://replica/db");
        when(replica.getConnection()).thenThrow(new SQLException("Replica down", "08001"));
        ReadWriteRoutingDataSourceConfig config = new ReadWriteRoutingDataSourceConfig();
        javax.sql.DataSource routingDs = config.dataSource(freshTopology);
        // Simulate normal post-boot state where LazyConnectionDataSourceProxy cached default JDBC properties
        ((org.springframework.jdbc.datasource.LazyConnectionDataSourceProxy) routingDs).checkDefaultConnectionProperties();
        long primaryBeforeFailover = freshTopology.getRoutedPrimaryTotal();
        long replicaBeforeFailover = freshTopology.getRoutedReplicaTotal();
        long fallbackBeforeFailover = freshTopology.getReplicaFallbackTotal();

        TransactionSynchronizationManager.setCurrentTransactionReadOnly(true);
        try {
            try (Connection c = routingDs.getConnection()) {
                // LazyConnectionDataSourceProxy defers checkout until first statement / metadata access
                c.getMetaData();
            }
        } finally {
            TransactionSynchronizationManager.setCurrentTransactionReadOnly(false);
        }
        assertThat(freshTopology.getRoutedReplicaTotal() - replicaBeforeFailover).isZero();
        assertThat(freshTopology.getRoutedPrimaryTotal() - primaryBeforeFailover).isEqualTo(1L);
        assertThat(freshTopology.getReplicaFallbackTotal() - fallbackBeforeFailover).isEqualTo(1L);
        assertThat(freshTopology.isReplicaHealthy()).isFalse();

        // 3. Mid-query network break (SQLTransientConnectionException / SQLState 08*) trips markReplicaUnhealthy()
        //    while non-connection SQL errors (e.g. 42601 syntax error) leave replica healthy
        HikariDataSource liveReplica = mock(HikariDataSource.class);
        Connection rawReplicaConn = mock(Connection.class);
        PreparedStatement syntaxPs = mock(PreparedStatement.class);
        PreparedStatement brokenPs = mock(PreparedStatement.class);
        when(liveReplica.getConnection()).thenReturn(rawReplicaConn);
        when(rawReplicaConn.prepareStatement("SELECT BAD")).thenReturn(syntaxPs);
        when(rawReplicaConn.prepareStatement("SELECT 1")).thenReturn(brokenPs);
        when(syntaxPs.executeQuery()).thenThrow(new SQLException("syntax error", "42601"));
        when(brokenPs.executeQuery()).thenThrow(new SQLTransientConnectionException("link reset", "08006"));

        DataSourceTopologyHolder midQueryTopology = new DataSourceTopologyHolder(primary, liveReplica, "jdbc:postgresql://replica/db");
        ReadWriteRoutingDataSourceConfig.FallbackReplicaDataSource wrapper =
                new ReadWriteRoutingDataSourceConfig.FallbackReplicaDataSource(liveReplica, primary, midQueryTopology);

        Connection wrapped = wrapper.getConnection();
        assertThat(midQueryTopology.getRoutedReplicaTotal()).isEqualTo(1L);
        assertThat(midQueryTopology.isReplicaHealthy()).isTrue();

        assertThatThrownBy(() -> wrapped.prepareStatement("SELECT BAD").executeQuery())
                .isInstanceOf(SQLException.class);
        assertThat(midQueryTopology.isReplicaHealthy()).isTrue();

        assertThatThrownBy(() -> wrapped.prepareStatement("SELECT 1").executeQuery())
                .isInstanceOf(SQLTransientConnectionException.class);
        assertThat(midQueryTopology.isReplicaHealthy()).isFalse();
        assertThat(midQueryTopology.getReplicaFallbackTotal()).isEqualTo(1L);
    }

    @Test
    @SuppressWarnings("unchecked")
    void wave5P3HardeningIpCanonicalizationRedisClusterColdPingBodyLimitAndOrphanAck() throws Exception {
        // 1. ClientIpResolver rejects non-ASCII Unicode digits in IPv6 & returns canonical RFC 5952 / IPv4
        ClientIpResolver ipResolver = new ClientIpResolver("127.0.0.1,::1");
        assertThat(ipResolver.isTrustedProxy("2001:db8::\u0661")).isFalse();
        assertThat(ipResolver.isTrustedProxy("2001:db8::\uFF11")).isFalse();
        assertThat(ipResolver.isTrustedProxy("2001:db8::\uFF21")).isFalse();

        MockHttpServletRequest nonAsciiXff = new MockHttpServletRequest();
        nonAsciiXff.setRemoteAddr("127.0.0.1");
        nonAsciiXff.addHeader("X-Forwarded-For", "2001:0DB8:0000:0000:0000:0000:0000:0001, 2001:db8::\u0661");
        assertThat(ipResolver.resolve(nonAsciiXff)).isEqualTo("2001:db8::1");

        MockHttpServletRequest mappedDirect = new MockHttpServletRequest();
        mappedDirect.setRemoteAddr("::ffff:198.51.100.42");
        assertThat(ipResolver.resolve(mappedDirect)).isEqualTo("198.51.100.42");

        MockHttpServletRequest expandedLoopback = new MockHttpServletRequest();
        expandedLoopback.setRemoteAddr("0:0:0:0:0:0:0:1");
        assertThat(ipResolver.resolve(expandedLoopback)).isEqualTo("::1");

        // 2. RedisMiddlewareService: hash-tagged login keys, per-key revokeAllUserSessions (zero CROSSSLOT),
        //    and cold-start concurrent checkHealthPing waits for initial ping without returning false 'false'
        DbEncryptionEngine engine = new DbEncryptionEngine("w5-redis-unit-key-2026", "", "v1", "");
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        SetOperations<String, String> setOps = mock(SetOperations.class);
        ZSetOperations<String, String> zsetOps = mock(ZSetOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(redisTemplate.opsForSet()).thenReturn(setOps);
        when(redisTemplate.opsForZSet()).thenReturn(zsetOps);
        when(valueOps.increment("yq:hq:ratelimit:login:fail:{uhash1}")).thenReturn(5L);
        when(setOps.members(anyString())).thenReturn(Set.of("A:acc1", "R:ref1"));

        AtomicInteger pingCount = new AtomicInteger(0);
        when(redisTemplate.execute(any(RedisCallback.class))).thenAnswer(inv -> {
            pingCount.incrementAndGet();
            Thread.sleep(50L);
            return "PONG";
        });

        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(redisTemplate);
        RedisMiddlewareService redisSvc = new RedisMiddlewareService(
                provider, engine, new ObjectMapper(), mock(LocalL1CacheService.class),
                CircuitBreakerRegistry.ofDefaults(), true, true
        );

        // Login fail/lock keys share {uhash1} Redis Cluster hash tag
        redisSvc.recordLoginFailure("uhash1");
        verify(valueOps).increment("yq:hq:ratelimit:login:fail:{uhash1}");
        verify(valueOps).set(eq("yq:hq:ratelimit:login:lock:{uhash1}"), eq("1"), any(Duration.class));
        redisSvc.clearLoginFailures("uhash1");
        verify(redisTemplate).delete(List.of("yq:hq:ratelimit:login:fail:{uhash1}", "yq:hq:ratelimit:login:lock:{uhash1}"));

        // revokeAllUserSessions deletes per-key (never multi-key delete(Collection) across session slots)
        redisSvc.revokeAllUserSessions("uid-cluster-1");
        verify(redisTemplate).delete("yq:hq:session:acc1");
        verify(redisTemplate).delete("yq:hq:refresh:ref1");
        verify(redisTemplate, times(1)).delete(any(Collection.class)); // only clearLoginFailures above

        // Cold-start concurrent checkHealthPing: all 8 threads observe true and Redis is pinged once
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            CountDownLatch ready = new CountDownLatch(8);
            CountDownLatch start = new CountDownLatch(1);
            List<Future<Boolean>> futures = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return redisSvc.checkHealthPing();
                }));
            }
            ready.await();
            start.countDown();
            for (Future<Boolean> f : futures) {
                assertThat(f.get()).isTrue();
            }
        }
        assertThat(pingCount.get()).isEqualTo(1);

        // 3. OnlineDeviceBodyCachingFilter O(1) fast-rejects Content-Length > MAX_BODY_BYTES before reading stream
        OnlineDeviceBodyCachingFilter bodyFilter = new OnlineDeviceBodyCachingFilter(new ObjectMapper());
        MockHttpServletRequest hugeReq = new MockHttpServletRequest("POST", "/api/v1/online/heartbeat") {
            @Override
            public long getContentLengthLong() {
                return OnlineDeviceBodyCachingFilter.MAX_BODY_BYTES + 1L;
            }

            @Override
            public ServletInputStream getInputStream() {
                throw new AssertionError("Stream must NOT be read when Content-Length exceeds MAX_BODY_BYTES");
            }
        };
        MockHttpServletResponse hugeRes = new MockHttpServletResponse();
        FilterChain chain = mock(FilterChain.class);
        bodyFilter.doFilter(hugeReq, hugeRes, chain);
        assertThat(hugeRes.getStatus()).isEqualTo(HttpStatus.PAYLOAD_TOO_LARGE.value());
        assertThat(hugeRes.getContentAsString()).contains("PAYLOAD_TOO_LARGE");
        verify(chain, never()).doFilter(any(), any());

        // 4. DeviceHeartbeatService.acknowledgeCommand fails closed (ok=false) when org == null
        OrganizationRepository orgRepo = mock(OrganizationRepository.class);
        CloudControlCommandRepository cmdRepo = mock(CloudControlCommandRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        CloudControlCommand orphanCmd = new CloudControlCommand();
        orphanCmd.setCommandId("CMD-ORPHAN-1");
        orphanCmd.setOrgId("org_deleted");
        orphanCmd.setServerSerialHash("serial_hash_orphan");
        orphanCmd.setStatus("delivered");
        when(cmdRepo.findByIdForUpdate("CMD-ORPHAN-1")).thenReturn(Optional.of(orphanCmd));
        when(crypto.blindIndexCandidates("server_serial", "YQSRV-ORPHAN-1")).thenReturn(List.of("serial_hash_orphan"));
        when(crypto.blindIndex("server_serial", "YQSRV-ORPHAN-1")).thenReturn("serial_hash_orphan");
        when(orgRepo.findByIdForUpdate("org_deleted")).thenReturn(Optional.empty());

        DeviceHeartbeatService hbSvc = new DeviceHeartbeatService(
                orgRepo, mock(LicenseRecordRepository.class), mock(SchoolTeacherRepository.class),
                cmdRepo, crypto, engine, mock(RedisMiddlewareService.class), mock(AuditChainService.class),
                mock(LicenseVoucherService.class), new ObjectMapper(), mock(PlatformTransactionManager.class),
                120L, true, "", false
        );
        Map<String, Object> ackRes = hbSvc.acknowledgeCommand(
                "CMD-ORPHAN-1", "YQSRV-ORPHAN-1", "acked", "done",
                new DeviceHeartbeatService.DeviceAuthHeaders("POST", "/api/v1/online/commands/CMD-ORPHAN-1/ack", null, null, null)
        );
        assertThat(ackRes.get("ok")).isEqualTo(false);
        verify(cmdRepo, never()).save(any());
    }
}
