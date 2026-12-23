package cn.yuanqee.arena.hq.util;

import org.springframework.http.ContentDisposition;

import java.nio.charset.StandardCharsets;

/**
 * Shared null-safe string, CSV formula-injection neutralization, and RFC 5987 Content-Disposition helpers.
 */
public final class StringSupport {

    private StringSupport() {}

    public static String trimToEmpty(String s) {
        return s == null ? "" : s.trim();
    }

    /**
     * Escapes CSV cell and neutralizes spreadsheet formula injection (=, +, -, @, TAB, CR)
     * for non-numeric string values.
     */
    public static String csvCell(Object o) {
        if (o == null) return "";
        String s = String.valueOf(o);
        if (!(o instanceof Number) && !s.isEmpty()) {
            char c = s.charAt(0);
            if (c == '=' || c == '+' || c == '-' || c == '@' || c == '\t' || c == '\r') {
                s = "'" + s;
            }
        }
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    /**
     * Builds an RFC 5987 UTF-8 safe attachment Content-Disposition header preventing CRLF/header injection.
     */
    public static String attachmentDisposition(String rawFilename) {
        String safe = (rawFilename == null || rawFilename.isBlank()) ? "download.bin" : rawFilename;
        safe = safe.replaceAll("[\\r\\n\\\\/\"\\u0000-\\u001F]", "_").trim();
        if (safe.isEmpty()) safe = "download.bin";
        return ContentDisposition.attachment()
                .filename(safe, StandardCharsets.UTF_8)
                .build()
                .toString();
    }
}
