package cn.yuanqee.arena.hq.tenant;

import java.util.Objects;
import java.util.function.Supplier;

/**
 * Thread-scoped multi-tenant execution context populated by BearerTokenAuthenticationFilter
 * (and by system/device/webhook handlers) and propagated down to PostgreSQL RLS via TenantRlsDataSource.
 */
public final class TenantContext {

    public static final String DEFAULT_TENANT_ID = "tenant_platform";
    public static final String GLOBAL_ALL_TENANTS = "__ALL__";
    public static final String HEADER_TENANT_ID = "X-Tenant-Id";

    public record State(
            String activeTenantId,
            String homeTenantId,
            boolean platformScope,
            boolean systemBypass
    ) {
        public boolean isGlobalView() {
            return systemBypass || GLOBAL_ALL_TENANTS.equals(activeTenantId);
        }

        public String writeTenantId() {
            if (activeTenantId == null || activeTenantId.isBlank() || GLOBAL_ALL_TENANTS.equals(activeTenantId)) {
                return (homeTenantId != null && !homeTenantId.isBlank()) ? homeTenantId : DEFAULT_TENANT_ID;
            }
            return activeTenantId;
        }
    }

    private static final ThreadLocal<State> HOLDER = new ThreadLocal<>();

    private TenantContext() {}

    public static void set(String activeTenantId, String homeTenantId, boolean platformScope) {
        String safeHome = (homeTenantId == null || homeTenantId.isBlank()) ? DEFAULT_TENANT_ID : homeTenantId.trim();
        String safeActive = (activeTenantId == null || activeTenantId.isBlank()) ? safeHome : activeTenantId.trim();
        HOLDER.set(new State(safeActive, safeHome, platformScope, false));
    }

    public static void clear() {
        HOLDER.remove();
    }

    public static State currentState() {
        return HOLDER.get();
    }

    /**
     * Returns the effective active tenant ID for reads ("__ALL__" if platform global view or system bypass).
     */
    public static String currentTenantId() {
        State s = HOLDER.get();
        if (s == null) return DEFAULT_TENANT_ID;
        return s.systemBypass() ? GLOBAL_ALL_TENANTS : s.activeTenantId();
    }

    /**
     * Returns a concrete tenant ID suitable for stamping newly persisted entities (never "__ALL__").
     */
    public static String currentWriteTenantId() {
        State s = HOLDER.get();
        return s == null ? DEFAULT_TENANT_ID : s.writeTenantId();
    }

    /**
     * Returns the value to pass into PostgreSQL `set_config('app.current_tenant', ?, false)`.
     * Returns empty string when unauthenticated/system/global so RLS allows system lookup or cross-tenant platform view.
     */
    public static String currentRlsSessionValue() {
        State s = HOLDER.get();
        if (s == null || s.isGlobalView()) {
            return "";
        }
        return s.activeTenantId();
    }

    public static boolean isGlobalView() {
        State s = HOLDER.get();
        return s != null && s.isGlobalView();
    }

    public static boolean isPlatformScope() {
        State s = HOLDER.get();
        return s != null && (s.platformScope() || s.systemBypass());
    }

    public static String currentHomeTenantId() {
        State s = HOLDER.get();
        return s == null ? DEFAULT_TENANT_ID : s.homeTenantId();
    }

    public static String currentCacheScopeKey() {
        State s = HOLDER.get();
        if (s == null) return DEFAULT_TENANT_ID;
        return s.isGlobalView() ? "all" : s.activeTenantId();
    }

    public static boolean matchesCurrentTenant(String rowTenantId) {
        State s = HOLDER.get();
        if (s == null || s.isGlobalView()) {
            return true;
        }
        String normalizedRow = (rowTenantId == null || rowTenantId.isBlank()) ? DEFAULT_TENANT_ID : rowTenantId;
        return Objects.equals(s.activeTenantId(), normalizedRow);
    }

    public static <T> T runInTenant(String tenantId, Supplier<T> action) {
        State prev = HOLDER.get();
        String safe = (tenantId == null || tenantId.isBlank()) ? DEFAULT_TENANT_ID : tenantId.trim();
        HOLDER.set(new State(safe, safe, prev != null && prev.platformScope(), false));
        try {
            return action.get();
        } finally {
            restore(prev);
        }
    }

    public static void runInTenant(String tenantId, Runnable action) {
        runInTenant(tenantId, () -> {
            action.run();
            return null;
        });
    }

    public static <T> T runAsSystem(Supplier<T> action) {
        State prev = HOLDER.get();
        HOLDER.set(new State(GLOBAL_ALL_TENANTS, DEFAULT_TENANT_ID, true, true));
        try {
            return action.get();
        } finally {
            restore(prev);
        }
    }

    public static void runAsSystem(Runnable action) {
        runAsSystem(() -> {
            action.run();
            return null;
        });
    }

    private static void restore(State prev) {
        if (prev == null) {
            HOLDER.remove();
        } else {
            HOLDER.set(prev);
        }
    }
}
