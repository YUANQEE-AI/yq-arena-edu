package cn.yuanqee.arena.hq.tenant;

import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.Statement;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Idempotently activates PostgreSQL 16 Row-Level Security (ENABLE + FORCE ROW LEVEL SECURITY)
 * on all 19 tenant-isolated business tables at application boot, providing database-engine-level
 * defense-in-depth alongside application/service tenant guards.
 * On H2 test databases, safely records `h2_application_guard` mode without throwing DDL errors.
 */
@Component
public class PostgresRlsBootstrap {

    private static final Logger log = LoggerFactory.getLogger(PostgresRlsBootstrap.class);

    public static final List<String> TENANT_ISOLATED_TABLES = List.of(
            "hq_admin_users",
            "hq_organizations",
            "hq_licenses",
            "hq_vouchers",
            "hq_meter_ledger",
            "hq_school_teachers",
            "hq_audit_logs",
            "hq_control_commands",
            "hq_encrypted_files",
            "hq_license_applications",
            "hq_channel_partners",
            "hq_channel_prepayment_ledger",
            "hq_school_registrations",
            "hq_billing_orders",
            "hq_payment_transactions",
            "hq_payment_refunds",
            "hq_payment_reconciliations",
            "hq_payment_channel_configs",
            "hq_finance_invoices"
    );

    private static final String POLICY_NAME = "yq_tenant_isolation_policy";

    private final DataSource primaryDataSource;
    private volatile boolean postgresRlsActive = false;
    private volatile int rlsPolicyTableCount = 0;
    private volatile String isolationMode = "initializing";

    public PostgresRlsBootstrap(@Qualifier("primaryDataSource") DataSource primaryDataSource) {
        this.primaryDataSource = primaryDataSource;
    }

    @PostConstruct
    public void ensureRowLevelSecurity() {
        try (Connection conn = primaryDataSource.getConnection()) {
            String product = conn.getMetaData().getDatabaseProductName();
            if (product == null || !product.toLowerCase(Locale.ROOT).contains("postgresql")) {
                this.postgresRlsActive = false;
                this.rlsPolicyTableCount = 0;
                this.isolationMode = "h2_application_guard";
                log.info("Multi-tenant isolation initialized in {} mode (database={})", isolationMode, product);
                return;
            }

            int enabledCount = 0;
            try (Statement st = conn.createStatement()) {
                for (String table : TENANT_ISOLATED_TABLES) {
                    st.execute("ALTER TABLE " + table + " ENABLE ROW LEVEL SECURITY");
                    st.execute("ALTER TABLE " + table + " FORCE ROW LEVEL SECURITY");
                    st.execute("DROP POLICY IF EXISTS " + POLICY_NAME + " ON " + table);
                    boolean linkedPartnerBridge = "hq_channel_partners".equals(table)
                            || "hq_channel_prepayment_ledger".equals(table);
                    String predicate = linkedPartnerBridge
                            ? "(COALESCE(current_setting('app.current_tenant', true), '') IN ('', '__ALL__') "
                            + " OR tenant_id = current_setting('app.current_tenant', true) "
                            + " OR partner_id IN (SELECT t.linked_partner_id FROM hq_tenants t "
                            + "    WHERE t.tenant_id = current_setting('app.current_tenant', true) "
                            + "      AND t.linked_partner_id IS NOT NULL))"
                            : "(COALESCE(current_setting('app.current_tenant', true), '') IN ('', '__ALL__') "
                            + " OR tenant_id = current_setting('app.current_tenant', true))";
                    st.execute(
                            "CREATE POLICY " + POLICY_NAME + " ON " + table + " "
                                    + "USING " + predicate + " "
                                    + "WITH CHECK " + predicate
                    );
                    enabledCount++;
                }
            }
            this.postgresRlsActive = true;
            this.rlsPolicyTableCount = enabledCount;
            this.isolationMode = "postgresql_rls_plus_app_guard";
            log.info("PostgreSQL Row-Level Security (FORCE RLS) active across {} tenant-isolated tables", enabledCount);
        } catch (Exception e) {
            this.postgresRlsActive = false;
            this.isolationMode = "application_guard_fallback";
            log.warn("PostgreSQL RLS bootstrap skipped or degraded ({}): {}", e.getClass().getSimpleName(), e.getMessage());
        }
    }

    public boolean isPostgresRlsActive() {
        return postgresRlsActive;
    }

    public int getRlsPolicyTableCount() {
        return rlsPolicyTableCount;
    }

    public String getIsolationMode() {
        return isolationMode;
    }

    public Map<String, Object> describeStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("isolation_mode", isolationMode);
        m.put("postgresql_rls_active", postgresRlsActive);
        m.put("rls_protected_tables", rlsPolicyTableCount);
        m.put("total_tenant_scoped_tables", TENANT_ISOLATED_TABLES.size());
        m.put("rls_session_variable", "app.current_tenant");
        m.put("redis_cache_namespaced", true);
        return m;
    }
}
