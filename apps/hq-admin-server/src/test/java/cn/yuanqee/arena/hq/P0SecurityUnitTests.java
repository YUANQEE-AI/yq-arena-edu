package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.config.DataSeeder;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.exception.GlobalExceptionHandler;
import cn.yuanqee.arena.hq.repository.CoursePackRepository;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.security.ClientIpResolver;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.HqPlatformService;
import cn.yuanqee.arena.hq.util.StringSupport;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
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
}
