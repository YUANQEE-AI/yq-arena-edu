package cn.yuanqee.arena.hq.tenant;

import jakarta.persistence.PrePersist;

/**
 * Automatically stamps `tenant_id` on any new TenantScopedEntity from TenantContext.currentWriteTenantId()
 * if not already explicitly assigned.
 */
public class TenantEntityListener {

    @PrePersist
    public void ensureTenantId(Object entity) {
        if (entity instanceof TenantScopedEntity scoped) {
            if (scoped.getTenantId() == null || scoped.getTenantId().isBlank()) {
                scoped.setTenantId(TenantContext.currentWriteTenantId());
            }
        }
    }
}
