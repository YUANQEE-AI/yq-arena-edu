package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.analytics.AnalyticsReportService;
import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.config.DataSourceTopologyHolder;
import cn.yuanqee.arena.hq.entity.EncryptedDataFile;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.PointVoucherRepository;
import cn.yuanqee.arena.hq.service.AdminAuthService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.EncryptedFileVaultService;
import cn.yuanqee.arena.hq.service.LicenseApplicationService;
import cn.yuanqee.arena.hq.service.LicenseVoucherService;
import cn.yuanqee.arena.hq.service.VaultMaintenanceService;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class P2InfrastructureTests {

    private static final String BUCKET = "yq-hq-test-vault";
    private static final Set<String> MOCK_BUCKETS = ConcurrentHashMap.newKeySet();
    private static final Map<String, byte[]> MOCK_OBJECTS = new ConcurrentHashMap<>();
    private static final AtomicReference<String> LAST_AUTH_HEADER = new AtomicReference<>("");
    private static final AtomicBoolean SIMULATE_PUT_ERROR = new AtomicBoolean(false);
    private static HttpServer mockS3Server;
    private static int mockS3Port;

    static {
        try {
            mockS3Server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            mockS3Port = mockS3Server.getAddress().getPort();
            mockS3Server.createContext("/", P2InfrastructureTests::handleS3Request);
            mockS3Server.start();
        } catch (IOException e) {
            throw new RuntimeException("Failed to start embedded mock S3 server", e);
        }
    }

    private static void handleS3Request(HttpExchange ex) throws IOException {
        String method = ex.getRequestMethod();
        String path = ex.getRequestURI().getPath();
        String auth = ex.getRequestHeaders().getFirst("Authorization");
        if (auth != null) {
            LAST_AUTH_HEADER.set(auth);
        }

        // Normalize path: /{bucket} or /{bucket}/{key...}
        String trimmed = path.startsWith("/") ? path.substring(1) : path;
        int slash = trimmed.indexOf('/');
        String bucket = slash < 0 ? trimmed : trimmed.substring(0, slash);
        String key = slash < 0 ? "" : trimmed.substring(slash + 1);

        if (key.isEmpty()) {
            if ("HEAD".equals(method)) {
                ex.sendResponseHeaders(MOCK_BUCKETS.contains(bucket) ? 200 : 404, -1);
            } else if ("PUT".equals(method)) {
                MOCK_BUCKETS.add(bucket);
                ex.sendResponseHeaders(200, -1);
            } else {
                ex.sendResponseHeaders(405, -1);
            }
            ex.close();
            return;
        }

        String storageKey = bucket + "/" + key;
        switch (method) {
            case "PUT" -> {
                byte[] body = ex.getRequestBody().readAllBytes();
                if (SIMULATE_PUT_ERROR.get()) {
                    byte[] err = "<Error><Code>InternalError</Code><Message>Simulated S3 outage</Message></Error>"
                            .getBytes(StandardCharsets.UTF_8);
                    ex.getResponseHeaders().set("Content-Type", "application/xml");
                    ex.sendResponseHeaders(500, err.length);
                    try (OutputStream os = ex.getResponseBody()) {
                        os.write(err);
                    }
                } else {
                    MOCK_OBJECTS.put(storageKey, body);
                    ex.getResponseHeaders().set("ETag", "\"" + md5Hex(body) + "\"");
                    ex.sendResponseHeaders(200, -1);
                }
            }
            case "GET" -> {
                byte[] stored = MOCK_OBJECTS.get(storageKey);
                if (stored == null) {
                    ex.sendResponseHeaders(404, -1);
                } else {
                    ex.getResponseHeaders().set("Content-Type", "application/octet-stream");
                    ex.sendResponseHeaders(200, stored.length);
                    try (OutputStream os = ex.getResponseBody()) {
                        os.write(stored);
                    }
                }
            }
            case "DELETE" -> {
                MOCK_OBJECTS.remove(storageKey);
                ex.sendResponseHeaders(204, -1);
            }
            default -> ex.sendResponseHeaders(405, -1);
        }
        ex.close();
    }

    private static String md5Hex(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("MD5").digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void registerP2Properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",
                () -> "jdbc:h2:mem:hqtest_p2;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1");
        registry.add("yq.hq.datasource.read-replica.url",
                () -> "jdbc:h2:mem:hqtest_p2;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1;ACCESS_MODE_DATA=r");
        registry.add("yq.hq.vault.storage-type", () -> "s3");
        registry.add("yq.hq.vault.s3.endpoint", () -> "http://127.0.0.1:" + mockS3Port);
        registry.add("yq.hq.vault.s3.region", () -> "us-east-1");
        registry.add("yq.hq.vault.s3.bucket", () -> BUCKET);
        registry.add("yq.hq.vault.s3.access-key", () -> "test-minio-ak");
        registry.add("yq.hq.vault.s3.secret-key", () -> "test-minio-sk-123456");
        registry.add("yq.hq.vault.s3.path-style-access", () -> "true");
        registry.add("yq.hq.vault.s3.auto-create-bucket", () -> "true");
        registry.add("yq.hq.vault.s3.fallback-to-postgres-on-error", () -> "true");
    }

    @AfterAll
    static void stopMockS3() {
        if (mockS3Server != null) {
            mockS3Server.stop(0);
        }
    }

    @Autowired
    private EncryptedFileVaultService fileVault;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private DataSourceTopologyHolder topologyHolder;

    @Autowired
    private AnalyticsReportService analyticsReportService;

    @Autowired
    private VaultMaintenanceService vaultMaintenanceService;

    @Autowired
    private LicenseApplicationService licenseApplicationService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private AdminAuthService adminAuthService;

    @Autowired
    private LicenseVoucherService licenseVoucherService;

    @Autowired
    private LicenseRecordRepository licenseRecordRepository;

    @Autowired
    private PointVoucherRepository pointVoucherRepository;

    @Test
    void s3VaultOffloadMigrationReEncryptFallbackAndReadWriteRoutingWorkCleanly() {
        // 1. Read/Write DataSource routing routes @Transactional(readOnly=true) to REPLICA and respects force-primary
        assertThat(topologyHolder.isReplicaEnabled()).isTrue();
        assertThat(topologyHolder.getReadWriteSplitTelemetry().get("mode")).isEqualTo("PRIMARY_REPLICA_ROUTING");

        long replicaBefore = topologyHolder.getRoutedReplicaTotal();
        Map<String, Object> summary = analyticsReportService.buildSummaryReport(null);
        assertThat(summary.get("ok")).isEqualTo(true);
        assertThat(topologyHolder.getRoutedReplicaTotal()).isGreaterThan(replicaBefore);

        long primaryBefore = topologyHolder.getRoutedPrimaryTotal();
        Map<String, Object> forced = DataSourceRoutingContext.executeOnPrimary(
                () -> analyticsReportService.buildSummaryReport(null)
        );
        assertThat(forced.get("ok")).isEqualTo(true);
        assertThat(topologyHolder.getRoutedPrimaryTotal()).isGreaterThan(primaryBefore);

        // 2. License bundle is stored strictly as AES-256-GCM ciphertext on S3 with SigV4 auth and empty PG BYTEA
        assertThat(MOCK_BUCKETS).contains(BUCKET);
        byte[] licPlain = "{\"sku\":\"EDU-H1\",\"secret_note\":\"p2-s3-license-plaintext\"}".getBytes(StandardCharsets.UTF_8);
        EncryptedDataFile storedLic = fileVault.storeEncryptedFile(
                "FILE-P2-S3-LIC-1", "license_bundle", "org-p2-1", "lic-p2-1",
                "p2-test.yqlic.json", "application/json", licPlain
        );
        assertThat(storedLic.getStorageBackend()).isEqualTo("s3");
        assertThat(storedLic.getStorageObjectKey()).isNotBlank().contains(".enc.v1.");
        assertThat(LAST_AUTH_HEADER.get()).startsWith("AWS4-HMAC-SHA256");

        Map<String, Object> rawLicRow = jdbcTemplate.queryForMap(
                "SELECT storage_backend, storage_object_key, LENGTH(encrypted_blob) AS blob_len FROM hq_encrypted_files WHERE file_id = ?",
                "FILE-P2-S3-LIC-1"
        );
        assertThat(rawLicRow.get("storage_backend")).isEqualTo("s3");
        assertThat(((Number) rawLicRow.get("blob_len")).longValue()).isZero();

        byte[] remoteCipher = MOCK_OBJECTS.get(BUCKET + "/" + storedLic.getStorageObjectKey());
        assertThat(remoteCipher).isNotNull();
        assertThat(new String(remoteCipher, StandardCharsets.ISO_8859_1))
                .startsWith("YQEF01")
                .doesNotContain("p2-s3-license-plaintext");
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-S3-LIC-1")).contains(licPlain);

        // 3. Signing keys ALWAYS remain in PostgreSQL BYTEA
        byte[] keyPlain = "-----BEGIN PRIVATE KEY-----p2-mock-key-----END PRIVATE KEY-----".getBytes(StandardCharsets.UTF_8);
        EncryptedDataFile storedKey = fileVault.storeEncryptedFile(
                "FILE-P2-KEY-CHECK", "signing_key", null, "key-p2",
                "signing-key.pem", "application/x-pem-file", keyPlain
        );
        assertThat(storedKey.getStorageBackend()).isEqualTo("postgres");
        assertThat(storedKey.getStorageObjectKey()).isNull();

        // 4. Legacy PG-stored voucher_bundle migrates cleanly to S3 while leaving signing keys in PG
        SIMULATE_PUT_ERROR.set(true);
        try {
            byte[] voucherPlain = "{\"voucher\":\"p2-fallback-voucher\"}".getBytes(StandardCharsets.UTF_8);
            EncryptedDataFile fallbackVoucher = fileVault.storeEncryptedFile(
                    "FILE-P2-VOUCHER-FB", "voucher_bundle", "org-p2-1", "vch-p2-1",
                    "p2-voucher.yqvoucher.json", "application/json", voucherPlain
            );
            // 5. Simulated S3 outage falls back smoothly to PostgreSQL BYTEA
            assertThat(fallbackVoucher.getStorageBackend()).isEqualTo("postgres");
            assertThat(fallbackVoucher.getStorageObjectKey()).isNull();
            assertThat(fileVault.loadDecryptedBytes("FILE-P2-VOUCHER-FB")).contains(voucherPlain);
            assertThat(((Number) fileVault.getStorageTelemetry().get("s3_fallback_total")).longValue())
                    .isGreaterThanOrEqualTo(1L);
        } finally {
            SIMULATE_PUT_ERROR.set(false);
        }

        // Now S3 is healthy again -> migrate legacy PG-stored voucher_bundle to S3
        Map<String, Object> migrateResult = fileVault.migratePostgresBlobsToExternal();
        assertThat(((Number) migrateResult.get("migrated_files")).intValue()).isGreaterThanOrEqualTo(1);
        assertThat(((Number) migrateResult.get("skipped_signing_keys")).longValue()).isGreaterThanOrEqualTo(1L);
        assertThat(((Number) migrateResult.get("failed_files")).intValue()).isZero();

        Map<String, Object> afterMigrate = jdbcTemplate.queryForMap(
                "SELECT storage_backend, LENGTH(encrypted_blob) AS blob_len FROM hq_encrypted_files WHERE file_id = ?",
                "FILE-P2-VOUCHER-FB"
        );
        assertThat(afterMigrate.get("storage_backend")).isEqualTo("s3");
        assertThat(((Number) afterMigrate.get("blob_len")).longValue()).isZero();
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-VOUCHER-FB"))
                .contains("{\"voucher\":\"p2-fallback-voucher\"}".getBytes(StandardCharsets.UTF_8));

        Map<String, Object> keyRowAfter = jdbcTemplate.queryForMap(
                "SELECT storage_backend FROM hq_encrypted_files WHERE file_id = ?",
                "FILE-P2-KEY-CHECK"
        );
        assertThat(keyRowAfter.get("storage_backend")).isEqualTo("postgres");

        // 6. Online key re-encryption uses versioned S3 object keys, deletes old S3 keys post-commit, and preserves rollback safety
        String oldS3KeyBeforeRotate = jdbcTemplate.queryForObject(
                "SELECT storage_object_key FROM hq_encrypted_files WHERE file_id = ?",
                String.class, "FILE-P2-S3-LIC-1"
        );
        int reEncrypted = fileVault.reEncryptAllVaultFiles();
        assertThat(reEncrypted).isGreaterThanOrEqualTo(3);
        String newS3KeyAfterRotate = jdbcTemplate.queryForObject(
                "SELECT storage_object_key FROM hq_encrypted_files WHERE file_id = ?",
                String.class, "FILE-P2-S3-LIC-1"
        );
        assertThat(newS3KeyAfterRotate).isNotEqualTo(oldS3KeyBeforeRotate).contains(".v1");
        assertThat(MOCK_OBJECTS).doesNotContainKey(BUCKET + "/" + oldS3KeyBeforeRotate);
        assertThat(MOCK_OBJECTS).containsKey(BUCKET + "/" + newS3KeyAfterRotate);
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-S3-LIC-1")).contains(licPlain);
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-VOUCHER-FB"))
                .contains("{\"voucher\":\"p2-fallback-voucher\"}".getBytes(StandardCharsets.UTF_8));
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-KEY-CHECK")).contains(keyPlain);

        // 6b. P2-7 rollback safety: if S3 PUT fails mid-rotation, existing S3 object key remains completely intact and decryptable
        SIMULATE_PUT_ERROR.set(true);
        try {
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> fileVault.reEncryptAllVaultFiles())
                    .isInstanceOf(RuntimeException.class);
        } finally {
            SIMULATE_PUT_ERROR.set(false);
        }
        assertThat(MOCK_OBJECTS).containsKey(BUCKET + "/" + newS3KeyAfterRotate);
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-S3-LIC-1")).contains(licPlain);

        // 7. P2-10: loadDownloadableVaultFile and queryStatusBySerial route strictly to PRIMARY
        long primaryBeforeVault = topologyHolder.getRoutedPrimaryTotal();
        VaultMaintenanceService.VaultDownload dl = vaultMaintenanceService.loadDownloadableVaultFile("FILE-P2-S3-LIC-1");
        assertThat(dl.bytes()).isEqualTo(licPlain);
        assertThat(topologyHolder.getRoutedPrimaryTotal()).isGreaterThan(primaryBeforeVault);

        long primaryBeforeStatus = topologyHolder.getRoutedPrimaryTotal();
        Map<String, Object> statusResp = licenseApplicationService.queryStatusBySerial("YQSRV-NONEXIST-01");
        assertThat(statusResp.get("status")).isEqualTo("none");
        assertThat(topologyHolder.getRoutedPrimaryTotal()).isGreaterThan(primaryBeforeStatus);

        // 8. Wave 5 P2-3: replica HikariCP pool configured with 30s keepalive & 2s validation timeout
        assertThat(topologyHolder.getReplicaDataSource().getKeepaliveTime()).isEqualTo(30_000L);
        assertThat(topologyHolder.getReplicaDataSource().getValidationTimeout()).isEqualTo(2_000L);

        // 9. Wave 5 P1-2: Transactional S3 overwrite never corrupts existing object on rollback & deletes old key after commit
        byte[] origPayload = "{\"version\":\"orig-tx-payload\"}".getBytes(StandardCharsets.UTF_8);
        EncryptedDataFile initialTxFile = fileVault.storeEncryptedFile(
                "FILE-P2-TX-SAFE", "license_bundle", "org-p2-tx", "lic-tx-1",
                "tx-safe.yqlic.json", "application/json", origPayload
        );
        String originalTxKey = initialTxFile.getStorageObjectKey();
        assertThat(MOCK_OBJECTS).containsKey(BUCKET + "/" + originalTxKey);

        TransactionTemplate txTemplate = new TransactionTemplate(transactionManager);
        AtomicReference<String> rolledBackKeyRef = new AtomicReference<>();
        assertThatThrownBy(() -> txTemplate.executeWithoutResult(status -> {
            EncryptedDataFile updated = fileVault.storeEncryptedFile(
                    "FILE-P2-TX-SAFE", "license_bundle", "org-p2-tx", "lic-tx-2",
                    "tx-safe.yqlic.json", "application/json",
                    "{\"version\":\"uncommitted-overwrite\"}".getBytes(StandardCharsets.UTF_8)
            );
            rolledBackKeyRef.set(updated.getStorageObjectKey());
            throw new IllegalStateException("Simulated downstream DB rollback after S3 write");
        })).isInstanceOf(IllegalStateException.class);

        assertThat(rolledBackKeyRef.get()).isNotBlank().isNotEqualTo(originalTxKey);
        assertThat(MOCK_OBJECTS).containsKey(BUCKET + "/" + originalTxKey);
        assertThat(MOCK_OBJECTS).doesNotContainKey(BUCKET + "/" + rolledBackKeyRef.get());
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-TX-SAFE")).contains(origPayload);

        // Committed overwrite writes a fresh versioned key and deletes the superseded key in afterCommit()
        byte[] committedPayload = "{\"version\":\"committed-v2-payload\"}".getBytes(StandardCharsets.UTF_8);
        EncryptedDataFile committedFile = fileVault.storeEncryptedFile(
                "FILE-P2-TX-SAFE", "license_bundle", "org-p2-tx", "lic-tx-3",
                "tx-safe.yqlic.json", "application/json", committedPayload
        );
        String committedKey = committedFile.getStorageObjectKey();
        assertThat(committedKey).isNotEqualTo(originalTxKey);
        assertThat(MOCK_OBJECTS).containsKey(BUCKET + "/" + committedKey);
        assertThat(MOCK_OBJECTS).doesNotContainKey(BUCKET + "/" + originalTxKey);
        assertThat(fileVault.loadDecryptedBytes("FILE-P2-TX-SAFE")).contains(committedPayload);

        // 10. Wave 6 P1-9: Security-critical non-@Transactional reads route strictly to PRIMARY (zero replica hits)
        long replicaBeforeMe = topologyHolder.getRoutedReplicaTotal();
        long primaryBeforeMe = topologyHolder.getRoutedPrimaryTotal();
        Map<String, Object> meResp = adminAuthService.me(
                new CryptoService.TokenClaims("hq_super_01", "admin", "总部超级管理员", "super_admin")
        );
        assertThat(meResp.get("ok")).isEqualTo(true);
        assertThat(topologyHolder.getRoutedPrimaryTotal()).isGreaterThan(primaryBeforeMe);
        assertThat(topologyHolder.getRoutedReplicaTotal()).isEqualTo(replicaBeforeMe);

        LicenseRecord anyLicense = DataSourceRoutingContext.executeOnPrimary(
                () -> licenseRecordRepository.findAll().get(0)
        );
        long replicaBeforeLic = topologyHolder.getRoutedReplicaTotal();
        long primaryBeforeLic = topologyHolder.getRoutedPrimaryTotal();
        assertThat(licenseVoucherService.getLicenseRecord(anyLicense.getLicenseId()).getLicenseId())
                .isEqualTo(anyLicense.getLicenseId());
        assertThat(topologyHolder.getRoutedPrimaryTotal()).isGreaterThan(primaryBeforeLic);
        assertThat(topologyHolder.getRoutedReplicaTotal()).isEqualTo(replicaBeforeLic);

        PointVoucher anyVoucher = DataSourceRoutingContext.executeOnPrimary(
                () -> pointVoucherRepository.findAll().get(0)
        );
        long replicaBeforeVch = topologyHolder.getRoutedReplicaTotal();
        long primaryBeforeVch = topologyHolder.getRoutedPrimaryTotal();
        assertThat(licenseVoucherService.getVoucherRecord(anyVoucher.getVoucherId()).getVoucherId())
                .isEqualTo(anyVoucher.getVoucherId());
        assertThat(topologyHolder.getRoutedPrimaryTotal()).isGreaterThan(primaryBeforeVch);
        assertThat(topologyHolder.getRoutedReplicaTotal()).isEqualTo(replicaBeforeVch);
    }
}
