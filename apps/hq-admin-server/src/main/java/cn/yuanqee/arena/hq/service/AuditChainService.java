package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.entity.AuditLog;
import cn.yuanqee.arena.hq.repository.AuditLogRepository;
import cn.yuanqee.arena.hq.util.StringSupport;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;

/**
 * Append-only SHA-256 hash-chained audit logging using a database row lock (hq_audit_chain_head)
 * for strict multi-replica ordering without JVM-level synchronized pinning on virtual threads.
 */
@Service
public class AuditChainService {

    private static final String AUDIT_GENESIS_HASH = "0000000000000000000000000000000000000000000000000000000000000000";
    public static final int DEFAULT_EXPORT_MAX_ROWS = 50_000;

    private final AuditLogRepository auditRepo;
    private final JdbcTemplate jdbcTemplate;

    @PersistenceContext
    private EntityManager entityManager;

    public AuditChainService(AuditLogRepository auditRepo, JdbcTemplate jdbcTemplate) {
        this.auditRepo = auditRepo;
        this.jdbcTemplate = jdbcTemplate;
    }

    public String nowIso() {
        return Instant.now().toString();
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
     * Clears the JPA persistence context between 500-row batches so arbitrarily large audit logs never OOM.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> verifyAuditChain() {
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

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("intact", intact);
        out.put("algorithm", "SHA-256 Hash Chain (Keyset Streamed)");
        out.put("total_logs", totalLogs);
        out.put("chained_logs", chainedTotal);
        out.put("verified_logs", verifiedCount);
        out.put("legacy_unhashed_logs", legacyUnhashed);
        out.put("latest_seq", latestSeq);
        out.put("latest_hash", latestHash);
        out.put("broken_at_seq", brokenAtSeq);
        out.put("broken_log_id", brokenLogId);
        out.put("broken_reason", brokenReason);
        out.put("verified_at", nowIso());
        return out;
    }

    public Map<String, Object> listAuditLogs(String orgId, String q, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(300, size));
        String kw = q != null ? q.trim().toLowerCase() : "";

        if (kw.isEmpty()) {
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
                .filter(l -> (l.getSchoolName() != null && l.getSchoolName().toLowerCase().contains(kw))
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

    @Transactional(readOnly = true)
    public void writeAuditLogsCsv(OutputStream out, int maxRows) throws IOException {
        int safeLimit = Math.max(1, Math.min(DEFAULT_EXPORT_MAX_ROWS, maxRows));
        BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(out, StandardCharsets.UTF_8), 8192);
        writer.write("\uFEFF日志编号,时间,所属单位,操作人,角色,动作,详情\r\n");

        int written = 0;
        int pageNum = 0;
        final int pageSize = 500;
        while (written < safeLimit) {
            Page<AuditLog> page = auditRepo.findAllByOrderByCreatedAtDesc(PageRequest.of(pageNum, pageSize));
            if (page.isEmpty()) {
                break;
            }
            for (AuditLog l : page.getContent()) {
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
            if (entityManager != null) {
                entityManager.clear();
            }
            if (!page.hasNext()) {
                break;
            }
            pageNum++;
        }
        writer.flush();
    }

    @Transactional(readOnly = true)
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
