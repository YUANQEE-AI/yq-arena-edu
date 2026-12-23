package cn.yuanqee.arena.hq.crypto;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;

/**
 * Enterprise multi-version database & file vault encryption engine.
 * Supports zero-downtime key rotation via active key (YQ_DB_ENCRYPTION_KEY + version)
 * and optional previous key (YQ_DB_ENCRYPTION_KEY_PREV) for transparent decryption during re-encryption.
 */
@Component
public class DbEncryptionEngine {

    public static final String CIPHER_PREFIX = "ENC:v1:";
    private static final String ENC_MARKER = "ENC:";
    private static final byte[] FILE_MAGIC = "YQEF01".getBytes(StandardCharsets.US_ASCII);
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final int KDF_ITERATIONS = 120_000;

    private static volatile DbEncryptionEngine activeInstance;

    private record DerivedKeySet(
            String version,
            SecretKeySpec fieldAesKey,
            SecretKeySpec fileAesKey,
            byte[] blindIndexKey,
            byte[] tokenHmacKey,
            String fingerprint
    ) {}

    private final DerivedKeySet activeKeys;
    private final List<DerivedKeySet> decryptionRing;
    private final byte[] dedicatedBlindIndexKey;
    private final SecureRandom secureRandom = new SecureRandom();

    public DbEncryptionEngine(String masterPassphrase, String prevPassphrase, String keyVersion) {
        this(masterPassphrase, prevPassphrase, keyVersion, "");
    }

    @Autowired
    public DbEncryptionEngine(
            @Value("${yq.hq.db-encryption-key:}") String masterPassphrase,
            @Value("${yq.hq.db-encryption-key-prev:}") String prevPassphrase,
            @Value("${yq.hq.db-encryption-key-version:v1}") String keyVersion,
            @Value("${yq.hq.db-blind-index-key:}") String dedicatedBlindIndexPassphrase
    ) {
        if (masterPassphrase == null || masterPassphrase.trim().length() < 8) {
            throw new IllegalStateException(
                    "YQ_DB_ENCRYPTION_KEY must be configured (min 8 chars) to enable non-plaintext PostgreSQL encryption"
            );
        }
        String normVer = (keyVersion == null || keyVersion.isBlank()) ? "v1" : keyVersion.trim();
        this.activeKeys = deriveKeySet(masterPassphrase.trim(), normVer);

        List<DerivedKeySet> ring = new ArrayList<>();
        ring.add(this.activeKeys);
        if (prevPassphrase != null && prevPassphrase.trim().length() >= 8
                && !prevPassphrase.trim().equals(masterPassphrase.trim())) {
            String prevVer = "v1".equals(normVer) ? "v0" : "v1";
            ring.add(deriveKeySet(prevPassphrase.trim(), prevVer));
        }
        this.decryptionRing = Collections.unmodifiableList(ring);
        this.dedicatedBlindIndexKey = (dedicatedBlindIndexPassphrase != null && dedicatedBlindIndexPassphrase.trim().length() >= 8)
                ? deriveSubkey(dedicatedBlindIndexPassphrase.trim(), "yq-hq-pg-dedicated-blind-index-hmac-v1")
                : null;
        if (activeInstance == null) {
            activeInstance = this;
        }
    }

    @PostConstruct
    void registerActiveSpringInstance() {
        activeInstance = this;
    }

    public static DbEncryptionEngine current() {
        DbEncryptionEngine inst = activeInstance;
        if (inst == null) {
            throw new IllegalStateException("DbEncryptionEngine has not been initialized yet");
        }
        return inst;
    }

    public String getActiveKeyVersion() {
        return activeKeys.version();
    }

    public boolean hasPreviousKey() {
        return decryptionRing.size() > 1;
    }

    public String encryptString(String plaintext) {
        if (plaintext == null) {
            return null;
        }
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            secureRandom.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, activeKeys.fieldAesKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(ct, 0, combined, iv.length, ct.length);
            return ENC_MARKER + activeKeys.version() + ":" + Base64.getEncoder().encodeToString(combined);
        } catch (Exception e) {
            throw new IllegalStateException("AES-256-GCM field encryption failed", e);
        }
    }

    public String decryptString(String stored) {
        if (stored == null) {
            return null;
        }
        if (!stored.startsWith(ENC_MARKER)) {
            throw new IllegalStateException("Unexpected non-encrypted database field value");
        }
        int secondColon = stored.indexOf(':', ENC_MARKER.length());
        if (secondColon <= ENC_MARKER.length()) {
            throw new IllegalStateException("Malformed encrypted field envelope");
        }
        String b64 = stored.substring(secondColon + 1);
        byte[] combined = Base64.getDecoder().decode(b64);
        if (combined.length < GCM_IV_BYTES + 16) {
            throw new IllegalStateException("Corrupted AES-256-GCM ciphertext");
        }
        byte[] iv = Arrays.copyOfRange(combined, 0, GCM_IV_BYTES);
        byte[] ct = Arrays.copyOfRange(combined, GCM_IV_BYTES, combined.length);

        Exception lastErr = null;
        for (DerivedKeySet ks : decryptionRing) {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, ks.fieldAesKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
                byte[] plain = cipher.doFinal(ct);
                return new String(plain, StandardCharsets.UTF_8);
            } catch (Exception e) {
                lastErr = e;
            }
        }
        throw new IllegalStateException("AES-256-GCM field decryption failed (wrong key or tampered ciphertext)", lastErr);
    }

    public byte[] encryptBytes(byte[] plaintext) {
        if (plaintext == null) {
            return null;
        }
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            secureRandom.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, activeKeys.fileAesKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] ct = cipher.doFinal(plaintext);
            byte[] out = new byte[FILE_MAGIC.length + iv.length + ct.length];
            System.arraycopy(FILE_MAGIC, 0, out, 0, FILE_MAGIC.length);
            System.arraycopy(iv, 0, out, FILE_MAGIC.length, iv.length);
            System.arraycopy(ct, 0, out, FILE_MAGIC.length + iv.length, ct.length);
            return out;
        } catch (Exception e) {
            throw new IllegalStateException("AES-256-GCM binary file encryption failed", e);
        }
    }

    public byte[] decryptBytes(byte[] blob) {
        if (blob == null) {
            return null;
        }
        if (blob.length < FILE_MAGIC.length + GCM_IV_BYTES + 16) {
            throw new IllegalStateException("Corrupted encrypted file blob");
        }
        byte[] header = Arrays.copyOfRange(blob, 0, FILE_MAGIC.length);
        if (!Arrays.equals(FILE_MAGIC, header)) {
            throw new IllegalStateException("Invalid encrypted file header magic");
        }
        byte[] iv = Arrays.copyOfRange(blob, FILE_MAGIC.length, FILE_MAGIC.length + GCM_IV_BYTES);
        byte[] ct = Arrays.copyOfRange(blob, FILE_MAGIC.length + GCM_IV_BYTES, blob.length);

        Exception lastErr = null;
        for (DerivedKeySet ks : decryptionRing) {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, ks.fileAesKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
                return cipher.doFinal(ct);
            } catch (Exception e) {
                lastErr = e;
            }
        }
        throw new IllegalStateException("AES-256-GCM binary file decryption failed (wrong key or tampered blob)", lastErr);
    }

    public String blindIndex(String domain, String value) {
        if (value == null) {
            return null;
        }
        byte[] key = dedicatedBlindIndexKey != null ? dedicatedBlindIndexKey : activeKeys.blindIndexKey();
        return computeBlindIndex(domain, value, key);
    }

    /**
     * Returns all valid blind-index candidates across active + previous key versions (and optional dedicated pepper),
     * preventing lookup/login lockouts during zero-downtime key rotation before full re-encryption completes.
     */
    public List<String> blindIndexCandidates(String domain, String value) {
        if (value == null) {
            return List.of();
        }
        LinkedHashSet<String> hashes = new LinkedHashSet<>();
        if (dedicatedBlindIndexKey != null) {
            hashes.add(computeBlindIndex(domain, value, dedicatedBlindIndexKey));
        }
        for (DerivedKeySet ks : decryptionRing) {
            hashes.add(computeBlindIndex(domain, value, ks.blindIndexKey()));
        }
        return new ArrayList<>(hashes);
    }

    /**
     * Decrypts a stored ciphertext using the key ring and re-encrypts it with the currently active key version.
     */
    public String reEncryptString(String storedCiphertext) {
        if (storedCiphertext == null) {
            return null;
        }
        String plain = decryptString(storedCiphertext);
        return encryptString(plain);
    }

    private static String computeBlindIndex(String domain, String value, byte[] hmacKey) {
        try {
            String normalized = domain + ":" + value.trim().toLowerCase();
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(hmacKey, "HmacSHA256"));
            byte[] digest = mac.doFinal(normalized.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("Blind index HMAC failed", e);
        }
    }

    public String generateDeviceSecret() {
        byte[] buf = new byte[24];
        secureRandom.nextBytes(buf);
        return "yqdev_" + HexFormat.of().formatHex(buf);
    }

    public String signDeviceHmac(String deviceSecret, String canonicalMessage) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(deviceSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(canonicalMessage.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Device HMAC computation failed", e);
        }
    }

    public boolean verifyDeviceHmac(String deviceSecret, String canonicalMessage, String providedHex) {
        if (deviceSecret == null || deviceSecret.isBlank() || providedHex == null || providedHex.isBlank()) {
            return false;
        }
        String expected = signDeviceHmac(deviceSecret, canonicalMessage);
        return MessageDigest.isEqual(
                expected.toLowerCase().getBytes(StandardCharsets.UTF_8),
                providedHex.trim().toLowerCase().getBytes(StandardCharsets.UTF_8)
        );
    }

    public byte[] getTokenHmacKeyBytes() {
        return Arrays.copyOf(activeKeys.tokenHmacKey(), activeKeys.tokenHmacKey().length);
    }

    public String getKeyFingerprint() {
        return activeKeys.fingerprint();
    }

    public static String sha256Hex(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(data));
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 failed", e);
        }
    }

    private static DerivedKeySet deriveKeySet(String passphrase, String version) {
        SecretKeySpec fieldKey = new SecretKeySpec(deriveSubkey(passphrase, "yq-hq-pg-field-aes256gcm-v1"), "AES");
        SecretKeySpec fileKey = new SecretKeySpec(deriveSubkey(passphrase, "yq-hq-pg-file-aes256gcm-v1"), "AES");
        byte[] blindKey = deriveSubkey(passphrase, "yq-hq-pg-blind-index-hmac-v1");
        byte[] tokKey = deriveSubkey(passphrase, "yq-hq-pg-bearer-token-hmac-v1");
        String fp = "SHA256:" + sha256Hex(fieldKey.getEncoded()).toUpperCase().substring(0, 12);
        return new DerivedKeySet(version, fieldKey, fileKey, blindKey, tokKey, fp);
    }

    private static byte[] deriveSubkey(String passphrase, String saltDomain) {
        try {
            PBEKeySpec spec = new PBEKeySpec(
                    passphrase.toCharArray(),
                    saltDomain.getBytes(StandardCharsets.UTF_8),
                    KDF_ITERATIONS,
                    256
            );
            SecretKeyFactory skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            return skf.generateSecret(spec).getEncoded();
        } catch (Exception e) {
            throw new IllegalStateException("PBKDF2 key derivation failed", e);
        }
    }
}
