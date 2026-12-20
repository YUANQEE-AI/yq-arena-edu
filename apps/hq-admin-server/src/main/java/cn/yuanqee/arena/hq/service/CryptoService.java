package cn.yuanqee.arena.hq.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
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
import java.time.Instant;
import java.util.*;

@Service
public class CryptoService {

    private final ObjectMapper objectMapper;
    private final Path keyDir;
    private final SecureRandom secureRandom = new SecureRandom();

    private PrivateKey edPrivateKey;
    private PublicKey edPublicKey;
    private String publicKeyPem;
    private byte[] tokenSecret;

    public CryptoService(
            ObjectMapper objectMapper,
            @Value("${yq.hq.key-dir:./data/keys}") String keyDirPath
    ) {
        this.objectMapper = objectMapper;
        this.keyDir = Path.of(keyDirPath).toAbsolutePath();
    }

    @PostConstruct
    public void init() throws Exception {
        Files.createDirectories(keyDir);
        Path privFile = keyDir.resolve("hq_ed25519_private.pem");
        Path pubFile = keyDir.resolve("hq_ed25519_public.pem");
        Path secretFile = keyDir.resolve("hq_token_secret.hex");

        if (Files.exists(privFile) && Files.exists(pubFile)) {
            this.edPrivateKey = loadPrivateKeyPem(Files.readString(privFile, StandardCharsets.UTF_8));
            String pubPem = Files.readString(pubFile, StandardCharsets.UTF_8);
            this.edPublicKey = loadPublicKeyPem(pubPem);
            this.publicKeyPem = pubPem;
        } else {
            KeyPairGenerator kpg = KeyPairGenerator.getInstance("Ed25519");
            KeyPair kp = kpg.generateKeyPair();
            this.edPrivateKey = kp.getPrivate();
            this.edPublicKey = kp.getPublic();
            String privPem = toPem("PRIVATE KEY", edPrivateKey.getEncoded());
            String pubPem = toPem("PUBLIC KEY", edPublicKey.getEncoded());
            Files.writeString(privFile, privPem, StandardCharsets.UTF_8);
            Files.writeString(pubFile, pubPem, StandardCharsets.UTF_8);
            this.publicKeyPem = pubPem;
        }

        if (Files.exists(secretFile)) {
            this.tokenSecret = HexFormat.of().parseHex(Files.readString(secretFile, StandardCharsets.UTF_8).trim());
        } else {
            byte[] buf = new byte[32];
            secureRandom.nextBytes(buf);
            Files.writeString(secretFile, HexFormat.of().formatHex(buf), StandardCharsets.UTF_8);
            this.tokenSecret = buf;
        }
    }

    public String getPublicKeyPem() {
        return publicKeyPem;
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
        try {
            long exp = Instant.now().plusSeconds(24 * 3600L).getEpochSecond();
            Map<String, Object> claims = new LinkedHashMap<>();
            claims.put("uid", uid);
            claims.put("username", username);
            claims.put("display_name", displayName);
            claims.put("role", role);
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
            return Optional.of(new TokenClaims(
                    node.path("uid").asText(),
                    node.path("username").asText(),
                    node.path("display_name").asText(),
                    node.path("role").asText()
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

    public record TokenClaims(String uid, String username, String displayName, String role) {}
}
