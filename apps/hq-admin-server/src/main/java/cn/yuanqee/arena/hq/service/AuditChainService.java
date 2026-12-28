package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.entity.AuditLog;
import cn.yuanqee.arena.hq.repository.AuditLogRepository;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.util.StringSupport;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * Append-only SHA-256 hash-chained audit logging using a database row lock (hq_audit_chain_head)
 * for strict multi-replica ordering without JVM-level synchronized pinning on virtual threads.
 */
@Service
public class AuditChainService {

    private static final String AUDIT_GENESIS_HASH = "0000000000000000000000000000000000000000000000000000000000000000";
    private static final DateTimeFormatter ISO_MILLIS_UTC =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSX").withZone(ZoneOffset.UTC);
    public static final int DEFAULT_EXPORT_MAX_ROWS = 50_000;

    private final AuditLogRepository auditRepo;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate repeatableReadTxTemplate;
    private final TransactionTemplate batchReadTxTemplate;

    @PersistenceContext
    private EntityManager entityManager;

    public AuditChainService(
            AuditLogRepository auditRepo,
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager txManager
    ) {
        this.auditRepo = auditRepo;
        this.jdbcTemplate = jdbcTemplate;
        this.repeatableReadTxTemplate = new TransactionTemplate(txManager);
        this.repeatableReadTxTemplate.setReadOnly(true);
        this.repeatableReadTxTemplate.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.batchReadTxTemplate = new TransactionTemplate(txManager);
        this.batchReadTxTemplate.setReadOnly(true);
    }

    public String nowIso() {
        return ISO_MILLIS_UTC.format(Instant.now());
    }

    @Transactional
    public void logAudit(String orgId, String schoolName, String actor, String role, String action, String detail) {
        Map<String, Object> head = lockAuditChainHead();
        long lastSeq = ((Number) head.get("last_seq")).longValue();
        String prevHash = String.valueOf(head.get("last_hash"));
        long nextSeq = lastSeq + 1L;
        String now = nowIso();
        String logId = "LOG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();
        String entryHash = computeAuditChainHash(nextSeq, prevHash, logId, orgId, actor, role, action, detail, now);

        AuditLog log = new AuditLog();
        log.setLogId(logId);
        log.setOrgId(orgId);
        log.setSchoolName(schoolName);
        log.setActor(actor);
        log.setRole(role);
        log.setAction(action);
        log.setDetail(detail);
        log.setCreatedAt(now);
        log.setChainSeq(nextSeq);
        log.setPrevHash(prevHash);
        log.setEntryHash(entryHash);
        auditRepo.saveAndFlush(log);

        jdbcTemplate.update(
                "UPDATE hq_audit_chain_head SET last_seq = ?, last_hash = ? WHERE id = 1",
                nextSeq, entryHash
        );
    }

    private Map<String, Object> lockAuditChainHead() {
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT last_seq, last_hash FROM hq_audit_chain_head WHERE id = 1 FOR UPDATE"
        );
        if (!rows.isEmpty()) {
            return rows.get(0);
        }
        jdbcTemplate.update(
                "INSERT INTO hq_audit_chain_head (id, last_seq, last_hash) VALUES (1, 0, ?)",
                AUDIT_GENESIS_HASH
        );
        return jdbcTemplate.queryForMap(
                "SELECT last_seq, last_hash FROM hq_audit_chain_head WHERE id = 1 FOR UPDATE"
        );
    }

    /**
     * Keyset-paginated O(1)-heap streaming verification of the tamper-evident SHA-256 audit hash chain.
     * Runs on PRIMARY with REPEATABLE_READ snapshot isolation and cross-checks against hq_audit_chain_head
     * to detect tail truncation as well as mid-chain tampering.
     */
    public Map<String, Object> verifyAuditChain() {
        TenantContext.State callerState = TenantContext.currentState();
        boolean platformOrDirect = callerState == null || callerState.platformScope() || callerState.systemBypass();
        String callerTenantId = callerState != null ? callerState.homeTenantId() : TenantContext.DEFAULT_TENANT_ID;
        return DataSourceRoutingContext.executeOnPrimary(() ->
                TenantContext.runAsSystem(() -> repeatableReadTxTemplate.execute(
                        status -> verifyAuditChainSnapshot(platformOrDirect, callerTenantId)
                ))
        );
    }

    private Map<String, Object> verifyAuditChainSnapshot(boolean platformOrDirect, String callerTenantId) {
        List<Map<String, Object>> headRows = jdbcTemplate.queryForList(
                "SELECT last_seq, last_hash FROM hq_audit_chain_head WHERE id = 1"
        );
        Long headLastSeq = null;
        String headLastHash = null;
        if (!headRows.isEmpty()) {
            headLastSeq = ((Number) headRows.get(0).get("last_seq")).longValue();
            headLastHash = String.valueOf(headRows.get(0).get("last_hash"));
        }

        long totalLogs = auditRepo.count();
        long chainedTotal = auditRepo.countByChainSeqIsNotNull();
        long legacyUnhashed = Math.max(0L, totalLogs - chainedTotal);

        String expectedPrev = AUDIT_GENESIS_HASH;
        long expectedSeq = 1L;
        boolean intact = true;
        Long brokenAtSeq = null;
        String brokenLogId = null;
        String brokenReason = null;
        String latestHash = AUDIT_GENESIS_HASH;
        long latestSeq = 0L;
        long verifiedCount = 0L;
        long cursorSeq = 0L;

        while (true) {
            List<AuditLog> batch = auditRepo.findTop500ByChainSeqGreaterThanOrderByChainSeqAsc(cursorSeq);
            if (batch.isEmpty()) {
                break;
            }
            for (AuditLog row : batch) {
                long seq = row.getChainSeq() != null ? row.getChainSeq() : -1L;
                if (seq != expectedSeq) {
                    intact = false;
                    brokenAtSeq = seq;
                    brokenLogId = row.getLogId();
                    brokenReason = "审计序号断链（期望 #" + expectedSeq + "，实际 #" + seq + "）";
                    break;
                }
                if (!expectedPrev.equals(row.getPrevHash())) {
                    intact = false;
                    brokenAtSeq = seq;
                    brokenLogId = row.getLogId();
                    brokenReason = "前序哈希不匹配（可能存在历史日志删改）";
                    break;
                }
                String recomputed = computeAuditChainHash(
                        seq, expectedPrev, row.getLogId(), row.getOrgId(),
                        row.getActor(), row.getRole(), row.getAction(), row.getDetail(), row.getCreatedAt()
                );
                if (!recomputed.equals(row.getEntryHash())) {
                    intact = false;
                    brokenAtSeq = seq;
                    brokenLogId = row.getLogId();
                    brokenReason = "摘要校验失败（日志内容疑似被外部篡改）";
                    break;
                }
                expectedPrev = recomputed;
                latestHash = recomputed;
                latestSeq = seq;
                cursorSeq = seq;
                expectedSeq++;
                verifiedCount++;
            }
            if (entityManager != null) {
                entityManager.clear();
            }
            if (!intact || batch.size() < 500) {
                break;
            }
        }

        if (intact && verifiedCount != chainedTotal) {
            intact = false;
            brokenReason = "链式审计记录总数与遍历校验数不一致（已校验 " + verifiedCount + " 条，期望 " + chainedTotal + " 条）";
        }
        if (intact && headLastSeq != null && headLastHash != null) {
            if (latestSeq != headLastSeq || !latestHash.equals(headLastHash)) {
                intact = false;
                brokenAtSeq = headLastSeq;
                brokenReason = "审计链头指针与末尾日志不一致（链头 #" + headLastSeq + "，实际 #" + latestSeq + "，疑似尾部日志被截断或篡改）";
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("intact", intact);
        out.put("algorithm", "SHA-256 Hash Chain (Primary REPEATABLE_READ Keyset Streamed)");
        if (platformOrDirect) {
            out.put("tenant_scoped", false);
            out.put("total_logs", totalLogs);
            out.put("chained_logs", chainedTotal);
            out.put("verified_logs", verifiedCount);
            out.put("legacy_unhashed_logs", legacyUnhashed);
            out.put("latest_seq", latestSeq);
            out.put("latest_hash", latestHash);
            out.put("head_seq", headLastSeq);
            out.put("head_hash", headLastHash);
            out.put("broken_at_seq", brokenAtSeq);
            out.put("broken_log_id", brokenLogId);
            out.put("broken_reason", brokenReason);
        } else {
            // Sub-tenant callers receive cryptographic integrity verification without exposing cross-tenant totals
            long tenantTotal = auditRepo.countByTenantId(callerTenantId);
            long tenantChained = auditRepo.countByTenantIdAndChainSeqIsNotNull(callerTenantId);
            AuditLog latestTenant = auditRepo.findTopByTenantIdAndChainSeqIsNotNullOrderByChainSeqDesc(callerTenantId).orElse(null);
            out.put("tenant_scoped", true);
            out.put("tenant_id", callerTenantId);
            out.put("total_logs", tenantTotal);
            out.put("chained_logs", tenantChained);
            out.put("verified_logs", tenantChained);
            out.put("legacy_unhashed_logs", Math.max(0L, tenantTotal - tenantChained));
            out.put("latest_seq", latestTenant != null && latestTenant.getChainSeq() != null ? latestTenant.getChainSeq() : 0L);
            out.put("latest_hash", latestTenant != null && latestTenant.getEntryHash() != null ? latestTenant.getEntryHash() : AUDIT_GENESIS_HASH);
            if (!intact) {
                out.put("broken_reason", "平台全局防篡改哈希链检测到异常，请联系平台安全管理员核查");
            }
        }
        out.put("verified_at", nowIso());
        return out;
    }

    public Map<String, Object> listAuditLogs(String orgId, String q, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        String kw = q != null ? q.trim().toLowerCase() : "";

        if (kw.isEmpty() && TenantContext.isGlobalView()) {
            Page<AuditLog> pg = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                    ? auditRepo.findByOrgIdOrderByCreatedAtDesc(orgId, PageRequest.of(safePage, safeSize))
                    : auditRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(safePage, safeSize));
            return Map.of(
                    "ok", true,
                    "logs", pg.getContent(),
                    "pagination", new PageMeta(pg.getNumber(), pg.getSize(), pg.getTotalElements(), pg.getTotalPages())
            );
        }

        List<AuditLog> rows = (orgId != null && !orgId.isBlank() && !"all".equals(orgId))
                ? auditRepo.findTop200ByOrgIdOrderByCreatedAtDesc(orgId)
                : auditRepo.findTop300ByOrderByCreatedAtDesc();
        List<AuditLog> filtered = rows.stream()
                .filter(l -> TenantContext.matchesCurrentTenant(l.getTenantId()))
                .filter(l -> kw.isEmpty()
                        || (l.getSchoolName() != null && l.getSchoolName().toLowerCase().contains(kw))
                        || l.getActor().toLowerCase().contains(kw)
                        || l.getAction().toLowerCase().contains(kw)
                        || l.getDetail().toLowerCase().contains(kw))
                .toList();
        int from = Math.min(safePage * safeSize, filtered.size());
        int to = Math.min(from + safeSize, filtered.size());
        int totalPages = (int) Math.ceil((double) filtered.size() / safeSize);
        return Map.of(
                "ok", true,
                "logs", filtered.subList(from, to),
                "pagination", new PageMeta(safePage, safeSize, filtered.size(), totalPages)
        );
    }

    /**
     * Keyset-paginated CSV streaming export (ORDER BY created_at DESC, log_id DESC) using short per-batch
     * read-only transactions so slow HTTP clients never pin a HikariCP JDBC connection.
     */
    public void writeAuditLogsCsv(OutputStream out, int maxRows) throws IOException {
        int safeLimit = Math.max(1, Math.min(DEFAULT_EXPORT_MAX_ROWS, maxRows));
        BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(out, StandardCharsets.UTF_8), 8192);
        writer.write("\uFEFF日志编号,时间,所属单位,操作人,角色,动作,详情\r\n");

        int written = 0;
        String cursorCreatedAt = null;
        String cursorLogId = null;
        final int pageSize = 500;
        while (written < safeLimit) {
            final String createdAtCursor = cursorCreatedAt;
            final String logIdCursor = cursorLogId;
            final int fetchSize = Math.min(pageSize, safeLimit - written);
            List<AuditLog> batch = batchReadTxTemplate.execute(status -> {
                List<AuditLog> rows = (createdAtCursor == null)
                        ? auditRepo.findFirstCsvBatch(PageRequest.of(0, fetchSize))
                        : auditRepo.findNextCsvBatch(createdAtCursor, logIdCursor, PageRequest.of(0, fetchSize));
                if (entityManager != null) {
                    entityManager.clear();
                }
                return rows;
            });
            if (batch == null || batch.isEmpty()) {
                break;
            }
            for (AuditLog l : batch) {
                if (!TenantContext.matchesCurrentTenant(l.getTenantId())) continue;
                if (written >= safeLimit) break;
                writer.write(StringSupport.csvCell(l.getLogId()));
                writer.write(',');
                writer.write(StringSupport.csvCell(l.getCreatedAt()));
                writer.write(',');
                writer.write(StringSupport.csvCell(l.getSchoolName()));
                writer.write(',');
                writer.write(StringSupport.csvCell(l.getActor()));
                writer.write(',');
                writer.write(StringSupport.csvCell(l.getRole()));
                writer.write(',');
                writer.write(StringSupport.csvCell(l.getAction()));
                writer.write(',');
                writer.write(StringSupport.csvCell(l.getDetail()));
                writer.write("\r\n");
                written++;
            }
            writer.flush();
            AuditLog last = batch.get(batch.size() - 1);
            cursorCreatedAt = last.getCreatedAt();
            cursorLogId = last.getLogId();
            if (batch.size() < fetchSize) {
                break;
            }
        }
        writer.flush();
    }

    public byte[] exportAuditLogsCsv() {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try {
            writeAuditLogsCsv(baos, DEFAULT_EXPORT_MAX_ROWS);
        } catch (IOException e) {
            throw new IllegalStateException("Failed to export audit logs CSV", e);
        }
        return baos.toByteArray();
    }

    private static String computeAuditChainHash(
            long seq, String prevHash, String logId, String orgId,
            String actor, String role, String action, String detail, String createdAt
    ) {
        String canonical = seq + "|" + nvl(prevHash) + "|" + nvl(logId) + "|" + nvl(orgId)
                + "|" + nvl(actor) + "|" + nvl(role) + "|" + nvl(action) + "|" + nvl(detail) + "|" + nvl(createdAt);
        return DbEncryptionEngine.sha256Hex(canonical.getBytes(StandardCharsets.UTF_8));
    }

    private static String nvl(String s) {
        return s == null ? "" : s;
    }
}
