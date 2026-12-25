package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.config.DataSourceTopologyHolder;
import cn.yuanqee.arena.hq.config.ReadWriteRoutingDataSourceConfig;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos;
import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.CoursePackRelease;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.AsyncOutboxRepository;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.EncryptedDataFileRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.MeterLedgerRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.PointVoucherRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.security.ClientIpResolver;
import cn.yuanqee.arena.hq.service.AdminAuthService;
import cn.yuanqee.arena.hq.service.AlertDispatchService;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.LocalL1CacheService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.service.SystemMonitoringService;
import cn.yuanqee.arena.hq.service.TeacherAndPackService;
import cn.yuanqee.arena.hq.storage.S3VaultBlobStore;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariDataSource;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import net.javacrumbs.shedlock.core.LockProvider;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.SimpleTransactionStatus;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.sql.Connection;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Wave 7 HQ Backend regression tests covering:
 *  - P0-1: License tier unified to "maker_classroom" & 10..200 seats / 1..50 teachers
 *  - P0-2: CryptoService supports loading official vendor Ed25519 signing keypair with self-test
 *  - P1-2: Revoked licenses blocked in PUSH_LICENSE dispatch, auto-cancelled on revoke & heartbeat
 *  - P1-3: Atomic pending -> delivered claim (markDeliveredIfPending) prevents concurrent resurrection
 *  - P2-12: cancelCommand preserves terminal immutability (rejects failed/cancelled/acked)
 *  - P2-13: AlertDispatchService PRIMARY reads + atomic outbox retry claim rejecting sent/processing
 *  - P2-14: EncryptedFileVaultService uses ID-only projection (never loads full BYTEA rows)
 *  - P2-15: X-YQ-Body-SHA256 enforced on hybrid /meter-consume when secret configured
 *  - P2-16: FallbackReplicaDataSource validates conn.isValid(2) before marking unhealthy replica healthy
 *  - P3-12 & P3-13: ClientIpResolver XFF-before-X-Real-IP, logout with expired access token via refresh token,
 *                   updateLicense blocks revoked/non-current, grantPackToOrgs skips revoked licenses
 */
class Wave7HardeningUnitTests {

    private static PlatformTransactionManager simpleTxManager() {
        PlatformTransactionManager tx = mock(PlatformTransactionManager.class);
        when(tx.getTransaction(any(TransactionDefinition.class))).thenAnswer(inv -> new SimpleTransactionStatus());
        return tx;
    }

    @Test
    void p0_1LicenseTierIsMakerClassroomAndSeatTeacherBoundsUnified() throws Exception {
        OrganizationRepository orgRepo = mock(OrganizationRepository.class);
        LicenseRecordRepository licRepo = mock(LicenseRecordRepository.class);
        CoursePackRepository packRepo = mock(CoursePackRepository.class);
        CloudControlCommandRepository cmdRepo = mock(CloudControlCommandRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        AuditChainService audit = mock(AuditChainService.class);

        Organization org = new Organization();
        org.setOrgId("org_w7_1");
        org.setSchoolName("波次七测试校");
        org.setVenueName("信息教室 1");
        org.setServerSerial("YQSRV-W7-0001");
        org.setCountryCode("CN");

        when(orgRepo.findByIdForUpdate("org_w7_1")).thenReturn(Optional.of(org));
        when(packRepo.findAll()).thenReturn(List.of());
        when(licRepo.findByOrgIdOrderByIssuedAtDesc("org_w7_1")).thenReturn(List.of());
        when(licRepo.saveAndFlush(any(LicenseRecord.class))).thenAnswer(inv -> inv.getArgument(0));
        when(crypto.signCanonical(any())).thenReturn("ED25519-TEST-SIG");
        when(audit.nowIso()).thenReturn("2026-12-25T08:00:00.000Z");

        ObjectMapper om = new ObjectMapper();
        LicenseVoucherService svc = new LicenseVoucherService(
                orgRepo, licRepo, mock(PointVoucherRepository.class), mock(MeterLedgerRepository.class),
                packRepo, crypto, mock(EncryptedFileVaultService.class),
                mock(RedisMiddlewareService.class), audit, om, cmdRepo
        );

        LicenseRecord rec = svc.issueLicense(
                org, "perpetual", 350, 80, List.of("base_v2"),
                "2026-12-25", "2027-12-25", "", "", "CN", "zh-TW", "", "admin"
        );
        assertThat(rec.getTier()).isEqualTo("maker_classroom");
        assertThat(rec.getStudentSeats()).isEqualTo(200);
        assertThat(rec.getTeacherAccounts()).isEqualTo(50);
        assertThat(rec.getLocale()).isEqualTo("zh-TW");
        JsonNode signed = om.readTree(rec.getSignedJson());
        assertThat(signed.path("payload").path("tier").asText()).isEqualTo("maker_classroom");
        assertThat(signed.path("payload").path("student_seats").asInt()).isEqualTo(200);
        assertThat(signed.path("payload").path("teacher_accounts").asInt()).isEqualTo(50);

        // P1-2: Revoking a license automatically cancels in-flight PUSH_LICENSE commands
        when(licRepo.findById(rec.getLicenseId())).thenReturn(Optional.of(rec));
        CryptoService.TokenClaims actor = new CryptoService.TokenClaims("hq_1", "admin", "Admin", "super_admin");
        svc.revokeLicense(rec.getLicenseId(), new HqDtos.RevokeLicenseRequest("退货撤销"), actor);
        verify(cmdRepo).cancelActiveByOrgAndType(eq("org_w7_1"), eq("PUSH_LICENSE"), anyString(), anyString());

        // P3-13: Updating a revoked license is rejected
        assertThatThrownBy(() -> svc.updateLicense(
                rec.getLicenseId(),
                new HqDtos.UpdateLicenseRequest(60, 10, "2028-12-25", null, null),
                actor
        ))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.BAD_REQUEST);
    }

    @Test
    void p0_2CryptoServiceLoadsConfiguredVendorKeypairAndRejectsMismatchedPair() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("Ed25519");
        KeyPair kp1 = kpg.generateKeyPair();
        KeyPair kp2 = kpg.generateKeyPair();
        String privPem1 = "-----BEGIN PRIVATE KEY-----\n"
                + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8)).encodeToString(kp1.getPrivate().getEncoded())
                + "\n-----END PRIVATE KEY-----\n";
        String pubPem1 = "-----BEGIN PUBLIC KEY-----\n"
                + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8)).encodeToString(kp1.getPublic().getEncoded())
                + "\n-----END PUBLIC KEY-----\n";
        String pubPem2 = "-----BEGIN PUBLIC KEY-----\n"
                + Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8)).encodeToString(kp2.getPublic().getEncoded())
                + "\n-----END PUBLIC KEY-----\n";

        DbEncryptionEngine engine = new DbEncryptionEngine("w7-crypto-test-key-2026", "", "v1", "");
        EncryptedFileVaultService vault = mock(EncryptedFileVaultService.class);
        CryptoService good = new CryptoService(
                new ObjectMapper(), engine, vault, mock(LockProvider.class),
                privPem1, pubPem1, "", ""
        );
        good.init();
        assertThat(good.getPublicKeyPem()).isEqualTo(pubPem1);
        String sig = good.signCanonical(Map.of("voucher_id", "YQVCH-W7-1", "points", 100));
        assertThat(good.verifyCanonical(Map.of("voucher_id", "YQVCH-W7-1", "points", 100), sig)).isTrue();

        CryptoService mismatch = new CryptoService(
                new ObjectMapper(), engine, vault, mock(LockProvider.class),
                privPem1, pubPem2, "", ""
        );
        assertThatThrownBy(mismatch::init)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("does not match");
    }

    @Test
    void p1_2AndP1_3AndP2_12AndP2_15CloudControlRevokedLicenseAtomicClaimTerminalCancelAndHybridBodySha() {
        DbEncryptionEngine engine = new DbEncryptionEngine("w7-hb-test-key-2026", "", "v1", "");
        OrganizationRepository orgRepo = mock(OrganizationRepository.class);
        LicenseRecordRepository licRepo = mock(LicenseRecordRepository.class);
        SchoolTeacherRepository teacherRepo = mock(SchoolTeacherRepository.class);
        CloudControlCommandRepository cmdRepo = mock(CloudControlCommandRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        AuditChainService audit = mock(AuditChainService.class);
        LicenseVoucherService licSvc = mock(LicenseVoucherService.class);

        when(audit.nowIso()).thenReturn("2026-12-25T08:00:00.000Z");
        when(crypto.blindIndex("server_serial", "YQSRV-W7-HB")).thenReturn("hash_hb");
        when(crypto.blindIndexCandidates("server_serial", "YQSRV-W7-HB")).thenReturn(List.of("hash_hb"));
        when(crypto.getPublicKeyPem()).thenReturn("-----BEGIN PUBLIC KEY-----\nPUB\n-----END PUBLIC KEY-----");
        when(crypto.signCanonical(any())).thenReturn("POLICY-SIG");
        when(redis.allowSchoolHeartbeat("hash_hb")).thenReturn(true);
        when(redis.consumeDeviceNonce(any(), any())).thenReturn(true);

        Organization org = new Organization();
        org.setOrgId("org_hb");
        org.setSchoolName("云控测试校");
        org.setServerSerial("YQSRV-W7-HB");
        org.setStatus("active");
        org.setDeviceAuthMode("hybrid");
        org.setDeviceSecret("yqdev_hybrid_secret_12345678");

        LicenseRecord revokedLic = new LicenseRecord();
        revokedLic.setLicenseId("LIC-REV-1");
        revokedLic.setOrgId("org_hb");
        revokedLic.setStatus("revoked");
        revokedLic.setSignedJson("{\"payload\":{},\"signature\":\"SIG\"}");

        when(orgRepo.findFirstByServerSerialHashIn(List.of("hash_hb"))).thenReturn(Optional.of(org));
        when(orgRepo.findFirstByServerSerialHashInForUpdate(List.of("hash_hb"))).thenReturn(Optional.of(org));
        when(licRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc("org_hb")).thenReturn(Optional.of(revokedLic));
        when(licSvc.evaluateLicense(revokedLic)).thenReturn(Map.of("effective_status", "revoked"));

        DeviceHeartbeatService svc = new DeviceHeartbeatService(
                orgRepo, licRepo, teacherRepo, cmdRepo, crypto, engine, redis, audit, licSvc,
                new ObjectMapper(), simpleTxManager(), 120L, true, "", true
        );

        // P1-2: Dispatching PUSH_LICENSE for revoked license is rejected
        assertThatThrownBy(() -> svc.dispatchControlCommand(org, "PUSH_LICENSE", Map.of(), "admin"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("吊销");

        // P1-2 + P1-3: Heartbeat auto-cancels stale PUSH_LICENSE and skips pending command lost to concurrent cancel (markDeliveredIfPending == 0)
        CloudControlCommand stalePush = new CloudControlCommand();
        stalePush.setCommandId("CMD-PUSH-REV");
        stalePush.setCommandType("PUSH_LICENSE");
        stalePush.setStatus("pending");
        stalePush.setPayloadJson("{}");

        CloudControlCommand racedCmd = new CloudControlCommand();
        racedCmd.setCommandId("CMD-RACED-1");
        racedCmd.setCommandType("FORCE_HEARTBEAT");
        racedCmd.setStatus("pending");
        racedCmd.setPayloadJson("{}");

        when(cmdRepo.findByServerSerialHashInAndStatusInOrderByIssuedAtAsc(List.of("hash_hb"), List.of("pending", "delivered")))
                .thenReturn(List.of(stalePush, racedCmd));
        when(cmdRepo.markDeliveredIfPending(eq("CMD-RACED-1"), anyString())).thenReturn(0);

        Map<String, Object> hbResp = svc.handleSchoolHeartbeat(
                "YQSRV-W7-HB", "2.0.0", 5, null, true, null,
                new DeviceHeartbeatService.DeviceAuthHeaders("POST", "/api/v1/online/heartbeat", null, null, null)
        );
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> delivered = (List<Map<String, Object>>) hbResp.get("pending_commands");
        assertThat(delivered).isEmpty();
        verify(cmdRepo).cancelIfActive(eq("CMD-PUSH-REV"), anyString(), anyString());
        verify(cmdRepo).markDeliveredIfPending(eq("CMD-RACED-1"), anyString());
        verify(cmdRepo, never()).save(any());

        // P2-12: cancelCommand rejects terminal failed/cancelled commands
        CloudControlCommand failedCmd = new CloudControlCommand();
        failedCmd.setCommandId("CMD-FAILED-1");
        failedCmd.setStatus("failed");
        when(cmdRepo.findByIdForUpdate("CMD-FAILED-1")).thenReturn(Optional.of(failedCmd));
        CryptoService.TokenClaims actor = new CryptoService.TokenClaims("hq_1", "admin", "Admin", "super_admin");
        assertThatThrownBy(() -> svc.cancelCommand("CMD-FAILED-1", actor))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.BAD_REQUEST);

        // P2-15: Hybrid org with configured secret calling /meter-consume WITHOUT X-YQ-Body-SHA256 is rejected
        String ts = String.valueOf(Instant.now().getEpochSecond());
        String nonce = "nonce-hyb-meter-1234";
        String sigNoBodySha = engine.signDeviceHmac(
                org.getDeviceSecret(),
                "POST\n/api/v1/online/meter-consume\n" + ts + "\n" + nonce + "\nYQSRV-W7-HB"
        );
        HqDtos.MeterConsumeRequest req = new HqDtos.MeterConsumeRequest("YQSRV-W7-HB", "BATCH-W7-1", 5, "study_tour", "test");
        assertThatThrownBy(() -> svc.handleMeterConsume(
                req,
                new DeviceHeartbeatService.DeviceAuthHeaders("POST", "/api/v1/online/meter-consume", ts, nonce, sigNoBodySha)
        ))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.DEVICE_AUTH_FAILED);
    }

    @Test
    @SuppressWarnings("unchecked")
    void p2_13AlertOutboxAtomicRetryAndPrimaryStatusAndP2_16HalfOpenReplicaValidation() throws Exception {
        AsyncOutboxRepository outboxRepo = mock(AsyncOutboxRepository.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        AtomicBoolean statusUsedPrimary = new AtomicBoolean(false);
        when(outboxRepo.countByStatus(anyString())).thenAnswer(inv -> {
            statusUsedPrimary.set(DataSourceRoutingContext.isForcePrimary());
            return 0L;
        });
        when(outboxRepo.findTop30ByOrderByCreatedAtDesc()).thenReturn(List.of());

        AsyncOutboxEvent sentEv = new AsyncOutboxEvent();
        sentEv.setEventId("OUT-SENT-1");
        sentEv.setStatus("sent");
        when(outboxRepo.findById("OUT-SENT-1")).thenReturn(Optional.of(sentEv));

        AlertDispatchService alertSvc = new AlertDispatchService(
                mock(SystemMonitoringService.class),
                mock(RedisMiddlewareService.class),
                outboxRepo,
                new ObjectMapper(),
                mock(ObjectProvider.class),
                mock(ObjectProvider.class),
                CircuitBreakerRegistry.ofDefaults(),
                BulkheadRegistry.ofDefaults(),
                jdbc,
                mock(DataSource.class),
                simpleTxManager(),
                true, "", "generic", "", "", 30
        );
        alertSvc.getStatus();
        assertThat(statusUsedPrimary.get()).isTrue();
        assertThatThrownBy(() -> alertSvc.retryOutboxEvent("OUT-SENT-1"))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.CONFLICT);

        // P2-16: Dead idle replica connection fails half-open recovery probe -> stays unhealthy & falls back to PRIMARY
        HikariDataSource primary = mock(HikariDataSource.class);
        HikariDataSource replica = mock(HikariDataSource.class);
        Connection primaryConn = mock(Connection.class);
        Connection deadReplicaConn = mock(Connection.class);
        when(primary.getConnection()).thenReturn(primaryConn);
        when(replica.getConnection()).thenReturn(deadReplicaConn);
        when(deadReplicaConn.isValid(2)).thenReturn(false);

        DataSourceTopologyHolder topology = new DataSourceTopologyHolder(primary, replica, "jdbc:postgresql://r/db");
        topology.markReplicaUnhealthy();
        ReadWriteRoutingDataSourceConfig.FallbackReplicaDataSource wrapper =
                new ReadWriteRoutingDataSourceConfig.FallbackReplicaDataSource(replica, primary, topology);

        Connection resolved = wrapper.getConnection();
        assertThat(resolved).isSameAs(primaryConn);
        assertThat(topology.isReplicaHealthy()).isFalse();
        verify(deadReplicaConn).close();

        // When replica connection passes isValid(2), replica transitions cleanly back to healthy
        Connection liveReplicaConn = mock(Connection.class);
        when(replica.getConnection()).thenReturn(liveReplicaConn);
        when(liveReplicaConn.isValid(2)).thenReturn(true);
        Connection recovered = wrapper.getConnection();
        assertThat(recovered).isNotSameAs(primaryConn);
        assertThat(topology.isReplicaHealthy()).isTrue();
    }

    @Test
    void p3ClientIpXffPriorityExpiredAccessLogoutAndRevokedPackGrantSkip() {
        // P3-12: All-trusted-proxy XFF chain takes precedence over spoofed X-Real-IP
        ClientIpResolver resolver = new ClientIpResolver("127.0.0.1,10.0.0.0/8");
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("127.0.0.1");
        req.addHeader("X-Forwarded-For", "10.1.2.3, 10.4.5.6");
        req.addHeader("X-Real-IP", "203.0.113.99");
        assertThat(resolver.resolve(req)).isEqualTo("10.1.2.3");

        // P3-12: Logout succeeds when access token is expired (claims == null) if valid refresh token is provided
        CryptoService crypto = mock(CryptoService.class);
        RedisMiddlewareService redis = mock(RedisMiddlewareService.class);
        AuditChainService audit = mock(AuditChainService.class);
        CryptoService.TokenClaims refreshClaims = new CryptoService.TokenClaims("hq_1", "admin", "Admin", "super_admin");
        when(crypto.verifyRefreshToken("valid-refresh")).thenReturn(Optional.of(refreshClaims));
        AdminAuthService authSvc = new AdminAuthService(
                mock(cn.yuanqee.arena.hq.repository.HqAdminUserRepository.class),
                crypto, redis, new cn.yuanqee.arena.hq.security.TotpService(),
                audit, mock(LocalL1CacheService.class), "3.0.0", false
        );
        Map<String, Object> logoutRes = authSvc.logout(null, "expired-access", "valid-refresh");
        assertThat(logoutRes.get("ok")).isEqualTo(true);
        verify(redis).revokeSession("expired-access", "valid-refresh", "hq_1");
        assertThatThrownBy(() -> authSvc.logout(null, "expired-access", null))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.UNAUTHORIZED);

        // P3-13: grantPackToOrgs skips revoked licenses
        CoursePackRepository packRepo = mock(CoursePackRepository.class);
        LicenseRecordRepository licRepo = mock(LicenseRecordRepository.class);
        LicenseVoucherService lvSvc = mock(LicenseVoucherService.class);
        CoursePackRelease pack = new CoursePackRelease();
        pack.setPackId("pack_w7");
        pack.setName("Wave 7 Pack");
        pack.setVersion("2.0.0");
        LicenseRecord revoked = new LicenseRecord();
        revoked.setLicenseId("LIC-REV");
        revoked.setOrgId("org_rev");
        revoked.setStatus("revoked");
        revoked.setAuthorizedPacksJson("[]");
        when(packRepo.findById("pack_w7")).thenReturn(Optional.of(pack));
        when(licRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc("org_rev")).thenReturn(Optional.of(revoked));

        TeacherAndPackService tpSvc = new TeacherAndPackService(
                mock(OrganizationRepository.class), licRepo, mock(SchoolTeacherRepository.class), packRepo,
                crypto, redis, audit, lvSvc, mock(DeviceHeartbeatService.class),
                mock(LocalL1CacheService.class), new ObjectMapper()
        );
        Map<String, Object> res = tpSvc.grantPackToOrgs(
                "pack_w7", new HqDtos.GrantPackRequest(List.of("org_rev")), refreshClaims
        );
        assertThat(res.get("updated_orgs")).isEqualTo(0);
        verify(lvSvc, never()).resignLicense(any(), anyString(), anyString(), anyString(), anyString());

        // P2-14: EncryptedFileVaultService queries IDs only (never full BYTEA entities)
        EncryptedDataFileRepository fileRepo = mock(EncryptedDataFileRepository.class);
        S3VaultBlobStore s3 = mock(S3VaultBlobStore.class);
        when(s3.isAvailable()).thenReturn(true);
        when(fileRepo.countByFileCategory("signing_key")).thenReturn(2L);
        when(fileRepo.findFileIdsByStorageBackendAndFileCategoryNot("postgres", "signing_key")).thenReturn(List.of());
        EncryptedFileVaultService vaultSvc = new EncryptedFileVaultService(
                fileRepo, new DbEncryptionEngine("w7-v-key-2026", "", "v1", ""), s3, simpleTxManager()
        );
        vaultSvc.migratePostgresBlobsToExternal();
        verify(fileRepo).findFileIdsByStorageBackendAndFileCategoryNot("postgres", "signing_key");
        verify(fileRepo, never()).findByStorageBackendAndFileCategoryNot(anyString(), anyString());
    }
}
