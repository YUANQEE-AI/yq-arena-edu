package cn.yuanqee.arena.hq.util;

import org.springframework.http.ContentDisposition;

import java.nio.charset.StandardCharsets;

/**
 * Shared null-safe string, CSV/Excel formula-injection neutralization, and RFC 5987 Content-Disposition helpers.
 */
public final class StringSupport {

    private StringSupport() {}

    public static String trimToEmpty(String s) {
        return s == null ? "" : s.trim();
    }

    /**
     * Escapes CSV cell and neutralizes spreadsheet formula injection (=, +, -, @, TAB, CR, LF,
     * including leading whitespace before a formula prefix) for non-numeric values.
     */
    public static String csvCell(Object o) {
        if (o == null) return "";
        String s = excelSafeText(o);
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    /**
     * Neutralizes spreadsheet formula injection (=, +, -, @, TAB, CR, LF, including after leading whitespace)
     * for Excel (.xlsx) text cells while preserving numeric values.
     */
    public static String excelSafeText(Object o) {
        if (o == null) return "";
        String s = String.valueOf(o);
        if (o instanceof Number || s.isEmpty()) {
            return s;
        }
        if (isFormulaTrigger(s)) {
            return "'" + s;
        }
        return s;
    }

    private static boolean isFormulaTrigger(String s) {
        if (s == null || s.isEmpty()) return false;
        char first = s.charAt(0);
        if (first == '=' || first == '+' || first == '-' || first == '@'
                || first == '\t' || first == '\r' || first == '\n') {
            return true;
        }
        int idx = 0;
        while (idx < s.length() && Character.isWhitespace(s.charAt(idx))) {
            idx++;
        }
        if (idx < s.length()) {
            char nonWs = s.charAt(idx);
            return nonWs == '=' || nonWs == '+' || nonWs == '-' || nonWs == '@';
        }
        return false;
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
