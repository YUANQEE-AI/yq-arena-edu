package cn.yuanqee.arena.hq.tenant;

/**
 * Marker interface for JPA entities that belong to a single tenant (`tenant_id` column).
 */
public interface TenantScopedEntity {
    String getTenantId();
    void setTenantId(String tenantId);
}
