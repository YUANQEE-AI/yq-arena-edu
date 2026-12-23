package cn.yuanqee.arena.hq.security;

import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Arrays;

/**
 * Pure JDK RFC 6238 / RFC 4226 TOTP Multi-Factor Authentication engine (HMAC-SHA1, 6 digits, 30s period).
 * Compatible with Google Authenticator, Microsoft Authenticator, DingTalk, 1Password, and Bitwarden.
 */
@Service
public class TotpService {

    private static final String BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    private static final int[] BASE32_LOOKUP = new int[128];
    private static final int TIME_STEP_SECONDS = 30;
    private static final int DIGITS = 6;
    private static final int MODULUS = 1_000_000;
    private static final SecureRandom RANDOM = new SecureRandom();

    static {
        Arrays.fill(BASE32_LOOKUP, -1);
        for (int i = 0; i < BASE32_ALPHABET.length(); i++) {
            BASE32_LOOKUP[BASE32_ALPHABET.charAt(i)] = i;
        }
    }

    public String generateSecret() {
        byte[] bytes = new byte[20]; // 160-bit secret per RFC 4226 recommendation
        RANDOM.nextBytes(bytes);
        return encodeBase32(bytes);
    }

    public String buildOtpAuthUri(String username, String base32Secret) {
        String issuer = "YQ Arena";
        String label = URLEncoder.encode(issuer + ":" + username, StandardCharsets.UTF_8).replace("+", "%20");
        String encIssuer = URLEncoder.encode(issuer, StandardCharsets.UTF_8).replace("+", "%20");
        return "otpauth://totp/" + label
                + "?secret=" + base32Secret
                + "&issuer=" + encIssuer
                + "&algorithm=SHA1&digits=" + DIGITS
                + "&period=" + TIME_STEP_SECONDS;
    }

    public boolean verifyCode(String base32Secret, String candidateCode) {
        return verifyCodeAndReturnStep(base32Secret, candidateCode, Instant.now().getEpochSecond()).isPresent();
    }

    public boolean verifyCodeAt(String base32Secret, String candidateCode, long epochSeconds) {
        return verifyCodeAndReturnStep(base32Secret, candidateCode, epochSeconds).isPresent();
    }

    public java.util.OptionalLong verifyCodeAndReturnStep(String base32Secret, String candidateCode) {
        return verifyCodeAndReturnStep(base32Secret, candidateCode, Instant.now().getEpochSecond());
    }

    public java.util.OptionalLong verifyCodeAndReturnStep(String base32Secret, String candidateCode, long epochSeconds) {
        if (base32Secret == null || base32Secret.isBlank() || candidateCode == null) {
            return java.util.OptionalLong.empty();
        }
        String clean = candidateCode.replaceAll("\\s+", "");
        if (!clean.matches("\\d{6}")) {
            return java.util.OptionalLong.empty();
        }
        byte[] candidateBytes = clean.getBytes(StandardCharsets.US_ASCII);
        long step = epochSeconds / TIME_STEP_SECONDS;
        // Allow ±1 step (±30s) clock skew tolerance and return matched step for replay protection
        for (long delta = -1; delta <= 1; delta++) {
            long candidateStep = step + delta;
            String expected = generateCodeForStep(base32Secret, candidateStep);
            if (MessageDigest.isEqual(candidateBytes, expected.getBytes(StandardCharsets.US_ASCII))) {
                return java.util.OptionalLong.of(candidateStep);
            }
        }
        return java.util.OptionalLong.empty();
    }

    public String generateCode(String base32Secret, long epochSeconds) {
        return generateCodeForStep(base32Secret, epochSeconds / TIME_STEP_SECONDS);
    }

    private String generateCodeForStep(String base32Secret, long step) {
        try {
            byte[] key = decodeBase32(base32Secret);
            byte[] data = ByteBuffer.allocate(8).putLong(step).array();
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(key, "HmacSHA1"));
            byte[] hmac = mac.doFinal(data);
            int offset = hmac[hmac.length - 1] & 0x0F;
            int binary = ((hmac[offset] & 0x7F) << 24)
                    | ((hmac[offset + 1] & 0xFF) << 16)
                    | ((hmac[offset + 2] & 0xFF) << 8)
                    | (hmac[offset + 3] & 0xFF);
            int otp = binary % MODULUS;
            return String.format("%06d", otp);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to compute TOTP code", e);
        }
    }

    static String encodeBase32(byte[] data) {
        StringBuilder out = new StringBuilder((data.length * 8 + 4) / 5);
        int buffer = 0;
        int bitsLeft = 0;
        for (byte b : data) {
            buffer = (buffer << 8) | (b & 0xFF);
            bitsLeft += 8;
            while (bitsLeft >= 5) {
                int index = (buffer >> (bitsLeft - 5)) & 0x1F;
                bitsLeft -= 5;
                out.append(BASE32_ALPHABET.charAt(index));
            }
        }
        if (bitsLeft > 0) {
            int index = (buffer << (5 - bitsLeft)) & 0x1F;
            out.append(BASE32_ALPHABET.charAt(index));
        }
        return out.toString();
    }

    static byte[] decodeBase32(String base32) {
        String s = base32.trim().replace("=", "").replace(" ", "").toUpperCase();
        byte[] out = new byte[(s.length() * 5) / 8];
        int buffer = 0;
        int bitsLeft = 0;
        int pos = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            int val = (c < BASE32_LOOKUP.length) ? BASE32_LOOKUP[c] : -1;
            if (val < 0) throw new IllegalArgumentException("Invalid Base32 char: " + c);
            buffer = (buffer << 5) | val;
            bitsLeft += 5;
            if (bitsLeft >= 8) {
                out[pos++] = (byte) ((buffer >> (bitsLeft - 8)) & 0xFF);
                bitsLeft -= 8;
            }
        }
        return Arrays.copyOf(out, pos);
    }
}
