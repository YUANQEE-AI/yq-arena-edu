package cn.yuanqee.arena.hq.tenant;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.datasource.AbstractDataSource;
import org.springframework.jdbc.datasource.ConnectionProxy;

import javax.sql.DataSource;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.Locale;

/**
 * Lightweight JDBC DataSource proxy that propagates TenantContext into PostgreSQL's session GUC
 * (`app.current_tenant`) on connection checkout and resets it to `''` before returning the connection
 * to HikariCP, enforcing PostgreSQL Row-Level Security (RLS) across all 19 tenant-isolated tables.
 * Automatically becomes a zero-overhead pass-through on non-PostgreSQL databases (such as H2 in tests).
 */
public final class TenantRlsDataSource extends AbstractDataSource {

    private static final Logger log = LoggerFactory.getLogger(TenantRlsDataSource.class);
    private static final String SET_TENANT_SQL = "SELECT set_config('app.current_tenant', ?, false)";

    private final DataSource delegate;
    private volatile Boolean isPostgres;

    public TenantRlsDataSource(DataSource delegate) {
        this.delegate = delegate;
    }

    @Override
    public Connection getConnection() throws SQLException {
        return attachTenantRls(delegate.getConnection());
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return attachTenantRls(delegate.getConnection(username, password));
    }

    private Connection attachTenantRls(Connection conn) throws SQLException {
        if (!detectPostgres(conn)) {
            return conn;
        }
        String rlsTenant = TenantContext.currentRlsSessionValue();
        applySessionTenant(conn, rlsTenant);

        InvocationHandler handler = (proxy, method, args) -> {
            String name = method.getName();
            if ("getTargetConnection".equals(name)) {
                return conn;
            }
            if ("equals".equals(name)) {
                return proxy == args[0];
            }
            if ("hashCode".equals(name)) {
                return System.identityHashCode(proxy);
            }
            if ("close".equals(name)) {
                try {
                    if (!conn.isClosed()) {
                        applySessionTenant(conn, "");
                    }
                } catch (Exception ex) {
                    log.debug("Failed to reset PostgreSQL app.current_tenant on close: {}", ex.getMessage());
                }
                conn.close();
                return null;
            }
            try {
                return method.invoke(conn, args);
            } catch (InvocationTargetException ite) {
                throw ite.getTargetException();
            }
        };
        return (Connection) Proxy.newProxyInstance(
                TenantRlsDataSource.class.getClassLoader(),
                new Class<?>[]{ConnectionProxy.class},
                handler
        );
    }

    private boolean detectPostgres(Connection conn) {
        Boolean cached = this.isPostgres;
        if (cached != null) return cached;
        try {
            String product = conn.getMetaData().getDatabaseProductName();
            boolean pg = product != null && product.toLowerCase(Locale.ROOT).contains("postgresql");
            this.isPostgres = pg;
            return pg;
        } catch (Exception e) {
            return false;
        }
    }

    private static void applySessionTenant(Connection conn, String tenantValue) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement(SET_TENANT_SQL)) {
            ps.setString(1, tenantValue != null ? tenantValue : "");
            ps.execute();
        }
    }
}
