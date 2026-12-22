package cn.yuanqee.arena.hq.storage;

import io.github.resilience4j.bulkhead.Bulkhead;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.ResponseBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3ClientBuilder;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.CreateBucketRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.NoSuchBucketException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.net.URI;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/**
 * S3-compatible external encrypted blob store (MinIO / Aliyun OSS / RustFS / AWS S3)
 * using the lightweight UrlConnectionHttpClient and protected by Resilience4j CircuitBreaker + Bulkhead.
 */
@Component
public class S3VaultBlobStore implements VaultBlobStore {

    private static final Logger log = LoggerFactory.getLogger(S3VaultBlobStore.class);

    private final String configuredStorageType;
    private final String endpoint;
    private final String region;
    private final String bucket;
    private final String accessKey;
    private final String secretKey;
    private final String keyPrefix;
    private final boolean pathStyleAccess;
    private final boolean autoCreateBucket;
    private final boolean fallbackToPostgresOnError;

    private final CircuitBreaker circuitBreaker;
    private final Bulkhead bulkhead;

    private volatile S3Client s3Client;
    private final AtomicLong putTotal = new AtomicLong();
    private final AtomicLong getTotal = new AtomicLong();
    private final AtomicLong fallbackTotal = new AtomicLong();
    private final AtomicLong errorTotal = new AtomicLong();

    public S3VaultBlobStore(
            CircuitBreakerRegistry circuitBreakerRegistry,
            BulkheadRegistry bulkheadRegistry,
            @Value("${yq.hq.vault.storage-type:postgres}") String configuredStorageType,
            @Value("${yq.hq.vault.s3.endpoint:}") String endpoint,
            @Value("${yq.hq.vault.s3.region:us-east-1}") String region,
            @Value("${yq.hq.vault.s3.bucket:yq-hq-vault}") String bucket,
            @Value("${yq.hq.vault.s3.access-key:}") String accessKey,
            @Value("${yq.hq.vault.s3.secret-key:}") String secretKey,
            @Value("${yq.hq.vault.s3.key-prefix:hq-vault}") String keyPrefix,
            @Value("${yq.hq.vault.s3.path-style-access:true}") boolean pathStyleAccess,
            @Value("${yq.hq.vault.s3.auto-create-bucket:true}") boolean autoCreateBucket,
            @Value("${yq.hq.vault.s3.fallback-to-postgres-on-error:true}") boolean fallbackToPostgresOnError
    ) {
        this.configuredStorageType = configuredStorageType != null ? configuredStorageType.trim().toLowerCase() : "postgres";
        this.endpoint = endpoint != null ? endpoint.trim() : "";
        this.region = (region != null && !region.isBlank()) ? region.trim() : "us-east-1";
        this.bucket = (bucket != null && !bucket.isBlank()) ? bucket.trim() : "yq-hq-vault";
        this.accessKey = accessKey != null ? accessKey.trim() : "";
        this.secretKey = secretKey != null ? secretKey : "";
        this.keyPrefix = normalizePrefix(keyPrefix);
        this.pathStyleAccess = pathStyleAccess;
        this.autoCreateBucket = autoCreateBucket;
        this.fallbackToPostgresOnError = fallbackToPostgresOnError;
        this.circuitBreaker = circuitBreakerRegistry.circuitBreaker("s3Vault");
        this.bulkhead = bulkheadRegistry.bulkhead("s3Vault");
    }

    @PostConstruct
    public void init() {
        if (!"s3".equals(configuredStorageType)) {
            log.info("Encrypted vault blob store initialized (storage_type=postgres)");
            return;
        }
        if (endpoint.isBlank() && bucket.isBlank()) {
            log.warn("S3 vault storage selected but endpoint/bucket not configured; falling back to PostgreSQL BYTEA");
            return;
        }
        try {
            S3ClientBuilder builder = S3Client.builder()
                    .httpClientBuilder(UrlConnectionHttpClient.builder()
                            .connectionTimeout(Duration.ofSeconds(5))
                            .socketTimeout(Duration.ofSeconds(15)))
                    .region(Region.of(region))
                    .serviceConfiguration(S3Configuration.builder()
                            .pathStyleAccessEnabled(pathStyleAccess)
                            .chunkedEncodingEnabled(false)
                            .build());

            if (!endpoint.isBlank()) {
                builder.endpointOverride(URI.create(endpoint));
            }
            if (!accessKey.isBlank() && !secretKey.isBlank()) {
                builder.credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create(accessKey, secretKey)
                ));
            } else {
                builder.credentialsProvider(DefaultCredentialsProvider.create());
            }

            S3Client client = builder.build();
            if (autoCreateBucket) {
                ensureBucketExists(client);
            }
            this.s3Client = client;
            log.info("S3 encrypted vault blob store initialized (endpoint={}, bucket={}, pathStyle={})",
                    endpoint.isBlank() ? "aws-default" : endpoint, bucket, pathStyleAccess);
        } catch (Exception e) {
            errorTotal.incrementAndGet();
            log.warn("S3 encrypted vault init failed, keeping PostgreSQL fallback active: {}", e.getMessage());
            this.s3Client = null;
        }
    }

    private void ensureBucketExists(S3Client client) {
        try {
            client.headBucket(HeadBucketRequest.builder().bucket(bucket).build());
        } catch (NoSuchBucketException e) {
            client.createBucket(CreateBucketRequest.builder().bucket(bucket).build());
            log.info("Created S3 vault bucket '{}'", bucket);
        } catch (S3Exception e) {
            if (e.statusCode() == 404) {
                client.createBucket(CreateBucketRequest.builder().bucket(bucket).build());
                log.info("Created S3 vault bucket '{}'", bucket);
            } else {
                log.warn("S3 headBucket check returned {} for '{}': {}", e.statusCode(), bucket, e.getMessage());
            }
        } catch (Exception e) {
            log.warn("S3 bucket readiness check deferred for '{}': {}", bucket, e.getMessage());
        }
    }

    @PreDestroy
    public void shutdown() {
        S3Client client = this.s3Client;
        if (client != null) {
            try {
                client.close();
            } catch (Exception ignored) {}
        }
    }

    @Override
    public String backendName() {
        return "s3";
    }

    @Override
    public boolean isAvailable() {
        return s3Client != null;
    }

    public boolean isFallbackToPostgresOnError() {
        return fallbackToPostgresOnError;
    }

    public void recordFallback() {
        fallbackTotal.incrementAndGet();
    }

    public String buildObjectKey(String fileId, String category, String orgId) {
        String safeCat = sanitizeSegment(category, "misc");
        String safeOrg = sanitizeSegment(orgId, "global");
        String safeFile = sanitizeSegment(fileId, "blob");
        return (keyPrefix.isEmpty() ? "" : keyPrefix + "/") + safeCat + "/" + safeOrg + "/" + safeFile + ".enc";
    }

    @Override
    public String putCiphertext(String fileId, String category, String orgId, byte[] cipherBytes) {
        String objectKey = buildObjectKey(fileId, category, orgId);
        return putCiphertextAtKey(objectKey, cipherBytes);
    }

    public String putCiphertextAtKey(String objectKey, byte[] cipherBytes) {
        S3Client client = requireClient();
        executeProtected(() -> {
            PutObjectRequest req = PutObjectRequest.builder()
                    .bucket(bucket)
                    .key(objectKey)
                    .contentType("application/octet-stream")
                    .contentLength((long) cipherBytes.length)
                    .build();
            client.putObject(req, RequestBody.fromBytes(cipherBytes));
            putTotal.incrementAndGet();
            return objectKey;
        });
        return objectKey;
    }

    @Override
    public byte[] getCiphertext(String objectKey) {
        S3Client client = requireClient();
        return executeProtected(() -> {
            GetObjectRequest req = GetObjectRequest.builder()
                    .bucket(bucket)
                    .key(objectKey)
                    .build();
            ResponseBytes<GetObjectResponse> bytes = client.getObjectAsBytes(req);
            getTotal.incrementAndGet();
            return bytes.asByteArray();
        });
    }

    @Override
    public void deleteCiphertext(String objectKey) {
        S3Client client = this.s3Client;
        if (client == null || objectKey == null || objectKey.isBlank()) {
            return;
        }
        try {
            executeProtected(() -> {
                client.deleteObject(DeleteObjectRequest.builder().bucket(bucket).key(objectKey).build());
                return null;
            });
        } catch (Exception e) {
            log.warn("S3 deleteCiphertext warning for key '{}': {}", objectKey, e.getMessage());
        }
    }

    @Override
    public Map<String, Object> getTelemetry() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("configured_storage_type", configuredStorageType);
        m.put("s3_enabled", isAvailable());
        m.put("s3_endpoint", endpoint.isBlank() ? null : endpoint);
        m.put("s3_bucket", bucket);
        m.put("s3_region", region);
        m.put("s3_path_style", pathStyleAccess);
        m.put("fallback_to_postgres_on_error", fallbackToPostgresOnError);
        m.put("s3_put_total", putTotal.get());
        m.put("s3_get_total", getTotal.get());
        m.put("s3_fallback_total", fallbackTotal.get());
        m.put("s3_error_total", errorTotal.get());
        return m;
    }

    private S3Client requireClient() {
        S3Client client = this.s3Client;
        if (client == null) {
            throw new IllegalStateException("S3 vault client is not available");
        }
        return client;
    }

    private <T> T executeProtected(Supplier<T> op) {
        Supplier<T> decorated = CircuitBreaker.decorateSupplier(circuitBreaker,
                Bulkhead.decorateSupplier(bulkhead, op));
        try {
            return decorated.get();
        } catch (RuntimeException e) {
            errorTotal.incrementAndGet();
            throw e;
        }
    }

    private static String normalizePrefix(String raw) {
        if (raw == null) return "";
        String cleaned = raw.trim().replaceAll("^/+|/+$", "");
        return cleaned;
    }

    private static String sanitizeSegment(String raw, String fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        String cleaned = raw.trim().replaceAll("[^A-Za-z0-9._-]", "_");
        return cleaned.isEmpty() ? fallback : cleaned;
    }
}
