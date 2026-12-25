package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import net.javacrumbs.shedlock.core.LockConfiguration;
import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.*;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Cryptographic signing, password hashing, blind indexing, and stateless token service.
 * All Ed25519 keypairs are persisted solely as AES-256-GCM encrypted BYTEA blobs inside PostgreSQL
 * (via EncryptedFileVaultService) with zero plaintext key files written to disk.
 */
@Service
public class CryptoService {

    public static final String PRIV_KEY_FILE_ID = "FILE-KEY-SIGNING-PRIV";
    public static final String PUB_KEY_FILE_ID = "FILE-KEY-SIGNING-PUB";

    private final ObjectMapper objectMapper;
    private final DbEncryptionEngine encryptionEngine;
    private final EncryptedFileVaultService fileVault;
    private final LockProvider lockProvider;
    private final String configuredPrivateKeyPem;
    private final String configuredPublicKeyPem;
    private final String configuredPrivateKeyFile;
    private final String configuredPublicKeyFile;
    private final SecureRandom secureRandom = new SecureRandom();

    private PrivateKey edPrivateKey;
    private PublicKey edPublicKey;
    private String publicKeyPem;
    private byte[] tokenSecret;
    private String dummyPasswordHash;

    public CryptoService(
            ObjectMapper objectMapper,
            DbEncryptionEngine encryptionEngine,
            EncryptedFileVaultService fileVault,
            LockProvider lockProvider
    ) {
        this(objectMapper, encryptionEngine, fileVault, lockProvider, "", "", "", "");
    }

    @Autowired
    public CryptoService(
            ObjectMapper objectMapper,
            DbEncryptionEngine encryptionEngine,
            EncryptedFileVaultService fileVault,
            LockProvider lockProvider,
            @Value("${yq.hq.signing.private-key-pem:}") String configuredPrivateKeyPem,
            @Value("${yq.hq.signing.public-key-pem:}") String configuredPublicKeyPem,
            @Value("${yq.hq.signing.private-key-file:}") String configuredPrivateKeyFile,
            @Value("${yq.hq.signing.public-key-file:}") String configuredPublicKeyFile
    ) {
        this.objectMapper = objectMapper;
        this.encryptionEngine = encryptionEngine;
        this.fileVault = fileVault;
        this.lockProvider = lockProvider;
        this.configuredPrivateKeyPem = configuredPrivateKeyPem != null ? configuredPrivateKeyPem.trim() : "";
        this.configuredPublicKeyPem = configuredPublicKeyPem != null ? configuredPublicKeyPem.trim() : "";
        this.configuredPrivateKeyFile = configuredPrivateKeyFile != null ? configuredPrivateKeyFile.trim() : "";
        this.configuredPublicKeyFile = configuredPublicKeyFile != null ? configuredPublicKeyFile.trim() : "";
    }

    @PostConstruct
    public void init() throws Exception {
        this.tokenSecret = encryptionEngine.getTokenHmacKeyBytes();
        this.dummyPasswordHash = hashPassword("yq-dummy-timing-guard-" + UUID.randomUUID());

        // P0-2: Support loading the official vendor root Ed25519 keypair from env/secret file
        // so HQ-signed licenses and .yqvoucher.json bundles verify directly against school vendor root keys.
        if (tryLoadConfiguredVendorKeypair()) {
            return;
        }

        if (tryLoadStoredKeypairOnPrimary()) {
            return;
        }

        // Distributed cold-start lock prevents multi-replica HA nodes from generating conflicting Ed25519 keypairs
        for (int attempt = 0; attempt < 20; attempt++) {
            Optional<SimpleLock> lockOpt = lockProvider.lock(new LockConfiguration(
                    Instant.now(), "hq_crypto_keypair_init", Duration.ofSeconds(30), Duration.ofSeconds(1)
            ));
            if (lockOpt.isPresent()) {
                SimpleLock lock = lockOpt.get();
                try {
                    if (tryLoadStoredKeypairOnPrimary()) {
                        return;
                    }
                    KeyPairGenerator kpg = KeyPairGenerator.getInstance("Ed25519");
                    KeyPair kp = kpg.generateKeyPair();
                    this.edPrivateKey = kp.getPrivate();
                    this.edPublicKey = kp.getPublic();
                    String privPem = toPem("PRIVATE KEY", edPrivateKey.getEncoded());
                    String pubPem = toPem("PUBLIC KEY", edPublicKey.getEncoded());
                    DataSourceRoutingContext.executeOnPrimary(() -> {
                        fileVault.storeEncryptedFile(
                                PRIV_KEY_FILE_ID, "signing_key", null, "hq_signing_private",
                                "hq_signing_private.pem", "application/x-pem-file",
                                privPem.getBytes(StandardCharsets.UTF_8)
                        );
                        fileVault.storeEncryptedFile(
                                PUB_KEY_FILE_ID, "signing_key", null, "hq_signing_public",
                                "hq_signing_public.pem", "application/x-pem-file",
                                pubPem.getBytes(StandardCharsets.UTF_8)
                        );
                        return Boolean.TRUE;
                    });
                    this.publicKeyPem = pubPem;
                    return;
                } finally {
                    lock.unlock();
                }
            }
            Thread.sleep(250L);
            if (tryLoadStoredKeypairOnPrimary()) {
                return;
            }
        }
        throw new IllegalStateException("Timed out waiting for distributed Ed25519 keypair initialization lock");
    }

    private boolean tryLoadConfiguredVendorKeypair() throws Exception {
        String rawPriv = !configuredPrivateKeyPem.isEmpty()
                ? configuredPrivateKeyPem.replace("\\n", "\n")
                : (!configuredPrivateKeyFile.isEmpty()
                        ? Files.readString(Path.of(configuredPrivateKeyFile), StandardCharsets.UTF_8).trim()
                        : "");
        String rawPub = !configuredPublicKeyPem.isEmpty()
                ? configuredPublicKeyPem.replace("\\n", "\n")
                : (!configuredPublicKeyFile.isEmpty()
                        ? Files.readString(Path.of(configuredPublicKeyFile), StandardCharsets.UTF_8).trim()
                        : "");
        if (rawPriv.isEmpty() && rawPub.isEmpty()) {
            return false;
        }
        if (rawPriv.isEmpty() || rawPub.isEmpty()) {
            throw new IllegalStateException(
                    "Both YQ_HQ_SIGNING_PRIVATE_KEY_PEM/_FILE and YQ_HQ_SIGNING_PUBLIC_KEY_PEM/_FILE must be configured together"
            );
        }
        PrivateKey priv = loadPrivateKeyPem(rawPriv);
        PublicKey pub = loadPublicKeyPem(rawPub);
        // Self-test that private & public keys form a valid Ed25519 pair
        byte[] probe = "yq-arena-hq-keypair-self-test".getBytes(StandardCharsets.UTF_8);
        Signature signer = Signature.getInstance("Ed25519");
        signer.initSign(priv);
        signer.update(probe);
        byte[] sig = signer.sign();
        Signature verifier = Signature.getInstance("Ed25519");
        verifier.initVerify(pub);
        verifier.update(probe);
        if (!verifier.verify(sig)) {
            throw new IllegalStateException("Configured Ed25519 signing private key does not match public key");
        }
        String normalizedPriv = toPem("PRIVATE KEY", priv.getEncoded());
        String normalizedPub = toPem("PUBLIC KEY", pub.getEncoded());
        DataSourceRoutingContext.executeOnPrimary(() -> {
            fileVault.storeEncryptedFile(
                    PRIV_KEY_FILE_ID, "signing_key", null, "hq_signing_private",
                    "hq_signing_private.pem", "application/x-pem-file",
                    normalizedPriv.getBytes(StandardCharsets.UTF_8)
            );
            fileVault.storeEncryptedFile(
                    PUB_KEY_FILE_ID, "signing_key", null, "hq_signing_public",
                    "hq_signing_public.pem", "application/x-pem-file",
                    normalizedPub.getBytes(StandardCharsets.UTF_8)
            );
            return Boolean.TRUE;
        });
        this.edPrivateKey = priv;
        this.edPublicKey = pub;
        this.publicKeyPem = normalizedPub;
        return true;
    }

    private boolean tryLoadStoredKeypairOnPrimary() throws Exception {
        try {
            return DataSourceRoutingContext.executeOnPrimary(() -> {
                try {
                    return tryLoadStoredKeypair();
                } catch (Exception e) {
                    throw new RuntimeException(e);
                }
            });
        } catch (RuntimeException re) {
            if (re.getCause() instanceof Exception ex) {
                throw ex;
            }
            throw re;
        }
    }

    private boolean tryLoadStoredKeypair() throws Exception {
        Optional<byte[]> storedPriv = fileVault.loadDecryptedBytes(PRIV_KEY_FILE_ID);
        Optional<byte[]> storedPub = fileVault.loadDecryptedBytes(PUB_KEY_FILE_ID);
        if (storedPriv.isPresent() && storedPub.isPresent()) {
            String privPem = new String(storedPriv.get(), StandardCharsets.UTF_8);
            String pubPem = new String(storedPub.get(), StandardCharsets.UTF_8);
            this.edPrivateKey = loadPrivateKeyPem(privPem);
            this.edPublicKey = loadPublicKeyPem(pubPem);
            this.publicKeyPem = pubPem;
            return true;
        }
        return false;
    }

    public String getPublicKeyPem() {
        return publicKeyPem;
    }

    public String blindIndex(String domain, String value) {
        return encryptionEngine.blindIndex(domain, value);
    }

    public List<String> blindIndexCandidates(String domain, String value) {
        return encryptionEngine.blindIndexCandidates(domain, value);
    }

    public void verifyDummyPassword(String rawPassword) {
        verifyPassword(rawPassword != null ? rawPassword : "", dummyPasswordHash);
    }

    public String hashPassword(String rawPassword) {
        try {
            byte[] salt = new byte[16];
            secureRandom.nextBytes(salt);
            int iterations = 120_000;
            byte[] hash = pbkdf2(rawPassword, salt, iterations);
            return "pbkdf2$" + iterations + "$" + Base64.getEncoder().encodeToString(salt) + "$"
                    + Base64.getEncoder().encodeToString(hash);
        } catch (Exception e) {
            throw new IllegalStateException("Password hashing failed", e);
        }
    }

    public boolean verifyPassword(String rawPassword, String stored) {
        if (rawPassword == null || stored == null) return false;
        try {
            String[] parts = stored.split("\\$");
            if (parts.length != 4 || !"pbkdf2".equals(parts[0])) return false;
            int iterations = Integer.parseInt(parts[1]);
            byte[] salt = Base64.getDecoder().decode(parts[2]);
            byte[] expected = Base64.getDecoder().decode(parts[3]);
            byte[] actual = pbkdf2(rawPassword, salt, iterations);
            return MessageDigest.isEqual(expected, actual);
        } catch (Exception e) {
            return false;
        }
    }

    public String issueToken(String uid, String username, String displayName, String role) {
        return issueToken(uid, username, displayName, role, 0L);
    }

    public String issueToken(String uid, String username, String displayName, String role, long tokenVersion) {
        return issueTypedToken(uid, username, displayName, role, tokenVersion, "access", 2 * 3600L);
    }

    public String issueRefreshToken(String uid, String username, String displayName, String role) {
        return issueRefreshToken(uid, username, displayName, role, 0L);
    }

    public String issueRefreshToken(String uid, String username, String displayName, String role, long tokenVersion) {
        return issueTypedToken(uid, username, displayName, role, tokenVersion, "refresh", 7 * 24 * 3600L);
    }

    private String issueTypedToken(
            String uid,
            String username,
            String displayName,
            String role,
            long tokenVersion,
            String type,
            long ttlSeconds
    ) {
        try {
            Instant now = Instant.now();
            long exp = now.plusSeconds(ttlSeconds).getEpochSecond();
            Map<String, Object> claims = new LinkedHashMap<>();
            claims.put("uid", uid);
            claims.put("username", username);
            claims.put("display_name", displayName);
            claims.put("role", role);
            claims.put("tv", tokenVersion);
            claims.put("type", type);
            claims.put("jti", UUID.randomUUID().toString().replace("-", "").substring(0, 16));
            claims.put("iat", now.getEpochSecond());
            claims.put("iat_iso", now.toString());
            claims.put("exp", exp);
            String payloadB64 = Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(objectMapper.writeValueAsBytes(claims));
            String sigB64 = hmacSha256Url(payloadB64);
            return payloadB64 + "." + sigB64;
        } catch (Exception e) {
            throw new IllegalStateException("Token issue failed", e);
        }
    }

    public Optional<TokenClaims> verifyToken(String token) {
        return verifyTypedToken(token, "access");
    }

    public Optional<TokenClaims> verifyRefreshToken(String token) {
        return verifyTypedToken(token, "refresh");
    }

    private Optional<TokenClaims> verifyTypedToken(String token, String expectedType) {
        if (token == null || token.isBlank()) return Optional.empty();
        try {
            String[] parts = token.trim().split("\\.");
            if (parts.length != 2) return Optional.empty();
            String expectedSig = hmacSha256Url(parts[0]);
            if (!MessageDigest.isEqual(
                    expectedSig.getBytes(StandardCharsets.UTF_8),
                    parts[1].getBytes(StandardCharsets.UTF_8))) {
                return Optional.empty();
            }
            byte[] raw = Base64.getUrlDecoder().decode(parts[0]);
            JsonNode node = objectMapper.readTree(raw);
            long exp = node.path("exp").asLong(0);
            if (exp <= Instant.now().getEpochSecond()) return Optional.empty();
            String type = node.path("type").asText("access");
            if (!expectedType.equals(type)) return Optional.empty();
            Instant issuedAt = null;
            String iatIso = node.path("iat_iso").asText("");
            if (!iatIso.isBlank()) {
                issuedAt = Instant.parse(iatIso);
            } else if (node.has("iat")) {
                issuedAt = Instant.ofEpochSecond(node.path("iat").asLong(0));
            }
            Long tokenVersion = (node.has("tv") && !node.get("tv").isNull())
                    ? node.path("tv").asLong()
                    : null;
            return Optional.of(new TokenClaims(
                    node.path("uid").asText(),
                    node.path("username").asText(),
                    node.path("display_name").asText(),
                    node.path("role").asText(),
                    issuedAt,
                    tokenVersion
            ));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public String signCanonical(Object payload) {
        try {
            String canonical = toCanonicalJson(objectMapper.valueToTree(payload));
            Signature sig = Signature.getInstance("Ed25519");
            sig.initSign(edPrivateKey);
            sig.update(canonical.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(sig.sign());
        } catch (Exception e) {
            throw new IllegalStateException("Ed25519 signing failed", e);
        }
    }

    public boolean verifyCanonical(Object payload, String signatureB64) {
        try {
            String canonical = toCanonicalJson(objectMapper.valueToTree(payload));
            Signature sig = Signature.getInstance("Ed25519");
            sig.initVerify(edPublicKey);
            sig.update(canonical.getBytes(StandardCharsets.UTF_8));
            return sig.verify(Base64.getDecoder().decode(signatureB64));
        } catch (Exception e) {
            return false;
        }
    }

    public String toCanonicalJson(JsonNode node) {
        try {
            if (node == null || node.isNull()) return "null";
            if (node.isObject()) {
                TreeMap<String, JsonNode> sorted = new TreeMap<>();
                node.fields().forEachRemaining(e -> sorted.put(e.getKey(), e.getValue()));
                StringBuilder sb = new StringBuilder("{");
                boolean first = true;
                for (Map.Entry<String, JsonNode> entry : sorted.entrySet()) {
                    if (!first) sb.append(',');
                    first = false;
                    sb.append(objectMapper.writeValueAsString(entry.getKey()))
                      .append(':')
                      .append(toCanonicalJson(entry.getValue()));
                }
                sb.append('}');
                return sb.toString();
            }
            if (node.isArray()) {
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < node.size(); i++) {
                    if (i > 0) sb.append(',');
                    sb.append(toCanonicalJson(node.get(i)));
                }
                sb.append(']');
                return sb.toString();
            }
            return objectMapper.writeValueAsString(node);
        } catch (Exception e) {
            throw new IllegalStateException("Canonical JSON serialization failed", e);
        }
    }

    private byte[] pbkdf2(String password, byte[] salt, int iterations) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, iterations, 256);
        SecretKeyFactory skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        return skf.generateSecret(spec).getEncoded();
    }

    private String hmacSha256Url(String data) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(tokenSecret, "HmacSHA256"));
        byte[] out = mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
        return Base64.getUrlEncoder().withoutPadding().encodeToString(out);
    }

    private static String toPem(String type, byte[] der) {
        String b64 = Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8)).encodeToString(der);
        return "-----BEGIN " + type + "-----\n" + b64 + "\n-----END " + type + "-----\n";
    }

    private static PrivateKey loadPrivateKeyPem(String pem) throws Exception {
        String clean = pem.replaceAll("-----BEGIN [^-]+-----", "")
                .replaceAll("-----END [^-]+-----", "")
                .replaceAll("\\s+", "");
        byte[] der = Base64.getDecoder().decode(clean);
        return KeyFactory.getInstance("Ed25519").generatePrivate(new PKCS8EncodedKeySpec(der));
    }

    private static PublicKey loadPublicKeyPem(String pem) throws Exception {
        String clean = pem.replaceAll("-----BEGIN [^-]+-----", "")
                .replaceAll("-----END [^-]+-----", "")
                .replaceAll("\\s+", "");
        byte[] der = Base64.getDecoder().decode(clean);
        return KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(der));
    }

    public record TokenClaims(
            String uid,
            String username,
            String displayName,
            String role,
            Instant issuedAt,
            Long tokenVersion
    ) {
        public TokenClaims(String uid, String username, String displayName, String role) {
            this(uid, username, displayName, role, null, null);
        }

        public TokenClaims(String uid, String username, String displayName, String role, Instant issuedAt) {
            this(uid, username, displayName, role, issuedAt, null);
        }
    }
}
