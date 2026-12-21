package cn.yuanqee.arena.hq.analytics;

import cn.yuanqee.arena.hq.entity.AuditLog;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.MeterLedgerEntry;
import cn.yuanqee.arena.hq.entity.Organization;
import jakarta.persistence.criteria.Predicate;
import org.springframework.data.jpa.domain.Specification;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * Type-safe Spring Data JPA Specifications for dynamic multi-criteria filtering.
 * Operates on indexed structural/numeric/timestamp columns in PostgreSQL without requiring MyBatis.
 */
public final class HqSpecifications {

    private HqSpecifications() {}

    public static Specification<Organization> organizations(
            Collection<String> orgTypes,
            Collection<String> statuses,
            String networkStatus,
            String deviceAuthMode,
            String countryCode,
            Boolean cloudLocked,
            Integer minPointBalance,
            String createdFrom,
            String createdTo
    ) {
        return (root, query, cb) -> {
            List<Predicate> ps = new ArrayList<>();
            List<String> cleanTypes = cleanList(orgTypes);
            if (!cleanTypes.isEmpty()) {
                ps.add(root.get("orgType").in(cleanTypes));
            }
            List<String> cleanStatuses = cleanList(statuses);
            if (!cleanStatuses.isEmpty()) {
                ps.add(root.get("status").in(cleanStatuses));
            }
            if (hasText(networkStatus) && !"all".equalsIgnoreCase(networkStatus.trim())) {
                ps.add(cb.equal(root.get("networkStatus"), networkStatus.trim()));
            }
            if (hasText(deviceAuthMode) && !"all".equalsIgnoreCase(deviceAuthMode.trim())) {
                ps.add(cb.equal(root.get("deviceAuthMode"), deviceAuthMode.trim()));
            }
            if (hasText(countryCode) && !"all".equalsIgnoreCase(countryCode.trim())) {
                ps.add(cb.equal(root.get("countryCode"), countryCode.trim().toUpperCase()));
            }
            if (cloudLocked != null) {
                ps.add(cb.equal(root.get("cloudLocked"), cloudLocked));
            }
            if (minPointBalance != null && minPointBalance > 0) {
                ps.add(cb.greaterThanOrEqualTo(root.get("pointBalance"), minPointBalance));
            }
            if (hasText(createdFrom)) {
                ps.add(cb.greaterThanOrEqualTo(root.get("createdAt"), normalizeStartIso(createdFrom)));
            }
            if (hasText(createdTo)) {
                ps.add(cb.lessThanOrEqualTo(root.get("createdAt"), normalizeEndIso(createdTo)));
            }
            return cb.and(ps.toArray(Predicate[]::new));
        };
    }

    public static Specification<LicenseRecord> licenses(
            Collection<String> orgIds,
            Collection<String> licenseTypes,
            Collection<String> skus,
            Collection<String> statuses,
            Boolean currentOnly,
            Integer minSeats,
            Integer maxSeats,
            String issuedFrom,
            String issuedTo
    ) {
        return (root, query, cb) -> {
            List<Predicate> ps = new ArrayList<>();
            List<String> cleanOrgIds = cleanList(orgIds);
            if (!cleanOrgIds.isEmpty()) {
                ps.add(root.get("orgId").in(cleanOrgIds));
            }
            List<String> cleanTypes = cleanList(licenseTypes);
            if (!cleanTypes.isEmpty()) {
                ps.add(root.get("licenseType").in(cleanTypes));
            }
            List<String> cleanSkus = cleanList(skus);
            if (!cleanSkus.isEmpty()) {
                ps.add(root.get("sku").in(cleanSkus));
            }
            List<String> cleanStatuses = cleanList(statuses);
            if (!cleanStatuses.isEmpty()) {
                ps.add(root.get("status").in(cleanStatuses));
            }
            if (Boolean.TRUE.equals(currentOnly)) {
                ps.add(cb.isTrue(root.get("current")));
            }
            if (minSeats != null && minSeats > 0) {
                ps.add(cb.greaterThanOrEqualTo(root.get("studentSeats"), minSeats));
            }
            if (maxSeats != null && maxSeats > 0) {
                ps.add(cb.lessThanOrEqualTo(root.get("studentSeats"), maxSeats));
            }
            if (hasText(issuedFrom)) {
                ps.add(cb.greaterThanOrEqualTo(root.get("issuedAt"), normalizeStartIso(issuedFrom)));
            }
            if (hasText(issuedTo)) {
                ps.add(cb.lessThanOrEqualTo(root.get("issuedAt"), normalizeEndIso(issuedTo)));
            }
            return cb.and(ps.toArray(Predicate[]::new));
        };
    }

    public static Specification<AuditLog> auditLogs(
            Collection<String> orgIds,
            Collection<String> roles,
            Collection<String> actions,
            String createdFrom,
            String createdTo
    ) {
        return (root, query, cb) -> {
            List<Predicate> ps = new ArrayList<>();
            List<String> cleanOrgIds = cleanList(orgIds);
            if (!cleanOrgIds.isEmpty()) {
                ps.add(root.get("orgId").in(cleanOrgIds));
            }
            List<String> cleanRoles = cleanList(roles);
            if (!cleanRoles.isEmpty()) {
                ps.add(root.get("role").in(cleanRoles));
            }
            List<String> cleanActions = cleanList(actions);
            if (!cleanActions.isEmpty()) {
                ps.add(root.get("action").in(cleanActions));
            }
            if (hasText(createdFrom)) {
                ps.add(cb.greaterThanOrEqualTo(root.get("createdAt"), normalizeStartIso(createdFrom)));
            }
            if (hasText(createdTo)) {
                ps.add(cb.lessThanOrEqualTo(root.get("createdAt"), normalizeEndIso(createdTo)));
            }
            return cb.and(ps.toArray(Predicate[]::new));
        };
    }

    public static Specification<MeterLedgerEntry> meterLedger(
            Collection<String> orgIds,
            Collection<String> entryTypes,
            String createdFrom,
            String createdTo
    ) {
        return (root, query, cb) -> {
            List<Predicate> ps = new ArrayList<>();
            List<String> cleanOrgIds = cleanList(orgIds);
            if (!cleanOrgIds.isEmpty()) {
                ps.add(root.get("orgId").in(cleanOrgIds));
            }
            List<String> cleanTypes = cleanList(entryTypes);
            if (!cleanTypes.isEmpty()) {
                ps.add(root.get("entryType").in(cleanTypes));
            }
            if (hasText(createdFrom)) {
                ps.add(cb.greaterThanOrEqualTo(root.get("createdAt"), normalizeStartIso(createdFrom)));
            }
            if (hasText(createdTo)) {
                ps.add(cb.lessThanOrEqualTo(root.get("createdAt"), normalizeEndIso(createdTo)));
            }
            return cb.and(ps.toArray(Predicate[]::new));
        };
    }

    public static String normalizeStartIso(String raw) {
        String s = raw.trim();
        return s.length() == 10 ? s + "T00:00:00Z" : s;
    }

    public static String normalizeEndIso(String raw) {
        String s = raw.trim();
        return s.length() == 10 ? s + "T23:59:59.999Z" : s;
    }

    public static List<String> cleanList(Collection<String> input) {
        if (input == null || input.isEmpty()) return List.of();
        List<String> out = new ArrayList<>();
        for (String item : input) {
            if (item != null && !item.isBlank() && !"all".equalsIgnoreCase(item.trim())) {
                out.add(item.trim());
            }
        }
        return out;
    }

    public static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }
}
