package cn.yuanqee.arena.hq.security;

import java.util.Set;

/**
 * 4-tier enterprise RBAC roles for HQ Multi-Unit Licensing & Cloud Control Center.
 */
public enum HqRole {
    SUPER_ADMIN("super_admin", "ROLE_SUPER_ADMIN", "超级管理员"),
    LICENSE_MANAGER("license_manager", "ROLE_LICENSE_MANAGER", "商务授权员"),
    OPS_OPERATOR("ops_operator", "ROLE_OPS_OPERATOR", "运维巡检员"),
    AUDITOR("auditor", "ROLE_AUDITOR", "只读审计员");

    private final String code;
    private final String authority;
    private final String label;

    HqRole(String code, String authority, String label) {
        this.code = code;
        this.authority = authority;
        this.label = label;
    }

    public String code() { return code; }
    public String authority() { return authority; }
    public String label() { return label; }

    public static HqRole fromCode(String raw) {
        if (raw == null || raw.isBlank()) return AUDITOR;
        String norm = raw.trim().toLowerCase();
        if ("hq_admin".equals(norm) || "super_admin".equals(norm)) return SUPER_ADMIN;
        if ("license_manager".equals(norm)) return LICENSE_MANAGER;
        if ("ops_operator".equals(norm)) return OPS_OPERATOR;
        if ("auditor".equals(norm)) return AUDITOR;
        return AUDITOR;
    }

    public static String normalizeCode(String raw) {
        return fromCode(raw).code();
    }

    public static String authorityOf(String raw) {
        return fromCode(raw).authority();
    }

    public static boolean isValidCode(String raw) {
        if (raw == null) return false;
        return Set.of("super_admin", "hq_admin", "license_manager", "ops_operator", "auditor")
                .contains(raw.trim().toLowerCase());
    }
}
