package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.aop.IdempotencyAndAuditAspect;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.config.DataSeeder;
import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.config.DataSourceTopologyHolder;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos;
import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.CoursePackRelease;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.entity.HqAdminUser;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.AsyncOutboxRepository;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.MeterLedgerRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.PointVoucherRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.security.BearerTokenAuthenticationFilter;
import cn.yuanqee.arena.hq.security.ClientIpResolver;
import cn.yuanqee.arena.hq.security.RateLimitFilter;
import cn.yuanqee.arena.hq.security.RateLimitService;
import cn.yuanqee.arena.hq.security.TotpService;
import cn.yuanqee.arena.hq.service.AdminAuthService;
import cn.yuanqee.arena.hq.service.AlertDispatchService;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.LocalL1CacheService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.service.SystemMonitoringService;
import cn.yuanqee.arena.hq.service.TeacherAndPackService;
import cn.yuanqee.arena.hq.service.VaultMaintenanceService;
import cn.yuanqee.arena.hq.storage.S3VaultBlobStore;
import cn.yuanqee.arena.hq.tenant.PostgresRlsBootstrap;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariDataSource;
import io.github.bucket4j.ConsumptionProbe;
import io.github.bucket4j.distributed.BucketProxy;
import io.github.bucket4j.distributed.proxy.ProxyManager;
import io.github.bucket4j.distributed.proxy.RemoteBucketBuilder;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import jakarta.servlet.FilterChain;
import net.javacrumbs.shedlock.core.LockConfiguration;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.aspectj.lang.ProceedingJoinPoint;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import javax.sql.DataSource;
import java.lang.reflect.Constructor;
import java.lang.reflect.Parameter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Targeted JUnit 5 unit tests covering Wave 6 HQ Backend & HA hardening:
 *  - P1-9: DataSourceRoutingContext.executeOnPrimary on all security-critical non-@Transactional reads
 *  - P1-10: Shared ShedLock serialization for vault rotation/migration + PESSIMISTIC_WRITE + orphan S3 cleanup
 *  - P2-1: Atomic single-key Redis Lua heartbeat rate-limit script
 *  - P2-2: Nginx HA reverse-proxy relative redirect & X-Forwarded-Port derivation & 4m body cap
 *  - P2-3: Pessimistic write lock on Organization in batch command dispatch & command ACK
 *  - P2-4: RateLimitService Resilience4j CircuitBreaker fast-fallback & 30s throttled lazy Redis re-init
 *  - P3: ClientIpResolver IPv6 CIDR/canonical prefix guard, verify-chain HEAVY tier, Idempotency path normalization,
 *        Redis Cluster INFO aggregation, DataSourceTopologyHolder healthy transition, AdminAuthService seedDemo=false default,
 *        and HA Compose security hardening.
 */
class Wave6HardeningUnitTests {

    private static PlatformTransactionManager simpleTxManager() {
        PlatformTransactionManager tx = mock(PlatformTransactionManager.class);
        when(tx.getTransaction(any(TransactionDefinition.class))).thenAnswer(inv -> new SimpleTransactionStatus());
        return tx;
    }

    @Test
    @SuppressWarnings("unchecked")
    void p1_9SecurityCriticalReadsForcePrimaryRoutingContext() throws Exception {
        // 1. BearerTokenAuthenticationFilter.doFilterInternal forces PRIMARY on adminUserRepository.findById
        CryptoService crypto = mock(CryptoService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        HqAdminUserRepository adminRepo = mock(HqAdminUserRepository.class);
        AtomicBoolean bearerUsedPrimary = new AtomicBoolean(false);

        HqAdminUser activeAdmin = new HqAdminUser();
        activeAdmin.setUid("hq_p1_9");
        activeAdmin.setUsername("sec_admin");
        activeAdmin.setDisplayName("Sec Admin");
        activeAdmin.setRole("super_admin");
        activeAdmin.setPasswordHash("pbkdf2$120000$s$h");
        activeAdmin.setActive(true);
        activeAdmin.setTokenVersion(1L);

        CryptoService.TokenClaims claims = new CryptoService.TokenClaims(
                "hq_p1_9", "sec_admin", "Sec Admin", "super_admin", null, 1L
        );
        when(crypto.verifyToken("tok-1")).thenReturn(Optional.of(claims));
        when(redis.isSessionActive("tok-1")).thenReturn(true);
        when(adminRepo.findById("hq_p1_9")).thenAnswer(inv -> {
            bearerUsedPrimary.set(DataSourceRoutingContext.isForcePrimary());
            return Optional.of(activeAdmin);
        });

        BearerTokenAuthenticationFilter filter = new BearerTokenAuthenticationFilter(
                crypto, redis, adminRepo, mock(TenantRepository.class), new ObjectMapper()
        );
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/auth/me");
        req.addHeader("Authorization", "Bearer tok-1");
        SecurityContextHolder.clearContext();
        try {
            filter.doFilter(req, new MockHttpServletResponse(), mock(FilterChain.class));
        } finally {
            SecurityContextHolder.clearContext();
        }
        assertThat(bearerUsedPrimary.get()).isTrue();
        assertThat(DataSourceRoutingContext.isForcePrimary()).isFalse();

        // 2. AdminAuthService: login, recordAuthFailure, refresh, me, setupMfa, listAdminUsers force PRIMARY
        AtomicInteger primaryHits = new AtomicInteger(0);
        when(crypto.blindIndex("admin_user", "sec_admin")).thenReturn("hash_sec");
        when(crypto.blindIndexCandidates("admin_user", "sec_admin")).thenReturn(List.of("hash_sec"));
        when(redis.getLoginLockRemainingSeconds("hash_sec")).thenReturn(0L);
        when(adminRepo.findFirstByUsernameHashIn(List.of("hash_sec"))).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            primaryHits.incrementAndGet();
            return Optional.of(activeAdmin);
        });
        when(adminRepo.findById("hq_p1_9")).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            primaryHits.incrementAndGet();
            return Optional.of(activeAdmin);
        });
        when(adminRepo.findAll()).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            primaryHits.incrementAndGet();
            return List.of(activeAdmin);
        });
        AuditChainService audit = mock(AuditChainService.class);
        when(audit.nowIso()).thenReturn("2026-12-25T00:00:00.000Z");
        when(crypto.verifyPassword("BadPass#1", activeAdmin.getPasswordHash())).thenReturn(false);
        when(crypto.verifyPassword("GoodPass#1234", activeAdmin.getPasswordHash())).thenReturn(true);
        when(adminRepo.recordLoginSuccess("hq_p1_9", activeAdmin.getPasswordHash(), false, 1L, "2026-12-25T00:00:00.000Z"))
                .thenReturn(1);
        when(crypto.issueToken(anyString(), anyString(), anyString(), anyString(), eq(1L))).thenReturn("acc-new");
        when(crypto.issueRefreshToken(anyString(), anyString(), anyString(), anyString(), eq(1L))).thenReturn("ref-new");
        when(crypto.verifyRefreshToken("ref-1")).thenReturn(Optional.of(claims));
        when(redis.consumeRefreshToken("ref-1")).thenReturn(Optional.of(Map.of("uid", "hq_p1_9", "username", "sec_admin")));

        AdminAuthService authService = new AdminAuthService(
                adminRepo, crypto, redis, new TotpService(), audit, mock(LocalL1CacheService.class), "3.0.0", false
        );
        // Failed login triggers both login lookup AND recordAuthFailure findById on PRIMARY
        assertThatThrownBy(() -> authService.login(new HqDtos.LoginRequest("sec_admin", "BadPass#1", null)))
                .isInstanceOf(BusinessException.class);
        // Successful login triggers lookup + freshUser findById on PRIMARY
        authService.login(new HqDtos.LoginRequest("sec_admin", "GoodPass#1234", null));
        authService.refresh(new HqDtos.RefreshTokenRequest("ref-1"));
        authService.me(claims);
        authService.setupMfa(claims);
        activeAdmin.setCreatedAt("2026-12-25T00:00:00.000Z");
        authService.listAdminUsers();
        assertThat(primaryHits.get()).isEqualTo(8);

        // 3. AlertDispatchService: deliverOutboxEventAsync & retryOutboxEvent force PRIMARY
        AsyncOutboxRepository outboxRepo = mock(AsyncOutboxRepository.class);
        AtomicInteger outboxPrimaryHits = new AtomicInteger(0);
        AsyncOutboxEvent ev = new AsyncOutboxEvent();
        ev.setEventId("OUT-P19-1");
        ev.setStatus("retry_wait");
        ev.setSeverity("info");
        ev.setSource("test");
        ev.setTitle("title");
        ev.setPayloadJson("{\"detail\":\"ok\"}");
        ev.setMaxAttempts(5);
        when(outboxRepo.findById("OUT-P19-1")).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            outboxPrimaryHits.incrementAndGet();
            return Optional.of(ev);
        });
        JdbcTemplate alertJdbc = mock(JdbcTemplate.class);
        when(alertJdbc.update(anyString(), any(), eq("OUT-P19-1"))).thenReturn(1);
        AlertDispatchService alertService = new AlertDispatchService(
                mock(SystemMonitoringService.class),
                redis,
                outboxRepo,
                new ObjectMapper(),
                mock(ObjectProvider.class),
                mock(ObjectProvider.class),
                CircuitBreakerRegistry.ofDefaults(),
                BulkheadRegistry.ofDefaults(),
                alertJdbc,
                mock(DataSource.class),
                simpleTxManager(),
                true, "", "generic", "", "", 30
        );
        alertService.deliverOutboxEventAsync("OUT-P19-1");
        alertService.retryOutboxEvent("OUT-P19-1");
        assertThat(outboxPrimaryHits.get()).isEqualTo(2);

        // 4. DataSeeder.run() forces PRIMARY for count/lookup checks
        HqAdminUserRepository seederAdminRepo = mock(HqAdminUserRepository.class);
        CoursePackRepository seederPackRepo = mock(CoursePackRepository.class);
        OrganizationRepository seederOrgRepo = mock(OrganizationRepository.class);
        AtomicInteger seederPrimaryHits = new AtomicInteger(0);
        when(seederAdminRepo.count()).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            seederPrimaryHits.incrementAndGet();
            return 1L;
        });
        when(seederAdminRepo.findAll()).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            seederPrimaryHits.incrementAndGet();
            return List.of();
        });
        when(seederPackRepo.count()).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            seederPrimaryHits.incrementAndGet();
            return 5L;
        });
        when(seederOrgRepo.findAll()).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            seederPrimaryHits.incrementAndGet();
            return List.of();
        });
        LockProvider lockProvider = mock(LockProvider.class);
        when(lockProvider.lock(any())).thenReturn(Optional.of(mock(SimpleLock.class)));
        HqPlatformService platformSvc = mock(HqPlatformService.class);
        when(platformSvc.nowIso()).thenReturn("2026-12-25T00:00:00.000Z");

        DataSeeder seeder = new DataSeeder(
                seederAdminRepo, seederOrgRepo, mock(SchoolTeacherRepository.class), seederPackRepo,
                crypto, new DbEncryptionEngine("seeder-p19-key-2026", "", "v1", ""), platformSvc,
                lockProvider, false, "admin", "", true
        );
        seeder.run();
        assertThat(seederPrimaryHits.get()).isEqualTo(4);

        // 5. LicenseVoucherService: getLicenseRecord & getVoucherRecord force PRIMARY
        LicenseRecordRepository licRepo = mock(LicenseRecordRepository.class);
        PointVoucherRepository vchRepo = mock(PointVoucherRepository.class);
        AtomicInteger licVchPrimaryHits = new AtomicInteger(0);
        LicenseRecord lic = new LicenseRecord();
        lic.setLicenseId("LIC-P19");
        lic.setOrgId("org-1");
        lic.setSchoolName("Test School");
        lic.setAuthorizedPacksJson("[]");
        PointVoucher vch = new PointVoucher();
        vch.setVoucherId("VCH-P19");
        when(licRepo.findById("LIC-P19")).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            licVchPrimaryHits.incrementAndGet();
            return Optional.of(lic);
        });
        when(vchRepo.findById("VCH-P19")).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            licVchPrimaryHits.incrementAndGet();
            return Optional.of(vch);
        });
        LicenseVoucherService lvService = new LicenseVoucherService(
                seederOrgRepo, licRepo, vchRepo, mock(MeterLedgerRepository.class), seederPackRepo,
                crypto, mock(EncryptedFileVaultService.class), redis, audit, new ObjectMapper()
        );
        assertThat(lvService.getLicenseRecord("LIC-P19")).isSameAs(lic);
        assertThat(lvService.getVoucherRecord("VCH-P19")).isSameAs(vch);
        assertThat(licVchPrimaryHits.get()).isEqualTo(2);

        // 6. TeacherAndPackService.grantPackToOrgs forces PRIMARY on pack & license lookups
        CoursePackRepository packRepo = mock(CoursePackRepository.class);
        LicenseVoucherService lvMock = mock(LicenseVoucherService.class);
        AtomicInteger packGrantPrimaryHits = new AtomicInteger(0);
        CoursePackRelease pack = new CoursePackRelease();
        pack.setPackId("pack_w6");
        pack.setVersion("2.0.0");
        pack.setName("Wave 6 Pack");
        when(packRepo.findById("pack_w6")).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            packGrantPrimaryHits.incrementAndGet();
            return Optional.of(pack);
        });
        when(licRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc("org-1")).thenAnswer(inv -> {
            assertThat(DataSourceRoutingContext.isForcePrimary()).isTrue();
            packGrantPrimaryHits.incrementAndGet();
            return Optional.of(lic);
        });
        when(lvMock.parsePacksJson("[]")).thenReturn(List.of());
        TeacherAndPackService tpService = new TeacherAndPackService(
                seederOrgRepo, licRepo, mock(SchoolTeacherRepository.class), packRepo,
                crypto, redis, audit, lvMock, mock(DeviceHeartbeatService.class),
                mock(LocalL1CacheService.class), new ObjectMapper()
        );
        Map<String, Object> grantRes = tpService.grantPackToOrgs("pack_w6", new HqDtos.GrantPackRequest(List.of("org-1")), claims);
        assertThat(grantRes.get("updated_orgs")).isEqualTo(1);
        assertThat(packGrantPrimaryHits.get()).isEqualTo(2);
    }

    @Test
    void p1_10VaultMaintenanceSharedShedLockContentionAndOrphanS3Cleanup() {
        // 1. Both migrateVaultBlobsToExternal and rotateAllEncryptedData acquire the SAME ShedLock name ("hq_vault_maintenance")
        //    and return 409 CONFLICT when the lock is already held.
        LockProvider contendedLockProvider = mock(LockProvider.class);
        ArgumentCaptor<LockConfiguration> lockCaptor = ArgumentCaptor.forClass(LockConfiguration.class);
        when(contendedLockProvider.lock(lockCaptor.capture())).thenReturn(Optional.empty());

        VaultMaintenanceService vaultMaint = new VaultMaintenanceService(
                mock(EncryptedDataFileRepository.class),
                new DbEncryptionEngine("vault-maint-test-key-2026", "", "v1", ""),
                mock(EncryptedFileVaultService.class),
                mock(RedisMiddlewareService.class),
                mock(AuditChainService.class),
                mock(JdbcTemplate.class),
                simpleTxManager(),
                contendedLockProvider,
                mock(PostgresRlsBootstrap.class),
                false
        );

        TenantContext.runAsSystem(() -> {
            assertThatThrownBy(() -> vaultMaint.migrateVaultBlobsToExternal("admin"))
                    .isInstanceOf(BusinessException.class)
                    .extracting(e -> ((BusinessException) e).getErrorCode())
                    .isEqualTo(ErrorCode.CONFLICT);

            assertThatThrownBy(() -> vaultMaint.rotateAllEncryptedData("admin"))
                    .isInstanceOf(BusinessException.class)
                    .extracting(e -> ((BusinessException) e).getErrorCode())
                    .isEqualTo(ErrorCode.CONFLICT);
        });

        List<LockConfiguration> requestedLocks = lockCaptor.getAllValues();
        assertThat(requestedLocks).hasSize(2);
        assertThat(requestedLocks.get(0).getName()).isEqualTo(VaultMaintenanceService.VAULT_MAINTENANCE_LOCK_NAME);
        assertThat(requestedLocks.get(1).getName()).isEqualTo(VaultMaintenanceService.VAULT_MAINTENANCE_LOCK_NAME);

        // 2. EncryptedFileVaultService uses findByIdForUpdate in storeEncryptedFile & migratePostgresBlobsToExternal,
        //    and immediately deletes the uploaded S3 object key if an exception occurs after putCiphertextAtKey.
        EncryptedDataFileRepository fileRepo = mock(EncryptedDataFileRepository.class);
        S3VaultBlobStore s3Store = mock(S3VaultBlobStore.class);
        DbEncryptionEngine engine = new DbEncryptionEngine("vault-orphan-test-key-2026", "", "v1", "");
        when(s3Store.isAvailable()).thenReturn(true);
        when(s3Store.buildObjectKey("FILE-MIG-1", "license_bundle", "org-1"))
                .thenReturn("hq-vault/license_bundle/org-1/FILE-MIG-1.enc");

        EncryptedDataFile pgFile = new EncryptedDataFile();
        pgFile.setFileId("FILE-MIG-1");
        pgFile.setFileCategory("license_bundle");
        pgFile.setOrgId("org-1");
        pgFile.setStorageBackend("postgres");
        pgFile.setKeyVersion("v1");
        pgFile.setEncryptedBlob(engine.encryptBytes("secret-license".getBytes(StandardCharsets.UTF_8)));

        when(fileRepo.countByFileCategory("signing_key")).thenReturn(2L);
        when(fileRepo.findFileIdsByStorageBackendAndFileCategoryNot("postgres", "signing_key")).thenReturn(List.of("FILE-MIG-1"));
        when(fileRepo.findByIdForUpdate("FILE-MIG-1")).thenReturn(Optional.of(pgFile));
        when(fileRepo.save(pgFile)).thenThrow(new RuntimeException("Simulated DB save failure after S3 upload"));

        EncryptedFileVaultService vaultService = new EncryptedFileVaultService(
                fileRepo, engine, s3Store, simpleTxManager()
        );
        Map<String, Object> summary = vaultService.migratePostgresBlobsToExternal();
        assertThat(summary.get("migrated_files")).isEqualTo(0);
        assertThat(summary.get("failed_files")).isEqualTo(1);

        verify(fileRepo).findByIdForUpdate("FILE-MIG-1");
        verify(fileRepo, never()).findById("FILE-MIG-1");
        ArgumentCaptor<String> putKeyCaptor = ArgumentCaptor.forClass(String.class);
        verify(s3Store).putCiphertextAtKey(putKeyCaptor.capture(), any(byte[].class));
        verify(s3Store, times(1)).deleteCiphertext(putKeyCaptor.getValue());

        // 3. storeEncryptedFile uses findByIdForUpdate when overwriting an existing fileId
        EncryptedDataFile existingFile = new EncryptedDataFile();
        existingFile.setFileId("FILE-OVERWRITE-1");
        existingFile.setStorageBackend("postgres");
        when(fileRepo.findByIdForUpdate("FILE-OVERWRITE-1")).thenReturn(Optional.of(existingFile));
        when(s3Store.isAvailable()).thenReturn(false);
        when(fileRepo.save(existingFile)).thenReturn(existingFile);

        vaultService.storeEncryptedFile(
                "FILE-OVERWRITE-1", "license_bundle", "org-1", "lic-1",
                "a.json", "application/json", "hello".getBytes(StandardCharsets.UTF_8)
        );
        verify(fileRepo).findByIdForUpdate("FILE-OVERWRITE-1");
        verify(fileRepo, never()).findById("FILE-OVERWRITE-1");
    }

    @Test
    @SuppressWarnings("unchecked")
    void p2_1AtomicHeartbeatLuaScriptAndP3RedisClusterInfoAggregation() {
        DbEncryptionEngine engine = new DbEncryptionEngine("w6-redis-lua-test-key-2026", "", "v1", "");
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(redisTemplate);

        RedisMiddlewareService svc = new RedisMiddlewareService(
                provider, engine, new ObjectMapper(), mock(LocalL1CacheService.class),
                CircuitBreakerRegistry.ofDefaults(), true, true
        );

        ArgumentCaptor<RedisScript<Long>> scriptCaptor = ArgumentCaptor.forClass(RedisScript.class);
        when(redisTemplate.execute(scriptCaptor.capture(), eq(List.of("yq:hq:ratelimit:hb:serialHashA")), eq("60")))
                .thenReturn(1L, 120L, 121L);

        assertThat(svc.allowSchoolHeartbeat("serialHashA")).isTrue();
        assertThat(svc.allowSchoolHeartbeat("serialHashA")).isTrue();
        assertThat(svc.allowSchoolHeartbeat("serialHashA")).isFalse();

        // Must never use non-atomic opsForValue().increment + expire
        verify(redisTemplate, never()).opsForValue();
        verify(redisTemplate, never()).expire(anyString(), any(Duration.class));
        DefaultRedisScript<Long> usedScript = (DefaultRedisScript<Long>) scriptCaptor.getValue();
        assertThat(usedScript.getScriptAsString())
                .contains("INCR")
                .contains("TTL")
                .contains("EXPIRE");

        // P3: Redis Cluster INFO parsing aggregates evicted_keys across exact + node-prefixed keys
        Properties standaloneStats = new Properties();
        standaloneStats.setProperty("evicted_keys", "17");
        assertThat(RedisMiddlewareService.sumInfoLongProperty(standaloneStats, "evicted_keys")).isEqualTo(17L);

        Properties clusterStats = new Properties();
        clusterStats.setProperty("10.0.0.1:6379.evicted_keys", "5");
        clusterStats.setProperty("10.0.0.2:6379.evicted_keys", "11");
        clusterStats.setProperty("10.0.0.3:6379.evicted_keys", "4");
        clusterStats.setProperty("10.0.0.3:6379.other_evicted_keys", "999"); // must NOT match without dot boundary
        assertThat(RedisMiddlewareService.sumInfoLongProperty(clusterStats, "evicted_keys")).isEqualTo(20L);

        Properties clusterServer = new Properties();
        clusterServer.setProperty("10.0.0.2:6379.redis_version", "7.2.5");
        clusterServer.setProperty("10.0.0.1:6379.redis_version", "7.2.4");
        assertThat(RedisMiddlewareService.extractInfoProperty(clusterServer, "redis_version", "7.x"))
                .isEqualTo("7.2.4");

        Properties clusterMem = new Properties();
        clusterMem.setProperty("10.0.0.1:6379.used_memory_human", "18.42M");
        assertThat(RedisMiddlewareService.extractInfoProperty(clusterMem, "used_memory_human", "—"))
                .isEqualTo("18.42M");
    }

    @Test
    void p2_3BatchCommandDispatchAndAckAcquirePessimisticWriteLockOnOrg() {
        OrganizationRepository orgRepo = mock(OrganizationRepository.class);
        CloudControlCommandRepository cmdRepo = mock(CloudControlCommandRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        AuditChainService audit = mock(AuditChainService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        when(audit.nowIso()).thenReturn("2026-12-25T00:00:00.000Z");

        Organization org = new Organization();
        org.setOrgId("org_lock_1");
        org.setSchoolName("锁测试小学");
        org.setServerSerial("YQSRV-LOCK-01");
        org.setDeviceAuthMode("hybrid");
        when(orgRepo.findByIdForUpdate("org_lock_1")).thenReturn(Optional.of(org));
        when(cmdRepo.save(any(CloudControlCommand.class))).thenAnswer(inv -> inv.getArgument(0));

        DeviceHeartbeatService hbSvc = new DeviceHeartbeatService(
                orgRepo, mock(LicenseRecordRepository.class), mock(SchoolTeacherRepository.class),
                cmdRepo, crypto, new DbEncryptionEngine("p23-lock-key-2026", "", "v1", ""),
                redis, audit, mock(LicenseVoucherService.class), new ObjectMapper(),
                simpleTxManager(), 120L, true, "", false
        );

        CryptoService.TokenClaims actor = new CryptoService.TokenClaims("hq_1", "admin", "Admin", "super_admin");
        Map<String, Object> batchRes = hbSvc.dispatchControlCommandsBatch(
                new HqDtos.DispatchCommandRequest(null, List.of("org_lock_1"), false, "SET_LOCKDOWN", Map.of("reason", "维护")),
                actor
        );
        assertThat(batchRes.get("dispatched_count")).isEqualTo(1);
        verify(orgRepo).findByIdForUpdate("org_lock_1");
        verify(orgRepo, never()).findById("org_lock_1");

        // acknowledgeCommand also loads Organization via findByIdForUpdate
        CloudControlCommand cmd = new CloudControlCommand();
        cmd.setCommandId("CMD-LOCK-1");
        cmd.setOrgId("org_lock_1");
        cmd.setSchoolName("锁测试小学");
        cmd.setCommandType("SET_LOCKDOWN");
        cmd.setServerSerialHash("shash1");
        cmd.setStatus("delivered");
        when(cmdRepo.findByIdForUpdate("CMD-LOCK-1")).thenReturn(Optional.of(cmd));
        when(crypto.blindIndex("server_serial", "YQSRV-LOCK-01")).thenReturn("shash1");
        when(crypto.blindIndexCandidates("server_serial", "YQSRV-LOCK-01")).thenReturn(List.of("shash1"));

        Map<String, Object> ackRes = hbSvc.acknowledgeCommand(
                "CMD-LOCK-1", "YQSRV-LOCK-01", "acked", "已执行",
                new DeviceHeartbeatService.DeviceAuthHeaders("POST", "/api/v1/online/commands/CMD-LOCK-1/ack", null, null, null)
        );
        assertThat(ackRes.get("ok")).isEqualTo(true);
        verify(orgRepo, times(2)).findByIdForUpdate("org_lock_1");
        verify(orgRepo, never()).findById("org_lock_1");
    }

    @Test
    @SuppressWarnings("unchecked")
    void p2_4RateLimitServiceCircuitBreakerFastFallbackAndThrottledLazyReinit() {
        CircuitBreakerConfig fastOpenCfg = CircuitBreakerConfig.custom()
                .failureRateThreshold(50f)
                .slidingWindowSize(2)
                .minimumNumberOfCalls(2)
                .waitDurationInOpenState(Duration.ofSeconds(60))
                .build();
        CircuitBreakerRegistry cbRegistry = CircuitBreakerRegistry.ofDefaults();
        CircuitBreaker redisCb = cbRegistry.circuitBreaker("redis", fastOpenCfg);

        AtomicLong fakeNowMs = new AtomicLong(1_000_000L);
        AtomicInteger initAttempts = new AtomicInteger(0);
        AtomicBoolean redisHealthy = new AtomicBoolean(false);
        AtomicInteger remoteBucketCalls = new AtomicInteger(0);
        AtomicBoolean remoteBucketThrows = new AtomicBoolean(false);

        ProxyManager<byte[]> mockProxy = mock(ProxyManager.class);
        RemoteBucketBuilder<byte[]> mockBuilder = mock(RemoteBucketBuilder.class);
        BucketProxy mockRemoteBucket = mock(BucketProxy.class);
        when(mockProxy.builder()).thenReturn(mockBuilder);
        when(mockBuilder.build(any(byte[].class), any(Supplier.class))).thenReturn(mockRemoteBucket);
        when(mockRemoteBucket.tryConsumeAndReturnRemaining(1)).thenAnswer(inv -> {
            remoteBucketCalls.incrementAndGet();
            if (remoteBucketThrows.get()) {
                throw new RuntimeException("Redis command timeout");
            }
            return ConsumptionProbe.consumed(42L, 0L);
        });

        ObjectProvider<RedisConnectionFactory> factoryProvider = mock(ObjectProvider.class);
        RateLimitService svc = new RateLimitService(factoryProvider, cbRegistry, true, true, 25, 30, 240, 180) {
            @Override
            protected ProxyManager<byte[]> initRedisProxyManager() {
                initAttempts.incrementAndGet();
                if (!redisHealthy.get()) {
                    throw new RuntimeException("Redis unreachable at startup");
                }
                markActiveBackend("bucket4j-redis-test");
                return mockProxy;
            }

            @Override
            protected long currentTimeMillis() {
                return fakeNowMs.get();
            }
        };

        // 1. Startup init fails -> gracefully falls back to bucket4j-local
        svc.init();
        assertThat(initAttempts.get()).isEqualTo(1);
        assertThat(svc.getTelemetry().get("backend")).isEqualTo("bucket4j-local");

        // 2. Calls within 30s cooldown MUST NOT hammer Redis re-init
        fakeNowMs.addAndGet(10_000L);
        assertThat(svc.tryConsume(RateLimitService.Tier.API_GENERAL, "client-1").allowed()).isTrue();
        fakeNowMs.addAndGet(15_000L);
        assertThat(svc.tryConsume(RateLimitService.Tier.API_GENERAL, "client-1").allowed()).isTrue();
        assertThat(initAttempts.get()).isEqualTo(1);

        // 3. After 30s cooldown elapses and Redis recovers -> lazy re-init succeeds automatically
        redisHealthy.set(true);
        fakeNowMs.addAndGet(10_000L); // total +35s since startup
        RateLimitService.RateLimitResult recovered = svc.tryConsume(RateLimitService.Tier.API_GENERAL, "client-1");
        assertThat(initAttempts.get()).isEqualTo(2);
        assertThat(svc.getTelemetry().get("backend")).isEqualTo("bucket4j-redis-test");
        assertThat(recovered.allowed()).isTrue();
        assertThat(recovered.remainingTokens()).isEqualTo(42L);
        assertThat(remoteBucketCalls.get()).isEqualTo(1);

        // 4. Repeated failures trip CircuitBreaker OPEN -> subsequent calls fast-fallback locally with ZERO Redis calls
        remoteBucketThrows.set(true);
        assertThat(svc.tryConsume(RateLimitService.Tier.API_GENERAL, "client-2").allowed()).isTrue();
        assertThat(svc.tryConsume(RateLimitService.Tier.API_GENERAL, "client-2").allowed()).isTrue();
        assertThat(redisCb.getState()).isEqualTo(CircuitBreaker.State.OPEN);
        int callsWhenTripped = remoteBucketCalls.get();

        // Next 5 calls MUST bypass Redis entirely (fast fallback via CallNotPermittedException)
        for (int i = 0; i < 5; i++) {
            assertThat(svc.tryConsume(RateLimitService.Tier.API_GENERAL, "client-3").allowed()).isTrue();
        }
        assertThat(remoteBucketCalls.get()).isEqualTo(callsWhenTripped);
    }

    @Test
    void p3ClientIpResolverIpv6CidrGuardAndCanonicalPrefixMatching() {
        // Broad IPv6 CIDRs (::/0, ::/80, ::/96, 2001:db8::/96) MUST NOT match IPv4 addresses
        ClientIpResolver broadV6 = new ClientIpResolver("::/0,::/80,::/96,2001:db8::/96");
        assertThat(broadV6.isTrustedProxy("198.51.100.1")).isFalse();
        assertThat(broadV6.isTrustedProxy("10.0.0.1")).isFalse();
        assertThat(broadV6.isTrustedProxy("2001:db8::42")).isTrue();

        // Explicit IPv4-mapped IPv6 CIDR (prefixBits >= 96 && ::ffff:0:0/96) STILL matches IPv4
        ClientIpResolver mappedV6 = new ClientIpResolver("::ffff:10.0.0.0/104,::ffff:192.168.1.0/120");
        assertThat(mappedV6.isTrustedProxy("10.20.30.40")).isTrue();
        assertThat(mappedV6.isTrustedProxy("192.168.1.55")).isTrue();
        assertThat(mappedV6.isTrustedProxy("192.168.2.55")).isFalse();

        // trustedPrefixes match against canonical RFC 5952 IPv6 and unwrapped IPv4-mapped IPv6
        ClientIpResolver canonicalPrefix = new ClientIpResolver("2001:db8:,10.");
        assertThat(canonicalPrefix.isTrustedProxy("2001:0DB8:0000:0000:0000:0000:0000:0001")).isTrue();
        assertThat(canonicalPrefix.isTrustedProxy("2001:0db8::abcd")).isTrue();
        assertThat(canonicalPrefix.isTrustedProxy("::ffff:0a01:0203")).isTrue();
        assertThat(canonicalPrefix.isTrustedProxy("2001:db9::1")).isFalse();
    }

    @Test
    void p3RateLimitFilterVerifyChainHeavyIdempotencyPathNormalizationTopologyAndDefaults() throws Throwable {
        // 1. RateLimitFilter classifies /api/v1/audit-logs/verify-chain as HEAVY
        RateLimitFilter filter = new RateLimitFilter(
                mock(RateLimitService.class), new ClientIpResolver("127.0.0.1"), new ObjectMapper()
        );
        MockHttpServletRequest verifyPlain = new MockHttpServletRequest("GET", "/api/v1/audit-logs/verify-chain");
        assertThat(filter.classifyTier(verifyPlain)).isEqualTo(RateLimitService.Tier.HEAVY);

        MockHttpServletRequest verifyCtx = new MockHttpServletRequest("GET", "/master/%61pi/v1/audit-logs/verify-chain/");
        verifyCtx.setContextPath("/master");
        assertThat(filter.classifyTier(verifyCtx)).isEqualTo(RateLimitService.Tier.HEAVY);

        // 2. IdempotencyAndAuditAspect uses RequestPathSupport.normalizeApplicationPath for auto-fingerprint keys
        RedisMiddlewareService redisMock = mock(RedisMiddlewareService.class);
        ArgumentCaptor<String> keyCaptor = ArgumentCaptor.forClass(String.class);
        when(redisMock.acquireIdempotencyLock(keyCaptor.capture(), any(Duration.class))).thenReturn(true);

        IdempotencyAndAuditAspect aspect = new IdempotencyAndAuditAspect(
                redisMock, mock(AuditChainService.class), new ClientIpResolver("127.0.0.1"), new ObjectMapper()
        );
        Idempotent ann = mock(Idempotent.class);
        when(ann.prefix()).thenReturn("issue_voucher");
        when(ann.ttlSeconds()).thenReturn(10L);
        when(ann.message()).thenReturn("dup");
        ProceedingJoinPoint pjp = mock(ProceedingJoinPoint.class);
        when(pjp.getArgs()).thenReturn(new Object[]{"payload-1"});
        when(pjp.proceed()).thenReturn("ok");

        MockHttpServletRequest reqA = new MockHttpServletRequest("POST", "/api/v1/vouchers/issue");
        reqA.setRemoteAddr("198.51.100.10");
        MockHttpServletRequest reqB = new MockHttpServletRequest("POST", "/master//%61pi/v1/vouchers/issue/");
        reqB.setContextPath("/master");
        reqB.setRemoteAddr("198.51.100.10");

        try {
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(reqA));
            aspect.guardIdempotency(pjp, ann);
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(reqB));
            aspect.guardIdempotency(pjp, ann);
        } finally {
            RequestContextHolder.resetRequestAttributes();
        }
        assertThat(keyCaptor.getAllValues()).hasSize(2);
        assertThat(keyCaptor.getAllValues().get(0)).isEqualTo(keyCaptor.getAllValues().get(1));
        assertThat(keyCaptor.getAllValues().get(0)).contains(":fp:POST:/api/v1/vouchers/issue:");

        // 3. DataSourceTopologyHolder.markReplicaHealthy() clears unhealthy timestamp before marking healthy
        HikariDataSource primary = mock(HikariDataSource.class);
        HikariDataSource replica = mock(HikariDataSource.class);
        DataSourceTopologyHolder topology = new DataSourceTopologyHolder(primary, replica, "jdbc:postgresql://r/db");
        topology.markReplicaUnhealthy();
        assertThat(topology.isReplicaHealthy()).isFalse();
        assertThat(topology.shouldAttemptReplicaAt(System.currentTimeMillis())).isFalse();
        topology.markReplicaHealthy();
        assertThat(topology.isReplicaHealthy()).isTrue();
        assertThat(topology.shouldAttemptReplicaAt(System.currentTimeMillis())).isTrue();

        // 4. AdminAuthService.seedDemo @Value default is false (fail-safe production default)
        Constructor<?> ctor = AdminAuthService.class.getConstructors()[0];
        Parameter seedDemoParam = ctor.getParameters()[ctor.getParameterCount() - 1];
        Value valueAnn = seedDemoParam.getAnnotation(Value.class);
        assertThat(valueAnn).isNotNull();
        assertThat(valueAnn.value()).isEqualTo("${yq.hq.seed-demo:false}");
    }

    @Test
    void p2_2AndP3HaNginxAndComposeHardeningConfigurationVerified() throws Exception {
        String nginxConf = Files.readString(Path.of("deploy/ha/nginx-hq-lb.conf"), StandardCharsets.UTF_8);
        assertThat(nginxConf)
                .contains("absolute_redirect off;")
                .contains("port_in_redirect off;")
                .contains("client_max_body_size 4m;")
                .doesNotContain("client_max_body_size 50m;")
                .contains("map $http_x_forwarded_port $forwarded_port")
                .contains("proxy_set_header X-Forwarded-Port $forwarded_port;")
                .doesNotContain("proxy_set_header X-Forwarded-Port $server_port;");

        String composeYaml = Files.readString(Path.of("deploy/ha/docker-compose.ha.yml"), StandardCharsets.UTF_8);
        assertThat(composeYaml)
                .doesNotContain("|| nc -z")
                .doesNotContain("--requirepass")
                .doesNotContain("--masterauth")
                .contains("http://127.0.0.1/healthz")
                .contains("requirepass \"%s\"");

        // All 8 service definitions with container_name/anchors include no-new-privileges:true
        long noNewPrivCount = composeYaml.lines()
                .filter(l -> l.trim().equals("- no-new-privileges:true"))
                .count();
        assertThat(noNewPrivCount).isGreaterThanOrEqualTo(9L);
    }
}
