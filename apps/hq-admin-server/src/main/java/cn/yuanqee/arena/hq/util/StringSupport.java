package cn.yuanqee.arena.hq.util;

/**
 * Shared null-safe string and CSV formatting helpers.
 */
public final class StringSupport {

    private StringSupport() {}

    public static String trimToEmpty(String s) {
        return s == null ? "" : s.trim();
    }

    public static String csvCell(Object o) {
        if (o == null) return "";
        return "\"" + String.valueOf(o).replace("\"", "\"\"") + "\"";
    }
}
