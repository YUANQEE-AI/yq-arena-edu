package cn.yuanqee.arena.hq.tenant;

import cn.yuanqee.arena.hq.billing.entity.ChannelPartner;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.tenant.entity.Tenant;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import org.springframework.stereotype.Component;

import java.util.Objects;
import java.util.Optional;

/**
 * Application-layer multi-tenant access & quota guard (Layer 1 defense alongside PostgreSQL FORCE RLS).
 */
@Component
public class TenantScopeGuard {

    private final TenantRepository tenantRepo;
    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final HqAdminUserRepository adminRepo;

    public TenantScopeGuard(
            TenantRepository tenantRepo,
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            HqAdminUserRepository adminRepo
    ) {
        this.tenantRepo = tenantRepo;
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.adminRepo = adminRepo;
    }

    public void assertAccess(TenantScopedEntity entity, String resourceLabel) {
        if (entity == null) return;
        assertAccess(entity.getTenantId(), resourceLabel);
    }

    public void assertAccess(String rowTenantId, String resourceLabel) {
        if (!TenantContext.matchesCurrentTenant(rowTenantId)) {
            throw new BusinessException(
                    ErrorCode.FORBIDDEN,
                    "跨租户越权访问被拦截：无权操作其他租户的" + (resourceLabel != null ? resourceLabel : "业务数据")
            );
        }
    }

    public void assertPlatformAdmin() {
        if (!TenantContext.isPlatformScope()) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "该操作仅限元企平台级超级管理员执行");
        }
    }

    public Optional<Tenant> findTenant(String tenantId) {
        String id = normalizeTenantId(tenantId);
        return tenantRepo.findById(id);
    }

    public Tenant requireTenant(String tenantId) {
        String id = normalizeTenantId(tenantId);
        return tenantRepo.findById(id)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "租户不存在：" + id));
    }

    public void assertTenantActive(String tenantId) {
        String id = normalizeTenantId(tenantId);
        if (TenantContext.DEFAULT_TENANT_ID.equals(id)) return;
        tenantRepo.findById(id).ifPresent(t -> {
            if (!"active".equalsIgnoreCase(t.getStatus())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "所属租户「" + t.getTenantName() + "」已被暂停服务，请联系平台管理员");
            }
        });
    }

    public void assertQuotaForNewOrg(String tenantId) {
        String id = normalizeTenantId(tenantId);
        Optional<Tenant> opt = tenantRepo.findById(id);
        if (opt.isEmpty()) return;
        Tenant t = opt.get();
        long currentOrgs = orgRepo.countByTenantId(id);
        if (currentOrgs >= t.getMaxOrgs()) {
            throw new BusinessException(
                    ErrorCode.CONFLICT,
                    "租户「" + t.getTenantName() + "」学校/单位数量已达配额上限（" + currentOrgs + "/" + t.getMaxOrgs() + "），请联系平台超管扩容"
            );
        }
    }

    public void assertQuotaForSeats(String tenantId, int deltaSeats) {
        if (deltaSeats <= 0) return;
        String id = normalizeTenantId(tenantId);
        Optional<Tenant> opt = tenantRepo.findById(id);
        if (opt.isEmpty()) return;
        Tenant t = opt.get();
        int usedSeats = licenseRepo.findByTenantIdAndCurrentTrueOrderByIssuedAtDesc(id).stream()
                .filter(l -> "active".equalsIgnoreCase(l.getStatus()))
                .mapToInt(LicenseRecord::getStudentSeats)
                .sum();
        if (usedSeats + deltaSeats > t.getMaxStudentSeats()) {
            throw new BusinessException(
                    ErrorCode.CONFLICT,
                    "租户「" + t.getTenantName() + "」授权学生席位总量将超出配额上限（当前 " + usedSeats
                            + " + 本次 " + deltaSeats + " > 上限 " + t.getMaxStudentSeats() + "），请联系平台超管扩容"
            );
        }
    }

    public void assertQuotaForNewAdmin(String tenantId) {
        String id = normalizeTenantId(tenantId);
        Optional<Tenant> opt = tenantRepo.findById(id);
        if (opt.isEmpty()) return;
        Tenant t = opt.get();
        long currentAdmins = adminRepo.countByTenantId(id);
        if (currentAdmins >= t.getMaxAdminUsers()) {
            throw new BusinessException(
                    ErrorCode.CONFLICT,
                    "租户「" + t.getTenantName() + "」管理员账号数量已达配额上限（" + currentAdmins + "/" + t.getMaxAdminUsers() + "）"
            );
        }
    }

    public boolean isCustomPaymentChannelsAllowed(String tenantId) {
        String id = normalizeTenantId(tenantId);
        if (TenantContext.DEFAULT_TENANT_ID.equals(id)) return true;
        return tenantRepo.findById(id).map(Tenant::isAllowCustomPaymentChannels).orElse(true);
    }

    public boolean isFallbackToPlatformPayment(String tenantId) {
        String id = normalizeTenantId(tenantId);
        if (TenantContext.DEFAULT_TENANT_ID.equals(id)) return false;
        return tenantRepo.findById(id).map(Tenant::isFallbackToPlatformPayment).orElse(true);
    }

    public boolean isTenantSuspendedOrArchived(String tenantId) {
        String id = normalizeTenantId(tenantId);
        if (TenantContext.DEFAULT_TENANT_ID.equals(id)) return false;
        return TenantContext.runAsSystem(() -> tenantRepo.findById(id)
                .map(t -> !"active".equalsIgnoreCase(t.getStatus()))
                .orElse(false));
    }

    public Optional<String> currentLinkedPartnerId() {
        TenantContext.State state = TenantContext.currentState();
        if (state == null || state.isGlobalView()) {
            return Optional.empty();
        }
        String tid = normalizeTenantId(state.activeTenantId());
        if (TenantContext.DEFAULT_TENANT_ID.equals(tid)) {
            return Optional.empty();
        }
        return TenantContext.runAsSystem(() -> tenantRepo.findById(tid)
                .map(Tenant::getLinkedPartnerId)
                .filter(id -> id != null && !id.isBlank())
                .map(String::trim));
    }

    /**
     * Checks whether the current tenant context is allowed to read/transact with the given ChannelPartner:
     * permitted if the partner belongs to the current tenant OR is explicitly bound as this tenant's `linked_partner_id`.
     */
    public boolean canUsePartnerInCurrentTenant(ChannelPartner partner) {
        if (partner == null) return false;
        if (TenantContext.matchesCurrentTenant(partner.getTenantId())) {
            return true;
        }
        return currentLinkedPartnerId()
                .map(lp -> lp.equals(partner.getPartnerId()))
                .orElse(false);
    }

    public static String normalizeTenantId(String tenantId) {
        if (tenantId == null || tenantId.isBlank() || TenantContext.GLOBAL_ALL_TENANTS.equals(tenantId)) {
            return TenantContext.DEFAULT_TENANT_ID;
        }
        return tenantId.trim();
    }

    public static boolean sameTenant(String a, String b) {
        return Objects.equals(normalizeTenantId(a), normalizeTenantId(b));
    }
}
