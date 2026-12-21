package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.entity.*;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.*;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class HqPlatformService {

    private static final Set<String> ALLOWED_COMMANDS = Set.of(
            "PUSH_LICENSE",
            "PUSH_PACK_SYNC",
            "SET_LOCKDOWN",
            "RELEASE_LOCKDOWN",
            "PUSH_ANNOUNCEMENT",
            "CLEAR_ANNOUNCEMENT",
            "FORCE_HEARTBEAT"
    );

    private static final String AUDIT_GENESIS_HASH = "0000000000000000000000000000000000000000000000000000000000000000";

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final PointVoucherRepository voucherRepo;
    private final MeterLedgerRepository ledgerRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CoursePackRepository packRepo;
    private final AuditLogRepository auditRepo;
    private final CloudControlCommandRepository commandRepo;
    private final HqAdminUserRepository adminRepo;
    private final AsyncOutboxRepository outboxRepo;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final EncryptedFileVaultService fileVault;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;
    private final Object auditChainLock = new Object();

    public HqPlatformService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            PointVoucherRepository voucherRepo,
            MeterLedgerRepository ledgerRepo,
            SchoolTeacherRepository teacherRepo,
            CoursePackRepository packRepo,
            AuditLogRepository auditRepo,
            CloudControlCommandRepository commandRepo,
            HqAdminUserRepository adminRepo,
            AsyncOutboxRepository outboxRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            EncryptedFileVaultService fileVault,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.voucherRepo = voucherRepo;
        this.ledgerRepo = ledgerRepo;
        this.teacherRepo = teacherRepo;
        this.packRepo = packRepo;
        this.auditRepo = auditRepo;
        this.commandRepo = commandRepo;
        this.adminRepo = adminRepo;
        this.outboxRepo = outboxRepo;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.fileVault = fileVault;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
    }

    public record DeviceAuthHeaders(
            String method,
            String path,
            String timestamp,
            String nonce,
            String signature
    ) {}

    public String nowIso() {
        return Instant.now().toString();
    }

    public void logAudit(String orgId, String schoolName, String actor, String role, String action, String detail) {
        synchronized (auditChainLock) {
            Optional<AuditLog> latest = auditRepo.findTopByChainSeqIsNotNullOrderByChainSeqDesc();
            long nextSeq = latest.map(a -> a.getChainSeq() + 1L).orElse(1L);
            String prevHash = latest.map(AuditLog::getEntryHash).orElse(AUDIT_GENESIS_HASH);
            String now = nowIso();
            String logId = "LOG-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();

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
            log.setEntryHash(computeAuditChainHash(nextSeq, prevHash, logId, orgId, actor, role, action, detail, now));
            auditRepo.save(log);
        }
    }

    public Map<String, Object> verifyAuditChain() {
        long totalLogs = auditRepo.count();
        List<AuditLog> chained = auditRepo.findByChainSeqIsNotNullOrderByChainSeqAsc();
        long legacyUnhashed = Math.max(0L, totalLogs - chained.size());

        String expectedPrev = AUDIT_GENESIS_HASH;
        long expectedSeq = 1L;
        boolean intact = true;
        Long brokenAtSeq = null;
        String brokenLogId = null;
        String brokenReason = null;
        String latestHash = AUDIT_GENESIS_HASH;
        long latestSeq = 0L;

        for (AuditLog row : chained) {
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
            expectedSeq++;
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("intact", intact);
        out.put("algorithm", "SHA-256 Hash Chain");
        out.put("total_logs", totalLogs);
        out.put("chained_logs", chained.size());
        out.put("legacy_unhashed_logs", legacyUnhashed);
        out.put("latest_seq", latestSeq);
        out.put("latest_hash", latestHash);
        out.put("broken_at_seq", brokenAtSeq);
        out.put("broken_log_id", brokenLogId);
        out.put("broken_reason", brokenReason);
        out.put("verified_at", nowIso());
        return out;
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

    public List<Map<String, String>> parsePacksJson(String json) {
        try {
            if (json == null || json.isBlank()) return List.of();
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    public Map<String, Object> parseJsonMap(String json) {
        try {
            if (json == null || json.isBlank()) return Map.of();
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return Map.of();
        }
    }

    public String skuForLicenseType(String licenseType) {
        return switch (licenseType) {
            case "subscription" -> "EDU-S1";
            case "metered" -> "EDU-Y1";
            case "demo" -> "DEMO-KIT";
            default -> "EDU-H1";
        };
    }

    public Map<String, Object> evaluateLicense(LicenseRecord lic) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (lic == null) {
            out.put("effective_status", "unlicensed");
            out.put("expired", true);
            out.put("expiring_soon", false);
            out.put("days_until_expiry", null);
            return out;
        }
        LocalDate today = LocalDate.now();
        boolean revoked = "revoked".equalsIgnoreCase(lic.getStatus());
        boolean expired = false;
        boolean expiringSoon = false;
        Long daysLeft = null;

        if (lic.getExpireAt() != null && !lic.getExpireAt().isBlank()) {
            try {
                LocalDate exp = LocalDate.parse(lic.getExpireAt().substring(0, 10));
                daysLeft = ChronoUnit.DAYS.between(today, exp);
                if (daysLeft < 0) expired = true;
                else if (daysLeft <= 30) expiringSoon = true;
            } catch (Exception ignored) {}
        }

        boolean serviceExpired = false;
        if (lic.getServiceEndDate() != null && !lic.getServiceEndDate().isBlank()) {
            try {
                LocalDate svcEnd = LocalDate.parse(lic.getServiceEndDate().substring(0, 10));
                serviceExpired = svcEnd.isBefore(today);
            } catch (Exception ignored) {}
        }

        String effectiveStatus = revoked ? "revoked"
                : expired ? "expired"
                : expiringSoon ? "expiring"
                : "active";

        out.put("effective_status", effectiveStatus);
        out.put("license_type", lic.getLicenseType());
        out.put("sku", lic.getSku());
        out.put("expire_at", lic.getExpireAt());
        out.put("expired", expired);
        out.put("service_expired", serviceExpired);
        out.put("days_until_expiry", daysLeft);
        out.put("expiring_soon", expiringSoon);
        out.put("watermark_text", lic.getWatermarkText());
        out.put("meter_enabled", lic.isMeterEnabled());
        out.put("country_code", lic.getCountryCode());
        out.put("locale", lic.getLocale());
        return out;
    }

    @Transactional
    public LicenseRecord issueLicense(
            Organization org,
            String licenseType,
            int studentSeats,
            int teacherAccounts,
            List<String> packIds,
            String serviceStartDate,
            String serviceEndDate,
            String expireAt,
            String watermarkText,
            String countryCode,
            String locale,
            String tierLabel,
            String actor
    ) {
        String now = nowIso();
        String normType = Set.of("perpetual", "subscription", "metered", "demo").contains(licenseType)
                ? licenseType : "perpetual";
        String sku = skuForLicenseType(normType);
        boolean meterEnabled = "metered".equals(normType);
        String resolvedWatermark = "demo".equals(normType)
                ? (watermarkText != null && !watermarkText.isBlank() ? watermarkText.trim() : "元启具身 · 测试专用")
                : (watermarkText != null && !watermarkText.isBlank() ? watermarkText.trim() : null);

        List<CoursePackRelease> allPacks = packRepo.findAll();
        Map<String, CoursePackRelease> packById = new HashMap<>();
        for (CoursePackRelease p : allPacks) packById.put(p.getPackId(), p);

        List<String> targetIds = (packIds == null || packIds.isEmpty()) ? List.of("base_v2") : packIds;
        List<Map<String, String>> packObjs = new ArrayList<>();
        for (String pid : targetIds) {
            CoursePackRelease found = packById.get(pid);
            Map<String, String> item = new LinkedHashMap<>();
            item.put("pack_id", pid);
            item.put("version", found != null ? found.getVersion() : "2.0.0");
            item.put("name", found != null ? found.getName() : pid);
            packObjs.add(item);
        }

        List<LicenseRecord> prevList = licenseRepo.findByOrgIdOrderByIssuedAtDesc(org.getOrgId());
        for (LicenseRecord prev : prevList) {
            if (prev.isCurrent()) {
                prev.setCurrent(false);
                prev.setUpdatedAt(now);
                licenseRepo.save(prev);
            }
        }

        String licId = "YQEDU-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();

        LicenseRecord rec = new LicenseRecord();
        rec.setLicenseId(licId);
        rec.setOrgId(org.getOrgId());
        rec.setSchoolName(org.getSchoolName());
        rec.setVenueName(org.getVenueName());
        rec.setServerSerial(org.getServerSerial());
        rec.setLicenseType(normType);
        rec.setSku(sku);
        rec.setTier("maker_room");
        rec.setTierLabel(tierLabel != null && !tierLabel.isBlank() ? tierLabel.trim() : "科创教室 · 引导模式");
        rec.setStudentSeats(Math.max(10, Math.min(120, studentSeats)));
        rec.setTeacherAccounts(Math.max(1, Math.min(50, teacherAccounts)));
        rec.setServiceStartDate(serviceStartDate != null && !serviceStartDate.isBlank() ? serviceStartDate : LocalDate.now().toString());
        rec.setServiceEndDate(serviceEndDate != null && !serviceEndDate.isBlank() ? serviceEndDate : LocalDate.now().plusYears(1).toString());
        rec.setExpireAt(expireAt != null && !expireAt.isBlank() ? expireAt : ("perpetual".equals(normType) ? null : rec.getServiceEndDate()));
        rec.setWatermarkText(resolvedWatermark);
        rec.setMeterEnabled(meterEnabled);
        rec.setCountryCode(countryCode != null && !countryCode.isBlank() ? countryCode.trim().toUpperCase() : org.getCountryCode());
        rec.setLocale(locale != null && !locale.isBlank() ? locale : "zh-CN");
        rec.setStatus("active");
        rec.setCurrent(true);
        rec.setIssuedBy(actor);
        rec.setIssuedAt(now);
        rec.setUpdatedAt(now);

        try {
            rec.setAuthorizedPacksJson(objectMapper.writeValueAsString(packObjs));
            rec.setSignedJson(buildSignedLicenseJson(rec, packObjs));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to build signed license", e);
        }

        LicenseRecord saved = licenseRepo.save(rec);
        fileVault.storeEncryptedFile(
                "FILE-LIC-" + saved.getLicenseId(),
                "license_bundle",
                org.getOrgId(),
                saved.getLicenseId(),
                saved.getLicenseId() + "_" + saved.getServerSerial() + ".yqlic.json",
                "application/json",
                saved.getSignedJson().getBytes(StandardCharsets.UTF_8)
        );
        logAudit(org.getOrgId(), org.getSchoolName(), actor, "hq_admin", "issue_license",
                "签发授权 " + licId + "（" + sku + " / " + rec.getStudentSeats() + " 席 / "
                        + rec.getTeacherAccounts() + " 教师 / " + packObjs.size() + " 课程包，密文入库）");
        redisMiddleware.evictBusinessCaches();
        return saved;
    }

    @Transactional
    public LicenseRecord resignLicense(LicenseRecord rec, String actor, String action, String detail) {
        List<Map<String, String>> packObjs = parsePacksJson(rec.getAuthorizedPacksJson());
        try {
            rec.setSignedJson(buildSignedLicenseJson(rec, packObjs));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to re-sign license", e);
        }
        rec.setUpdatedAt(nowIso());
        LicenseRecord saved = licenseRepo.save(rec);
        fileVault.storeEncryptedFile(
                "FILE-LIC-" + saved.getLicenseId(),
                "license_bundle",
                saved.getOrgId(),
                saved.getLicenseId(),
                saved.getLicenseId() + "_" + saved.getServerSerial() + ".yqlic.json",
                "application/json",
                saved.getSignedJson().getBytes(StandardCharsets.UTF_8)
        );
        logAudit(rec.getOrgId(), rec.getSchoolName(), actor, "hq_admin", action, detail);
        redisMiddleware.evictBusinessCaches();
        return saved;
    }

    @Transactional
    public PointVoucher issueVoucher(Organization org, int points, String tierLabel, String note, String actor) {
        int safePoints = Math.max(1, Math.min(100_000, points));
        String now = nowIso();
        String voucherId = "YQVCH-" + LocalDate.now().getYear() + "-"
                + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("voucher_id", voucherId);
        payload.put("server_serial", org.getServerSerial());
        payload.put("school_name", org.getSchoolName());
        payload.put("points", safePoints);
        payload.put("tier_label", tierLabel != null && !tierLabel.isBlank() ? tierLabel.trim() : "EDU-Y1 计次点卡");
        payload.put("issued_at", now);
        payload.put("issued_by", actor);
        payload.put("note", note != null ? note.trim() : "");

        Map<String, Object> signedFile = new LinkedHashMap<>();
        signedFile.put("format", "yq-voucher-v1");
        signedFile.put("payload", payload);
        signedFile.put("signature", cryptoService.signCanonical(payload));

        PointVoucher v = new PointVoucher();
        v.setVoucherId(voucherId);
        v.setOrgId(org.getOrgId());
        v.setSchoolName(org.getSchoolName());
        v.setServerSerial(org.getServerSerial());
        v.setPoints(safePoints);
        v.setTierLabel((String) payload.get("tier_label"));
        v.setNote(note);
        v.setIssuedBy(actor);
        v.setIssuedAt(now);
        try {
            v.setSignedJson(objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(signedFile));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to serialize voucher", e);
        }
        voucherRepo.save(v);
        fileVault.storeEncryptedFile(
                "FILE-VCH-" + v.getVoucherId(),
                "voucher_bundle",
                org.getOrgId(),
                v.getVoucherId(),
                v.getVoucherId() + "_" + v.getServerSerial() + ".yqvoucher.json",
                "application/json",
                v.getSignedJson().getBytes(StandardCharsets.UTF_8)
        );

        org.setPointBalance(org.getPointBalance() + safePoints);
        org.setTotalRechargedPoints(org.getTotalRechargedPoints() + safePoints);
        org.setUpdatedAt(now);
        orgRepo.save(org);

        MeterLedgerEntry entry = new MeterLedgerEntry();
        entry.setEntryId("LED-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase());
        entry.setOrgId(org.getOrgId());
        entry.setSchoolName(org.getSchoolName());
        entry.setEntryType("recharge");
        entry.setDeltaPoints(safePoints);
        entry.setBalanceAfter(org.getPointBalance());
        entry.setBillingMode("voucher_recharge");
        entry.setDetail("总部签发点卡 " + voucherId + "（+" + safePoints + " 点）" + (note != null && !note.isBlank() ? " · " + note : ""));
        entry.setActor(actor);
        entry.setCreatedAt(now);
        ledgerRepo.save(entry);

        logAudit(org.getOrgId(), org.getSchoolName(), actor, "hq_admin", "issue_voucher",
                "为「" + org.getSchoolName() + "」签发点卡 " + voucherId + "（+" + safePoints + " 点，当前余额 " + org.getPointBalance() + " 点）");
        redisMiddleware.evictBusinessCaches();
        return v;
    }

    // ==================== 云端远程控制指令派发与回执 ====================

    @Transactional
    public CloudControlCommand dispatchControlCommand(
            Organization org,
            String commandType,
            Map<String, Object> payload,
            String actor
    ) {
        String normType = commandType != null ? commandType.trim().toUpperCase() : "";
        if (!ALLOWED_COMMANDS.contains(normType)) {
            throw new IllegalArgumentException("不支持的云端控制指令类型：" + commandType);
        }

        String now = nowIso();
        Map<String, Object> safePayload = new LinkedHashMap<>(payload != null ? payload : Map.of());

        if ("SET_LOCKDOWN".equals(normType)) {
            String reason = String.valueOf(safePayload.getOrDefault("reason", "总部已远程暂停本校服务，请联系元企科技客服核实")).trim();
            if (reason.isEmpty()) reason = "总部已远程暂停本校服务";
            safePayload.put("reason", reason);
            org.setCloudLocked(true);
            org.setCloudLockReason(reason);
            org.setUpdatedAt(now);
            orgRepo.save(org);
        } else if ("RELEASE_LOCKDOWN".equals(normType)) {
            org.setCloudLocked(false);
            org.setCloudLockReason(null);
            org.setUpdatedAt(now);
            orgRepo.save(org);
        } else if ("PUSH_ANNOUNCEMENT".equals(normType)) {
            String msg = String.valueOf(safePayload.getOrDefault("message", "")).trim();
            if (msg.isEmpty()) {
                throw new IllegalArgumentException("下发公告内容不能为空");
            }
            org.setCloudAnnouncement(msg);
            org.setUpdatedAt(now);
            orgRepo.save(org);
        } else if ("CLEAR_ANNOUNCEMENT".equals(normType)) {
            org.setCloudAnnouncement(null);
            org.setUpdatedAt(now);
            orgRepo.save(org);
        } else if ("PUSH_LICENSE".equals(normType)) {
            LicenseRecord lic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(org.getOrgId()).orElse(null);
            if (lic == null) {
                throw new IllegalArgumentException("该单位尚未签发有效授权，无法远程推送");
            }
            safePayload.put("license_id", lic.getLicenseId());
            safePayload.put("sku", lic.getSku());
            safePayload.put("student_seats", lic.getStudentSeats());
        }

        CloudControlCommand cmd = new CloudControlCommand();
        cmd.setCommandId("CMD-" + UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase());
        cmd.setOrgId(org.getOrgId());
        cmd.setSchoolName(org.getSchoolName());
        cmd.setServerSerial(org.getServerSerial());
        cmd.setCommandType(normType);
        try {
            cmd.setPayloadJson(objectMapper.writeValueAsString(safePayload));
        } catch (Exception e) {
            cmd.setPayloadJson("{}");
        }
        cmd.setStatus("pending");
        cmd.setIssuedBy(actor);
        cmd.setIssuedAt(now);
        CloudControlCommand saved = commandRepo.save(cmd);

        logAudit(org.getOrgId(), org.getSchoolName(), actor, "hq_admin", "cloud_control_" + normType.toLowerCase(),
                "向「" + org.getSchoolName() + "」（" + org.getServerSerial() + "）派发云端控制指令 "
                        + normType + "（" + saved.getCommandId() + "）");
        redisMiddleware.evictBusinessCaches();
        redisMiddleware.publishControlEvent(
                "COMMAND_DISPATCHED",
                org.getOrgId(),
                saved.getCommandId(),
                org.getSchoolName() + " · " + normType
        );
        return saved;
    }

    @Transactional
    public Map<String, Object> acknowledgeCommand(
            String commandId,
            String serverSerial,
            String status,
            String message,
            DeviceAuthHeaders authHeaders
    ) {
        CloudControlCommand cmd = commandRepo.findById(commandId).orElse(null);
        if (cmd == null) {
            return Map.of("ok", false, "message", "控制指令不存在");
        }
        String serialHash = cryptoService.blindIndex("server_serial", serverSerial);
        if (!serialHash.equals(cmd.getServerSerialHash())) {
            return Map.of("ok", false, "message", "设备序列号不匹配，拒绝回执");
        }
        Organization org = orgRepo.findById(cmd.getOrgId()).orElse(null);
        boolean hmacVerified = org != null && verifyDeviceAuth(org, serialHash, authHeaders);

        String now = nowIso();
        String normStatus = "failed".equalsIgnoreCase(status) ? "failed" : "acked";
        cmd.setStatus(normStatus);
        cmd.setAckedAt(now);
        cmd.setAckMessage(message != null && !message.isBlank() ? message.trim() : "校端已执行完成");
        commandRepo.save(cmd);

        if (org != null) {
            org.setLastControlSyncAt(now);
            org.setUpdatedAt(now);
            orgRepo.save(org);
        }

        logAudit(cmd.getOrgId(), cmd.getSchoolName(), "school_node", "system", "cloud_control_ack",
                "校端回执指令 " + cmd.getCommandId() + "（" + cmd.getCommandType() + " → " + normStatus
                        + (hmacVerified ? "，HMAC验签通过" : "") + "）：" + cmd.getAckMessage());
        redisMiddleware.evictBusinessCaches();
        redisMiddleware.publishControlEvent(
                "COMMAND_ACKED",
                cmd.getOrgId(),
                cmd.getCommandId(),
                cmd.getSchoolName() + " · " + cmd.getCommandType() + " (" + normStatus + ")"
        );
        return Map.of("ok", true, "command_id", cmd.getCommandId(), "status", cmd.getStatus(), "device_auth_verified", hmacVerified);
    }

    @Transactional
    public Map<String, Object> handleSchoolHeartbeat(
            String serverSerial,
            String clientVersion,
            Integer onlineSeats,
            String schoolNameHint,
            boolean silentPoll,
            DeviceAuthHeaders authHeaders
    ) {
        String now = nowIso();
        String serialHash = cryptoService.blindIndex("server_serial", serverSerial);
        if (!redisMiddleware.allowSchoolHeartbeat(serialHash)) {
            Map<String, Object> rateLimited = new LinkedHashMap<>();
            rateLimited.put("ok", false);
            rateLimited.put("rate_limited", true);
            rateLimited.put("message", "校端心跳请求过于频繁，请稍后再试");
            return rateLimited;
        }
        Optional<Organization> optOrg = orgRepo.findByServerSerialHash(serialHash);
        if (optOrg.isEmpty()) {
            Map<String, Object> notFound = new LinkedHashMap<>();
            notFound.put("ok", false);
            notFound.put("registered", false);
            notFound.put("server_serial", serverSerial);
            notFound.put("message", "该设备序列号尚未在总部多单位管理平台登记，请联系元企科技客服建档授权");
            return notFound;
        }

        Organization org = optOrg.get();
        boolean hmacVerified = verifyDeviceAuth(org, serialHash, authHeaders);
        org.setNetworkStatus("online");
        if (clientVersion != null && !clientVersion.isBlank()) {
            org.setClientVersion(clientVersion.trim());
        }
        if (onlineSeats != null && onlineSeats >= 0) {
            org.setOnlineSeats(onlineSeats);
        }
        org.setLastHeartbeatAt(now);
        org.setLastControlSyncAt(now);
        org.setUpdatedAt(now);
        orgRepo.save(org);
        redisMiddleware.touchNodeOnline(org.getOrgId(), org.getClientVersion(), org.getOnlineSeats());

        Optional<LicenseRecord> optLic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(org.getOrgId());
        LicenseRecord lic = optLic.orElse(null);
        Map<String, Object> eval = evaluateLicense(lic);
        boolean orgSuspended = !"active".equalsIgnoreCase(org.getStatus()) || org.isCloudLocked();

        // Collect pending/delivered cloud control commands for this school node
        List<CloudControlCommand> waiting = commandRepo.findByServerSerialHashAndStatusInOrderByIssuedAtAsc(
                serialHash, List.of("pending", "delivered")
        );
        List<Map<String, Object>> pendingCmds = new ArrayList<>();
        for (CloudControlCommand cmd : waiting) {
            if ("pending".equals(cmd.getStatus())) {
                cmd.setStatus("delivered");
                cmd.setDeliveredAt(now);
                commandRepo.save(cmd);
            }
            Map<String, Object> cMap = new LinkedHashMap<>();
            cMap.put("command_id", cmd.getCommandId());
            cMap.put("command_type", cmd.getCommandType());
            Map<String, Object> cmdPayload = new LinkedHashMap<>(parseJsonMap(cmd.getPayloadJson()));
            if ("PUSH_LICENSE".equals(cmd.getCommandType()) && lic != null) {
                cmdPayload.put("signed_license_json", lic.getSignedJson());
            }
            cMap.put("payload", cmdPayload);
            cMap.put("issued_at", cmd.getIssuedAt());
            cMap.put("issued_by", cmd.getIssuedBy());
            pendingCmds.add(cMap);
        }

        Map<String, Object> cloudPolicy = new LinkedHashMap<>();
        cloudPolicy.put("locked", orgSuspended);
        cloudPolicy.put("lock_reason", org.isCloudLocked()
                ? org.getCloudLockReason()
                : (!"active".equalsIgnoreCase(org.getStatus()) ? "单位服务已被总部暂停" : null));
        cloudPolicy.put("announcement", org.getCloudAnnouncement());
        cloudPolicy.put("synced_at", now);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("registered", true);
        resp.put("device_auth_verified", hmacVerified);
        resp.put("device_auth_mode", org.getDeviceAuthMode());
        resp.put("synced_at", now);
        resp.put("org_id", org.getOrgId());
        resp.put("org_code", org.getOrgCode());
        resp.put("school_name", org.getSchoolName());
        resp.put("venue_name", org.getVenueName());
        resp.put("org_status", org.getStatus());
        resp.put("org_suspended", orgSuspended);
        resp.put("cloud_policy", cloudPolicy);
        resp.put("pending_commands", pendingCmds);
        resp.put("server_serial", org.getServerSerial());
        resp.put("point_balance", org.getPointBalance());
        resp.put("total_recharged_points", org.getTotalRechargedPoints());
        resp.put("total_consumed_points", org.getTotalConsumedPoints());
        resp.put("hq_public_key_pem", cryptoService.getPublicKeyPem());
        resp.put("license_eval", eval);

        if (lic != null) {
            Map<String, Object> licSummary = new LinkedHashMap<>();
            licSummary.put("license_id", lic.getLicenseId());
            licSummary.put("license_type", lic.getLicenseType());
            licSummary.put("sku", lic.getSku());
            licSummary.put("tier_label", lic.getTierLabel());
            licSummary.put("student_seats", lic.getStudentSeats());
            licSummary.put("teacher_accounts", lic.getTeacherAccounts());
            licSummary.put("packs", parsePacksJson(lic.getAuthorizedPacksJson()));
            licSummary.put("service_start_date", lic.getServiceStartDate());
            licSummary.put("service_end_date", lic.getServiceEndDate());
            licSummary.put("expire_at", lic.getExpireAt());
            licSummary.put("watermark_text", lic.getWatermarkText());
            licSummary.put("meter_enabled", lic.isMeterEnabled());
            licSummary.put("country_code", lic.getCountryCode());
            licSummary.put("locale", lic.getLocale());
            licSummary.put("status", lic.getStatus());
            licSummary.put("revoked_reason", lic.getRevokedReason());
            licSummary.put("issued_at", lic.getIssuedAt());
            resp.put("license", licSummary);
        } else {
            resp.put("license", null);
        }

        if (!silentPoll || !pendingCmds.isEmpty()) {
            logAudit(org.getOrgId(), org.getSchoolName(), "school_node", "system", "online_heartbeat",
                    "校端节点在线同步授权（序列号 " + serverSerial + "，在线席位 " + org.getOnlineSeats()
                            + "，状态 " + eval.get("effective_status")
                            + (pendingCmds.isEmpty() ? "" : "，下发 " + pendingCmds.size() + " 条云控指令") + "）");
        }
        return resp;
    }

    private String buildSignedLicenseJson(LicenseRecord rec, List<Map<String, String>> packObjs) throws Exception {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("license_id", rec.getLicenseId());
        payload.put("school_name", rec.getSchoolName());
        payload.put("venue_name", rec.getVenueName());
        payload.put("server_serial", rec.getServerSerial());
        payload.put("tier", rec.getTier());
        payload.put("tier_label", rec.getTierLabel());
        payload.put("license_type", rec.getLicenseType());
        payload.put("sku", rec.getSku());
        payload.put("modes", List.of("guided"));
        payload.put("student_seats", rec.getStudentSeats());
        payload.put("teacher_accounts", rec.getTeacherAccounts());
        payload.put("packs", packObjs);
        payload.put("service_start_date", rec.getServiceStartDate());
        payload.put("service_end_date", rec.getServiceEndDate());
        payload.put("expire_at", rec.getExpireAt());
        payload.put("watermark_text", rec.getWatermarkText());
        payload.put("meter_enabled", rec.isMeterEnabled());
        payload.put("country_code", rec.getCountryCode());
        payload.put("locale", rec.getLocale());
        payload.put("issued_at", rec.getIssuedAt());

        Map<String, Object> wrapper = new LinkedHashMap<>();
        wrapper.put("format", "yq-license-v2");
        wrapper.put("payload", payload);
        wrapper.put("signature", cryptoService.signCanonical(payload));
        return objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(wrapper);
    }

    public Map<String, Object> serializeLicense(LicenseRecord lic) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("license_id", lic.getLicenseId());
        m.put("org_id", lic.getOrgId());
        m.put("school_name", lic.getSchoolName());
        m.put("venue_name", lic.getVenueName());
        m.put("server_serial", lic.getServerSerial());
        m.put("license_type", lic.getLicenseType());
        m.put("sku", lic.getSku());
        m.put("tier_label", lic.getTierLabel());
        m.put("student_seats", lic.getStudentSeats());
        m.put("teacher_accounts", lic.getTeacherAccounts());
        m.put("packs", parsePacksJson(lic.getAuthorizedPacksJson()));
        m.put("service_start_date", lic.getServiceStartDate());
        m.put("service_end_date", lic.getServiceEndDate());
        m.put("expire_at", lic.getExpireAt());
        m.put("watermark_text", lic.getWatermarkText());
        m.put("meter_enabled", lic.isMeterEnabled());
        m.put("country_code", lic.getCountryCode());
        m.put("locale", lic.getLocale());
        m.put("status", lic.getStatus());
        m.put("is_current", lic.isCurrent());
        m.put("revoked_reason", lic.getRevokedReason());
        m.put("issued_by", lic.getIssuedBy());
        m.put("issued_at", lic.getIssuedAt());
        m.put("updated_at", lic.getUpdatedAt());
        m.put("eval", evaluateLicense(lic));
        return m;
    }

    private boolean verifyDeviceAuth(Organization org, String serialHash, DeviceAuthHeaders h) {
        boolean strict = "strict_hmac".equalsIgnoreCase(org.getDeviceAuthMode());
        boolean hasSig = h != null && h.signature() != null && !h.signature().isBlank();
        if (!hasSig) {
            if (strict) {
                throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "该学校已启用严格 HMAC 设备认证，缺少防重放签名头");
            }
            return false;
        }
        if (org.getDeviceSecret() == null || org.getDeviceSecret().isBlank()) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "该学校尚未初始化设备认证密钥");
        }
        long tsSec;
        try {
            tsSec = Long.parseLong(h.timestamp() != null ? h.timestamp().trim() : "");
        } catch (Exception e) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "设备请求时间戳格式无效");
        }
        long drift = Math.abs(Instant.now().getEpochSecond() - tsSec);
        if (drift > 300) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "设备请求时间偏移超过 5 分钟，已拒绝防重放");
        }
        if (h.nonce() == null || h.nonce().trim().length() < 8) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "缺少有效的防重放 Nonce");
        }
        String canonical = h.method().toUpperCase() + "\n" + h.path() + "\n" + tsSec + "\n" + h.nonce().trim() + "\n" + org.getServerSerial().toUpperCase();
        if (!encryptionEngine.verifyDeviceHmac(org.getDeviceSecret(), canonical, h.signature())) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "校端设备 HMAC 签名校验失败");
        }
        if (!redisMiddleware.consumeDeviceNonce(serialHash, h.nonce())) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "检测到重放请求 Nonce，已拦截");
        }
        return true;
    }

    @Transactional
    public Map<String, Object> rotateAllEncryptedData(String actor) {
        String now = nowIso();
        int rows = 0;
        for (HqAdminUser u : adminRepo.findAll()) { u.setUpdatedAt(now); adminRepo.save(u); rows++; }
        for (Organization o : orgRepo.findAll()) { o.setUpdatedAt(now); orgRepo.save(o); rows++; }
        for (LicenseRecord l : licenseRepo.findAll()) { l.setUpdatedAt(now); licenseRepo.save(l); rows++; }
        for (PointVoucher v : voucherRepo.findAll()) { v.setNote(v.getNote()); voucherRepo.save(v); rows++; }
        for (MeterLedgerEntry m : ledgerRepo.findAll()) { m.setDetail(m.getDetail()); ledgerRepo.save(m); rows++; }
        for (SchoolTeacher t : teacherRepo.findAll()) { t.setUpdatedAt(now); teacherRepo.save(t); rows++; }
        for (CoursePackRelease p : packRepo.findAll()) { p.setPublishedAt(p.getPublishedAt()); packRepo.save(p); rows++; }
        for (CloudControlCommand c : commandRepo.findAll()) { c.setPayloadJson(c.getPayloadJson()); commandRepo.save(c); rows++; }
        for (AsyncOutboxEvent ev : outboxRepo.findAll()) { ev.setUpdatedAt(now); outboxRepo.save(ev); rows++; }
        int files = fileVault.reEncryptAllVaultFiles();
        redisMiddleware.evictBusinessCaches();
        logAudit(null, "总部平台", actor, "super_admin", "rotate_encryption_key",
                "执行在线全库重加密（目标密钥版本 " + encryptionEngine.getActiveKeyVersion() + "，重加密 " + rows + " 条记录与 " + files + " 份密文文件）");
        return Map.of(
                "ok", true,
                "key_version", encryptionEngine.getActiveKeyVersion(),
                "key_fingerprint", encryptionEngine.getKeyFingerprint(),
                "re_encrypted_records", rows,
                "re_encrypted_files", files,
                "message", "已完成全库 " + rows + " 条业务记录与 " + files + " 份密文文件的在线重加密"
        );
    }

    public Map<String, Object> serializeCommand(CloudControlCommand cmd) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("command_id", cmd.getCommandId());
        m.put("org_id", cmd.getOrgId());
        m.put("school_name", cmd.getSchoolName());
        m.put("server_serial", cmd.getServerSerial());
        m.put("command_type", cmd.getCommandType());
        m.put("payload", parseJsonMap(cmd.getPayloadJson()));
        m.put("status", cmd.getStatus());
        m.put("issued_by", cmd.getIssuedBy());
        m.put("issued_at", cmd.getIssuedAt());
        m.put("delivered_at", cmd.getDeliveredAt());
        m.put("acked_at", cmd.getAckedAt());
        m.put("ack_message", cmd.getAckMessage());
        return m;
    }
}
