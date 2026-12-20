package cn.yuanqee.arena.hq.crypto;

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
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;

/**
 * Master database & file vault encryption engine.
 * Derives 4 independent 256-bit domain-separated subkeys from YQ_DB_ENCRYPTION_KEY via PBKDF2-HMAC-SHA256:
 *  - Field-level AES-256-GCM encryption for JPA columns (non-plaintext at rest in PostgreSQL)
 *  - Binary BYTEA AES-256-GCM encryption for stored keys & signed credential files
 *  - Keyed HMAC-SHA256 deterministic blind indexes for exact encrypted-column lookups
 *  - Stateless admin Bearer token HMAC-SHA256 signing key
 */
@Component
public class DbEncryptionEngine {

    public static final String CIPHER_PREFIX = "ENC:v1:";
    private static final byte[] FILE_MAGIC = "YQEF01".getBytes(StandardCharsets.US_ASCII);
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final int KDF_ITERATIONS = 120_000;

    private static volatile DbEncryptionEngine activeInstance;

    private final SecretKeySpec fieldAesKey;
    private final SecretKeySpec fileAesKey;
    private final byte[] blindIndexKey;
    private final byte[] tokenHmacKey;
    private final String keyFingerprint;
    private final SecureRandom secureRandom = new SecureRandom();

    public DbEncryptionEngine(@Value("${yq.hq.db-encryption-key:}") String masterPassphrase) {
        if (masterPassphrase == null || masterPassphrase.trim().length() < 8) {
            throw new IllegalStateException(
                    "YQ_DB_ENCRYPTION_KEY must be configured (min 8 chars) to enable non-plaintext PostgreSQL encryption"
            );
        }
        String keyMaterial = masterPassphrase.trim();
        this.fieldAesKey = new SecretKeySpec(deriveSubkey(keyMaterial, "yq-hq-pg-field-aes256gcm-v1"), "AES");
        this.fileAesKey = new SecretKeySpec(deriveSubkey(keyMaterial, "yq-hq-pg-file-aes256gcm-v1"), "AES");
        this.blindIndexKey = deriveSubkey(keyMaterial, "yq-hq-pg-blind-index-hmac-v1");
        this.tokenHmacKey = deriveSubkey(keyMaterial, "yq-hq-pg-bearer-token-hmac-v1");
        this.keyFingerprint = computeFingerprint(fieldAesKey.getEncoded());
        activeInstance = this;
    }

    public static DbEncryptionEngine current() {
        DbEncryptionEngine inst = activeInstance;
        if (inst == null) {
            throw new IllegalStateException("DbEncryptionEngine has not been initialized yet");
        }
        return inst;
    }

    public String encryptString(String plaintext) {
        if (plaintext == null) {
            return null;
        }
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            secureRandom.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, fieldAesKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(ct, 0, combined, iv.length, ct.length);
            return CIPHER_PREFIX + Base64.getEncoder().encodeToString(combined);
        } catch (Exception e) {
            throw new IllegalStateException("AES-256-GCM field encryption failed", e);
        }
    }

    public String decryptString(String stored) {
        if (stored == null) {
            return null;
        }
        if (!stored.startsWith(CIPHER_PREFIX)) {
            throw new IllegalStateException("Unexpected non-encrypted database field value");
        }
        try {
            byte[] combined = Base64.getDecoder().decode(stored.substring(CIPHER_PREFIX.length()));
            if (combined.length < GCM_IV_BYTES + 16) {
                throw new IllegalStateException("Corrupted AES-256-GCM ciphertext");
            }
            byte[] iv = Arrays.copyOfRange(combined, 0, GCM_IV_BYTES);
            byte[] ct = Arrays.copyOfRange(combined, GCM_IV_BYTES, combined.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, fieldAesKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plain = cipher.doFinal(ct);
            return new String(plain, StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new IllegalStateException("AES-256-GCM field decryption failed (wrong encryption key or tampered data)", e);
        }
    }

    public byte[] encryptBytes(byte[] plaintext) {
        if (plaintext == null) {
            return null;
        }
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            secureRandom.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, fileAesKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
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
        try {
            byte[] iv = Arrays.copyOfRange(blob, FILE_MAGIC.length, FILE_MAGIC.length + GCM_IV_BYTES);
            byte[] ct = Arrays.copyOfRange(blob, FILE_MAGIC.length + GCM_IV_BYTES, blob.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, fileAesKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            return cipher.doFinal(ct);
        } catch (Exception e) {
            throw new IllegalStateException("AES-256-GCM binary file decryption failed (wrong key or tampered blob)", e);
        }
    }

    /**
     * Keyed deterministic blind index for exact lookup on encrypted columns (case-insensitive trimmed).
     */
    public String blindIndex(String domain, String value) {
        if (value == null) {
            return null;
        }
        try {
            String normalized = domain + ":" + value.trim().toLowerCase();
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(blindIndexKey, "HmacSHA256"));
            byte[] digest = mac.doFinal(normalized.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("Blind index HMAC failed", e);
        }
    }

    public byte[] getTokenHmacKeyBytes() {
        return Arrays.copyOf(tokenHmacKey, tokenHmacKey.length);
    }

    public String getKeyFingerprint() {
        return keyFingerprint;
    }

    public static String sha256Hex(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(data));
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 failed", e);
        }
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

    private static String computeFingerprint(byte[] keyBytes) {
        String hex = sha256Hex(keyBytes).toUpperCase();
        return "SHA256:" + hex.substring(0, 12);
    }
}
