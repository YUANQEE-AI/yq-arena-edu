package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.dto.HqDtos.DispatchCommandRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.MeterConsumeRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.PageMeta;
import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.SchoolTeacher;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.CloudControlCommandRepository;
import cn.yuanqee.arena.hq.repository.LicenseRecordRepository;
import cn.yuanqee.arena.hq.repository.OrganizationRepository;
import cn.yuanqee.arena.hq.repository.SchoolTeacherRepository;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * School node heartbeat sync, anti-replay HMAC-SHA256 device authentication, and cloud control command lifecycle.
 */
@Service
public class DeviceHeartbeatService {

    private static final Set<String> ALLOWED_COMMANDS = Set.of(
            "PUSH_LICENSE",
            "PUSH_PACK_SYNC",
            "SYNC_TEACHERS",
            "SET_LOCKDOWN",
            "RELEASE_LOCKDOWN",
            "PUSH_ANNOUNCEMENT",
            "CLEAR_ANNOUNCEMENT",
            "FORCE_HEARTBEAT"
    );

    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final SchoolTeacherRepository teacherRepo;
    private final CloudControlCommandRepository commandRepo;
    private final CryptoService cryptoService;
    private final DbEncryptionEngine encryptionEngine;
    private final RedisMiddlewareService redisMiddleware;
    private final AuditChainService auditChainService;
    private final LicenseVoucherService licenseVoucherService;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate txTemplate;
    private final long heartbeatDbPersistIntervalSeconds;
    private final boolean requireHmacForTeacherRoster;
    private final String publicKeyDelegationSig;
    private final boolean requireBodyShaOnStrictWrite;
    private final TenantScopeGuard scopeGuard;

    public DeviceHeartbeatService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CloudControlCommandRepository commandRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            ObjectMapper objectMapper,
            PlatformTransactionManager txManager,
            long heartbeatDbPersistIntervalSeconds,
            boolean requireHmacForTeacherRoster,
            String publicKeyDelegationSig,
            boolean requireBodyShaOnStrictWrite
    ) {
        this(orgRepo, licenseRepo, teacherRepo, commandRepo, cryptoService, encryptionEngine,
                redisMiddleware, auditChainService, licenseVoucherService, objectMapper, txManager,
                heartbeatDbPersistIntervalSeconds, requireHmacForTeacherRoster, publicKeyDelegationSig,
                requireBodyShaOnStrictWrite, null);
    }

    @Autowired
    public DeviceHeartbeatService(
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            SchoolTeacherRepository teacherRepo,
            CloudControlCommandRepository commandRepo,
            CryptoService cryptoService,
            DbEncryptionEngine encryptionEngine,
            RedisMiddlewareService redisMiddleware,
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            ObjectMapper objectMapper,
            PlatformTransactionManager txManager,
            @Value("${yq.hq.heartbeat.db-persist-interval-seconds:120}") long heartbeatDbPersistIntervalSeconds,
            @Value("${yq.hq.security.require-hmac-for-teacher-roster:true}") boolean requireHmacForTeacherRoster,
            @Value("${yq.hq.security.public-key-delegation-sig:}") String publicKeyDelegationSig,
            @Value("${yq.hq.security.require-body-sha-on-strict-write:false}") boolean requireBodyShaOnStrictWrite,
            ObjectProvider<TenantScopeGuard> scopeGuardProvider
    ) {
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.teacherRepo = teacherRepo;
        this.commandRepo = commandRepo;
        this.cryptoService = cryptoService;
        this.encryptionEngine = encryptionEngine;
        this.redisMiddleware = redisMiddleware;
        this.auditChainService = auditChainService;
        this.licenseVoucherService = licenseVoucherService;
        this.objectMapper = objectMapper;
        this.txTemplate = new TransactionTemplate(txManager);
        this.heartbeatDbPersistIntervalSeconds = Math.max(0L, heartbeatDbPersistIntervalSeconds);
        this.requireHmacForTeacherRoster = requireHmacForTeacherRoster;
        this.publicKeyDelegationSig = publicKeyDelegationSig != null ? publicKeyDelegationSig.trim() : "";
        this.requireBodyShaOnStrictWrite = requireBodyShaOnStrictWrite;
        this.scopeGuard = scopeGuardProvider != null ? scopeGuardProvider.getIfAvailable() : null;
    }

    public record DeviceAuthHeaders(
            String method,
            String path,
            String timestamp,
            String nonce,
            String signature,
            String bodySha256,
            Object bodyPayload,
            byte[] rawBodyBytes
    ) {
        public DeviceAuthHeaders(String method, String path, String timestamp, String nonce, String signature) {
            this(method, path, timestamp, nonce, signature, null, null, null);
        }

        public DeviceAuthHeaders(
                String method,
                String path,
                String timestamp,
                String nonce,
                String signature,
                String bodySha256,
                Object bodyPayload
        ) {
            this(method, path, timestamp, nonce, signature, bodySha256, bodyPayload, null);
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

    @Transactional(readOnly = true)
    public Map<String, Object> buildControlOverview(int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(200, size));
        List<Organization> orgs = (TenantContext.isGlobalView()
                ? orgRepo.findAllByOrderByCreatedAtDesc()
                : orgRepo.findByTenantIdOrderByCreatedAtDesc(TenantContext.currentTenantId()));
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findByCurrentTrueOrderByIssuedAtDesc()) {
            if (TenantContext.matchesCurrentTenant(lic.getTenantId())) {
                currentByOrg.putIfAbsent(lic.getOrgId(), lic);
            }
        }
        List<CloudControlCommand> scopedCommands = commandRepo.findAllByOrderByIssuedAtDesc(PageRequest.of(0, 1000))
                .getContent().stream()
                .filter(c -> TenantContext.matchesCurrentTenant(c.getTenantId()))
                .toList();
        int from = Math.min(safePage * safeSize, scopedCommands.size());
        int to = Math.min(from + safeSize, scopedCommands.size());
        int totalPages = (int) Math.ceil((double) scopedCommands.size() / safeSize);
        List<CloudControlCommand> commands = scopedCommands.subList(from, to);

        long pendingCount = scopedCommands.stream()
                .filter(c -> "pending".equals(c.getStatus()) || "delivered".equals(c.getStatus()))
                .count();
        long ackedCount = scopedCommands.stream()
                .filter(c -> "acked".equals(c.getStatus()))
                .count();
        long lockedOrgs = orgs.stream().filter(o -> o.isCloudLocked() || !"active".equalsIgnoreCase(o.getStatus())).count();
        long onlineOrgs = orgs.stream().filter(o -> "online".equalsIgnoreCase(o.getNetworkStatus())).count();

        List<Map<String, Object>> nodes = orgs.stream().map(o -> {
            LicenseRecord lic = currentByOrg.get(o.getOrgId());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("org_id", o.getOrgId());
            m.put("org_code", o.getOrgCode());
            m.put("school_name", o.getSchoolName());
            m.put("venue_name", o.getVenueName());
            m.put("server_serial", o.getServerSerial());
            m.put("device_auth_mode", o.getDeviceAuthMode());
            m.put("network_status", o.getNetworkStatus());
            m.put("client_version", o.getClientVersion());
            m.put("online_seats", o.getOnlineSeats());
            m.put("status", o.getStatus());
            m.put("cloud_locked", o.isCloudLocked());
            m.put("cloud_lock_reason", o.getCloudLockReason());
            m.put("cloud_announcement", o.getCloudAnnouncement());
            m.put("last_heartbeat_at", o.getLastHeartbeatAt());
            m.put("last_control_sync_at", o.getLastControlSyncAt());
            m.put("sku", lic != null ? lic.getSku() : "—");
            m.put("student_seats", lic != null ? lic.getStudentSeats() : 0);
            m.put("license_status", lic != null ? String.valueOf(licenseVoucherService.evaluateLicense(lic).get("effective_status")) : "unlicensed");
            return m;
        }).toList();

        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("total_nodes", orgs.size());
        stats.put("online_nodes", onlineOrgs);
        stats.put("locked_nodes", lockedOrgs);
        stats.put("pending_commands", pendingCount);
        stats.put("acked_commands", ackedCount);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("stats", stats);
        resp.put("nodes", nodes);
        resp.put("commands", commands.stream().map(this::serializeCommand).toList());
        resp.put("pagination", new PageMeta(safePage, safeSize, scopedCommands.size(), totalPages));
        return resp;
    }

    // Intentionally NOT @Transactional: partial per-org errors are collected without rolling back valid dispatches.
    public Map<String, Object> dispatchControlCommandsBatch(DispatchCommandRequest body, CryptoService.TokenClaims actor) {
        String commandType = body.commandType().trim();
        Map<String, Object> payload = body.payload() != null ? body.payload() : Map.of();

        List<String> targetOrgIds = new ArrayList<>();
        if (body.orgIds() != null && !body.orgIds().isEmpty()) {
            for (String item : body.orgIds()) {
                if (item != null && !item.isBlank()) targetOrgIds.add(item.trim());
            }
        } else if (body.orgId() != null && !body.orgId().isBlank()) {
            targetOrgIds.add(body.orgId().trim());
        } else if (Boolean.TRUE.equals(body.allOrgs())) {
            DataSourceRoutingContext.executeOnPrimary(orgRepo::findAll).stream()
                    .filter(o -> TenantContext.matchesCurrentTenant(o.getTenantId()))
                    .forEach(o -> targetOrgIds.add(o.getOrgId()));
        }

        if (targetOrgIds.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "请选择至少一所目标学校");
        }

        List<Map<String, Object>> dispatched = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        for (String orgId : targetOrgIds) {
            try {
                Map<String, Object> serialized = txTemplate.execute(status -> {
                    Organization org = orgRepo.findByIdForUpdate(orgId).orElse(null);
                    if (org == null) {
                        return null;
                    }
                    if (!TenantContext.matchesCurrentTenant(org.getTenantId())) {
                        throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权操作被拦截：无权向其他租户学校派发云控指令");
                    }
                    CloudControlCommand cmd = dispatchControlCommand(org, commandType, payload, actor.username(), actor.role());
                    return serializeCommand(cmd);
                });
                if (serialized == null) {
                    errors.add("单位不存在：" + orgId);
                } else {
                    dispatched.add(serialized);
                }
            } catch (IllegalArgumentException ex) {
                errors.add(orgId + "：" + ex.getMessage());
            }
        }

        if (dispatched.isEmpty() && !errors.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, String.join("；", errors));
        }
        return Map.of(
                "ok", true,
                "dispatched_count", dispatched.size(),
                "commands", dispatched,
                "errors", errors,
                "message", "已成功下发 " + dispatched.size() + " 条云端控制指令"
        );
    }

    @Transactional
    public Map<String, Object> cancelCommand(String commandId, CryptoService.TokenClaims actor) {
        CloudControlCommand cmd = commandRepo.findByIdForUpdate(commandId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "控制指令不存在"));
        if (!TenantContext.matchesCurrentTenant(cmd.getTenantId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "跨租户越权操作被拦截：无权撤销其他租户的云控指令");
        }
        // P2-12: Preserve terminal state immutability — only pending or delivered commands may be cancelled
        if (!"pending".equals(cmd.getStatus()) && !"delivered".equals(cmd.getStatus())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "该指令已处于终态（" + cmd.getStatus() + "），无法撤销");
        }
        cmd.setStatus("cancelled");
        cmd.setAckedAt(auditChainService.nowIso());
        cmd.setAckMessage("由总部管理员 " + actor.username() + " 撤销");
        commandRepo.save(cmd);
        auditChainService.logAudit(cmd.getOrgId(), cmd.getSchoolName(), actor.username(), actor.role(),
                "cancel_control_command", "撤销待执行云控指令 " + cmd.getCommandId() + "（" + cmd.getCommandType() + "）");
        redisMiddleware.evictBusinessCaches();
        redisMiddleware.publishControlEvent("COMMAND_CANCELLED", cmd.getOrgId(), cmd.getCommandId(), cmd.getSchoolName() + " · 撤销指令");
        return Map.of("ok", true, "command", serializeCommand(cmd));
    }

    @Transactional
    public CloudControlCommand dispatchControlCommand(
            Organization org,
            String commandType,
            Map<String, Object> payload,
            String actor
    ) {
        return dispatchControlCommand(org, commandType, payload, actor, "hq_admin");
    }

    @Transactional
    public CloudControlCommand dispatchControlCommand(
            Organization org,
            String commandType,
            Map<String, Object> payload,
            String actor,
            String actorRole
    ) {
        String normType = commandType != null ? commandType.trim().toUpperCase() : "";
        if (!ALLOWED_COMMANDS.contains(normType)) {
            throw new IllegalArgumentException("不支持的云端控制指令类型：" + commandType);
        }

        String now = auditChainService.nowIso();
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
            // P1-2: Refuse dispatching PUSH_LICENSE for suspended/locked orgs or revoked/missing licenses
            if (!"active".equalsIgnoreCase(org.getStatus()) || org.isCloudLocked()) {
                throw new IllegalArgumentException("该单位已停用或处于远程锁定状态，禁止远程推送授权");
            }
            LicenseRecord lic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(org.getOrgId()).orElse(null);
            if (lic == null || !"active".equalsIgnoreCase(lic.getStatus())) {
                throw new IllegalArgumentException("该单位当前无生效中授权（已吊销或未签发），无法远程推送");
            }
            safePayload.put("license_id", lic.getLicenseId());
            safePayload.put("sku", lic.getSku());
            safePayload.put("student_seats", lic.getStudentSeats());
        }

        CloudControlCommand cmd = new CloudControlCommand();
        cmd.setCommandId("CMD-" + UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase());
        cmd.setTenantId(TenantScopeGuard.normalizeTenantId(org.getTenantId()));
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

        auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), actor,
                (actorRole != null && !actorRole.isBlank()) ? actorRole : "hq_admin", "cloud_control_" + normType.toLowerCase(),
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
        CloudControlCommand cmd = commandRepo.findByIdForUpdate(commandId).orElse(null);
        if (cmd == null) {
            return Map.of("ok", false, "message", "控制指令不存在");
        }
        List<String> serialCandidates = cryptoService.blindIndexCandidates("server_serial", serverSerial);
        if (!serialCandidates.contains(cmd.getServerSerialHash())) {
            return Map.of("ok", false, "message", "设备序列号不匹配，拒绝回执");
        }
        String serialHash = cryptoService.blindIndex("server_serial", serverSerial);
        Organization org = orgRepo.findByIdForUpdate(cmd.getOrgId()).orElse(null);
        if (org == null) {
            return Map.of("ok", false, "command_id", cmd.getCommandId(), "message", "控制指令所属单位不存在，拒绝回执");
        }
        // Respect org.deviceAuthMode: strict_hmac enforces HMAC on /ack, while hybrid verifies HMAC whenever
        // a signature header is provided without trapping unsigned hybrid school nodes in a 401 re-delivery loop.
        boolean hmacVerified = verifyDeviceAuth(org, serialHash, authHeaders, false, true);

        if ("cancelled".equalsIgnoreCase(cmd.getStatus())) {
            return Map.of("ok", false, "command_id", cmd.getCommandId(), "status", cmd.getStatus(), "message", "该控制指令已被总部撤销，拒绝回执");
        }
        if ("acked".equalsIgnoreCase(cmd.getStatus())) {
            return Map.of("ok", true, "idempotent_replay", true, "command_id", cmd.getCommandId(),
                    "status", cmd.getStatus(), "device_auth_verified", hmacVerified);
        }
        String normStatus = "failed".equalsIgnoreCase(status) ? "failed" : "acked";
        if ("failed".equalsIgnoreCase(cmd.getStatus())) {
            if ("failed".equals(normStatus)) {
                return Map.of("ok", true, "idempotent_replay", true, "command_id", cmd.getCommandId(),
                        "status", cmd.getStatus(), "device_auth_verified", hmacVerified);
            }
            return Map.of("ok", false, "command_id", cmd.getCommandId(), "status", cmd.getStatus(), "message", "该控制指令已标记执行失败，无法覆盖为成功状态");
        }

        String now = auditChainService.nowIso();
        cmd.setStatus(normStatus);
        cmd.setAckedAt(now);
        cmd.setAckMessage(message != null && !message.isBlank() ? message.trim() : "校端已执行完成");
        commandRepo.save(cmd);

        org.setLastControlSyncAt(now);
        org.setUpdatedAt(now);
        orgRepo.save(org);

        TenantContext.runInTenant(org.getTenantId(), () ->
                auditChainService.logAudit(cmd.getOrgId(), cmd.getSchoolName(), "school_node", "system", "cloud_control_ack",
                        "校端回执指令 " + cmd.getCommandId() + "（" + cmd.getCommandType() + " → " + normStatus
                                + (hmacVerified ? "，HMAC验签通过" : "") + "）：" + cmd.getAckMessage()));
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
            String installedLicenseSignature,
            DeviceAuthHeaders authHeaders
    ) {
        String now = auditChainService.nowIso();
        String serialHash = cryptoService.blindIndex("server_serial", serverSerial);
        List<String> serialCandidates = cryptoService.blindIndexCandidates("server_serial", serverSerial);
        if (!redisMiddleware.allowSchoolHeartbeat(serialHash)) {
            Map<String, Object> rateLimited = new LinkedHashMap<>();
            rateLimited.put("ok", false);
            rateLimited.put("rate_limited", true);
            rateLimited.put("message", "校端心跳请求过于频繁，请稍后再试");
            return rateLimited;
        }
        Optional<Organization> optOrg = orgRepo.findFirstByServerSerialHashIn(serialCandidates);
        if (optOrg.isEmpty()) {
            Map<String, Object> notFound = new LinkedHashMap<>();
            notFound.put("ok", false);
            notFound.put("registered", false);
            notFound.put("server_serial", serverSerial);
            notFound.put("message", "该设备序列号尚未在总部多单位管理平台登记，请联系元企科技客服建档授权");
            return notFound;
        }

        Organization org = optOrg.get();
        boolean hmacVerified = verifyDeviceAuth(org, serialHash, authHeaders, false);
        boolean wasOnline = "online".equalsIgnoreCase(org.getNetworkStatus());
        String prevVersion = org.getClientVersion();
        int prevSeats = org.getOnlineSeats();
        String prevHeartbeatAt = org.getLastHeartbeatAt();

        String nextClientVersion = (clientVersion != null && !clientVersion.isBlank()) ? clientVersion.trim() : prevVersion;
        int nextOnlineSeats = (onlineSeats != null && onlineSeats >= 0) ? onlineSeats : prevSeats;
        boolean versionChanged = !Objects.equals(prevVersion, nextClientVersion);
        boolean seatsChanged = prevSeats != nextOnlineSeats;
        redisMiddleware.touchNodeOnline(org.getOrgId(), nextClientVersion, nextOnlineSeats);

        Optional<LicenseRecord> optLic = licenseRepo.findFirstByOrgIdAndCurrentTrueOrderByIssuedAtDesc(org.getOrgId());
        LicenseRecord lic = optLic.orElse(null);
        Map<String, Object> eval = licenseVoucherService.evaluateLicense(lic);
        boolean tenantSuspended = scopeGuard != null && scopeGuard.isTenantSuspendedOrArchived(org.getTenantId());
        boolean orgSuspended = !"active".equalsIgnoreCase(org.getStatus()) || org.isCloudLocked() || tenantSuspended;

        boolean allowRoster = !orgSuspended && (hmacVerified || (!requireHmacForTeacherRoster && !"strict_hmac".equalsIgnoreCase(org.getDeviceAuthMode())));
        Map<String, Object> signedTeacherRoster = allowRoster ? buildSignedTeacherRoster(org, now) : null;

        List<CloudControlCommand> waiting = commandRepo.findByServerSerialHashInAndStatusInOrderByIssuedAtAsc(
                serialCandidates, List.of("pending", "delivered")
        );
        List<Map<String, Object>> pendingCmds = new ArrayList<>();
        for (CloudControlCommand cmd : waiting) {
            if ("SYNC_TEACHERS".equals(cmd.getCommandType()) && signedTeacherRoster == null) {
                // Leave SYNC_TEACHERS pending until the school authenticates with HMAC instead of delivering empty payloads
                continue;
            }
            // P1-2: Never deliver PUSH_LICENSE when org is suspended/locked or license is revoked/missing; auto-cancel stale command
            if ("PUSH_LICENSE".equals(cmd.getCommandType())) {
                if (orgSuspended || lic == null || !"active".equalsIgnoreCase(lic.getStatus())) {
                    commandRepo.cancelIfActive(
                            cmd.getCommandId(),
                            now,
                            "授权已吊销或单位停用，心跳自动取消待下发推送指令"
                    );
                    continue;
                }
            }
            // P1-3: Atomic conditional pending -> delivered update prevents lost-update resurrection of concurrently cancelled/acked commands
            if ("pending".equals(cmd.getStatus())) {
                int claimed = commandRepo.markDeliveredIfPending(cmd.getCommandId(), now);
                if (claimed == 0) {
                    continue;
                }
            }
            Map<String, Object> cMap = new LinkedHashMap<>();
            cMap.put("command_id", cmd.getCommandId());
            cMap.put("command_type", cmd.getCommandType());
            Map<String, Object> cmdPayload = new LinkedHashMap<>(parseJsonMap(cmd.getPayloadJson()));
            if ("PUSH_LICENSE".equals(cmd.getCommandType())) {
                cmdPayload.put("signed_license_json", lic.getSignedJson());
            } else if ("SYNC_TEACHERS".equals(cmd.getCommandType())) {
                cmdPayload.put("signed_teacher_roster", signedTeacherRoster);
            }
            cMap.put("payload", cmdPayload);
            cMap.put("issued_at", cmd.getIssuedAt());
            cMap.put("issued_by", cmd.getIssuedBy());
            pendingCmds.add(cMap);
        }

        // Compute needsDbWrite BEFORE mutating managed JPA entity fields so Hibernate dirty-checking
        // does not silently flush UPDATEs and defeat heartbeat write throttling.
        boolean heartbeatIntervalElapsed = isHeartbeatPersistDue(prevHeartbeatAt);
        boolean needsDbWrite = !redisMiddleware.isEnabled()
                || !silentPoll
                || !pendingCmds.isEmpty()
                || !wasOnline
                || versionChanged
                || seatsChanged
                || heartbeatIntervalElapsed;
        if (needsDbWrite) {
            org.setNetworkStatus("online");
            org.setClientVersion(nextClientVersion);
            org.setOnlineSeats(nextOnlineSeats);
            org.setLastHeartbeatAt(now);
            org.setLastControlSyncAt(now);
            org.setUpdatedAt(now);
            orgRepo.save(org);
        }
        if (!wasOnline || seatsChanged || versionChanged) {
            redisMiddleware.evictBusinessCaches();
        }

        Map<String, Object> renewalAlert = licenseVoucherService.buildRenewalAlert(lic);

        Map<String, Object> cloudPolicy = new LinkedHashMap<>();
        cloudPolicy.put("server_serial", org.getServerSerial());
        cloudPolicy.put("locked", orgSuspended);
        String lockReason = org.isCloudLocked()
                ? org.getCloudLockReason()
                : (tenantSuspended
                        ? "所属运营租户服务已被平台暂停，请联系区域代理或总部客服"
                        : (!"active".equalsIgnoreCase(org.getStatus()) ? "单位服务已被总部暂停" : null));
        if (lockReason != null) {
            cloudPolicy.put("lock_reason", lockReason);
        }
        if (org.getCloudAnnouncement() != null) {
            cloudPolicy.put("announcement", org.getCloudAnnouncement());
        }
        if (renewalAlert != null && !"ok".equals(renewalAlert.get("level"))) {
            cloudPolicy.put("renewal_alert", renewalAlert);
        }
        cloudPolicy.put("synced_at", now);
        String cloudPolicySig = cryptoService.signCanonical(cloudPolicy);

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
        resp.put("cloud_policy_sig", cloudPolicySig);
        resp.put("pending_commands", pendingCmds);
        resp.put("server_serial", org.getServerSerial());
        resp.put("point_balance", org.getPointBalance());
        resp.put("total_recharged_points", org.getTotalRechargedPoints());
        resp.put("total_consumed_points", org.getTotalConsumedPoints());
        resp.put("hq_public_key_pem", cryptoService.getPublicKeyPem());
        if (!publicKeyDelegationSig.isEmpty()) {
            resp.put("hq_public_key_sig", publicKeyDelegationSig);
        }
        resp.put("license_eval", eval);
        if (renewalAlert != null) {
            resp.put("renewal_alert", renewalAlert);
        }
        if (signedTeacherRoster != null) {
            resp.put("signed_teacher_roster", signedTeacherRoster);
        } else if (!orgSuspended && requireHmacForTeacherRoster && !hmacVerified) {
            resp.put("roster_requires_hmac", true);
        }

        if (lic != null) {
            Map<String, Object> licSummary = new LinkedHashMap<>();
            licSummary.put("license_id", lic.getLicenseId());
            licSummary.put("license_type", lic.getLicenseType());
            licSummary.put("sku", lic.getSku());
            licSummary.put("tier_label", lic.getTierLabel());
            licSummary.put("student_seats", lic.getStudentSeats());
            licSummary.put("teacher_accounts", lic.getTeacherAccounts());
            licSummary.put("packs", licenseVoucherService.parsePacksJson(lic.getAuthorizedPacksJson()));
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
            String signedLicense = lic.getSignedJson();
            if ("active".equalsIgnoreCase(lic.getStatus()) && signedLicense != null &&
                    (!silentPoll || !pendingCmds.isEmpty() || hasNewLicenseSignature(signedLicense, installedLicenseSignature))) {
                resp.put("current_signed_license_json", signedLicense);
            }
        } else {
            resp.put("license", null);
        }

        if (!silentPoll || !pendingCmds.isEmpty()) {
            TenantContext.runInTenant(org.getTenantId(), () ->
                    auditChainService.logAudit(org.getOrgId(), org.getSchoolName(), "school_node", "system", "online_heartbeat",
                            "校端节点在线同步授权（序列号 " + serverSerial + "，在线席位 " + nextOnlineSeats
                                    + "，状态 " + eval.get("effective_status")
                                    + (pendingCmds.isEmpty() ? "" : "，下发 " + pendingCmds.size() + " 条云控指令") + "）"));
        }
        return resp;
    }

    /**
     * Reconciles EDU-Y1 metered point consumption reported by a school node with device HMAC auth & idempotency.
     * Acquires a pessimistic write lock on the very first query so Hibernate L1 never caches an unlocked stale entity.
     */
    @Transactional
    public Map<String, Object> handleMeterConsume(MeterConsumeRequest body, DeviceAuthHeaders authHeaders) {
        String serial = body.serverSerial().trim().toUpperCase();
        String serialHash = cryptoService.blindIndex("server_serial", serial);
        List<String> serialCandidates = cryptoService.blindIndexCandidates("server_serial", serial);
        if (!redisMiddleware.allowSchoolHeartbeat(serialHash)) {
            return Map.of("ok", false, "rate_limited", true, "message", "校端请求过于频繁，请稍后再试");
        }
        Organization org = orgRepo.findFirstByServerSerialHashInForUpdate(serialCandidates)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "该设备序列号尚未在总部多单位管理平台登记"));
        boolean hmacVerified = verifyDeviceAuth(org, serialHash, authHeaders, true, true);
        Map<String, Object> result = TenantContext.runInTenant(org.getTenantId(), () -> new LinkedHashMap<>(licenseVoucherService.consumeMeteredPoints(
                org, body.points(), body.batchId(), body.billingMode(), body.detail(), "school_node"
        )));
        result.put("device_auth_verified", hmacVerified);
        result.put("org_id", org.getOrgId());
        return result;
    }

    private boolean hasNewLicenseSignature(String signedLicense, String installedSignature) {
        if (installedSignature == null) {
            return false;
        }
        try {
            String signature = objectMapper.readTree(signedLicense).path("signature").asText("");
            return !signature.isEmpty() && !signature.equals(installedSignature);
        } catch (JsonProcessingException e) {
            return false;
        }
    }

    private boolean isHeartbeatPersistDue(String prevHeartbeatAt) {
        if (prevHeartbeatAt == null || prevHeartbeatAt.isBlank()) return true;
        try {
            long ageSec = Duration.between(Instant.parse(prevHeartbeatAt), Instant.now()).getSeconds();
            return ageSec >= heartbeatDbPersistIntervalSeconds;
        } catch (Exception e) {
            return true;
        }
    }

    private boolean verifyDeviceAuth(
            Organization org,
            String serialHash,
            DeviceAuthHeaders h,
            boolean requireHmacIfSecretConfigured
    ) {
        return verifyDeviceAuth(org, serialHash, h, requireHmacIfSecretConfigured, false);
    }

    private boolean verifyDeviceAuth(
            Organization org,
            String serialHash,
            DeviceAuthHeaders h,
            boolean requireHmacIfSecretConfigured,
            boolean isWriteEndpoint
    ) {
        boolean hasConfiguredSecret = org.getDeviceSecret() != null && !org.getDeviceSecret().isBlank();
        boolean strictModeOrg = "strict_hmac".equalsIgnoreCase(org.getDeviceAuthMode());
        boolean strict = strictModeOrg || (requireHmacIfSecretConfigured && hasConfiguredSecret);
        boolean hasSig = h != null && h.signature() != null && !h.signature().isBlank();
        if (!hasSig) {
            if (strict) {
                throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "该接口或学校已启用严格 HMAC 设备认证，缺少防重放签名头");
            }
            return false;
        }
        if (!hasConfiguredSecret) {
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
        String providedBodySha = (h.bodySha256() != null && !h.bodySha256().isBlank())
                ? h.bodySha256().trim().toLowerCase()
                : null;
        // P2-15: Enforce X-YQ-Body-SHA256 on ALL strict write requests (both strict_hmac orgs and hybrid /meter-consume with secret)
        if (providedBodySha == null && strict && isWriteEndpoint && requireBodyShaOnStrictWrite) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "严格写接口已启用请求体完整性校验，缺少 X-YQ-Body-SHA256 请求头");
        }
        String canonical;
        if (providedBodySha != null) {
            String rawBodySha = (h.rawBodyBytes() != null)
                    ? DbEncryptionEngine.sha256Hex(h.rawBodyBytes())
                    : null;
            String canonicalBodySha = (h.bodyPayload() != null)
                    ? DbEncryptionEngine.sha256Hex(
                            cryptoService.toCanonicalJson(objectMapper.valueToTree(h.bodyPayload()))
                                    .getBytes(StandardCharsets.UTF_8))
                    : null;
            if (rawBodySha == null && canonicalBodySha == null) {
                throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "缺少请求体上下文，无法验证 X-YQ-Body-SHA256");
            }
            byte[] providedBytes = providedBodySha.getBytes(StandardCharsets.UTF_8);
            boolean matchesRaw = rawBodySha != null
                    && MessageDigest.isEqual(rawBodySha.getBytes(StandardCharsets.UTF_8), providedBytes);
            boolean matchesCanonical = canonicalBodySha != null
                    && MessageDigest.isEqual(canonicalBodySha.getBytes(StandardCharsets.UTF_8), providedBytes);
            if (!matchesRaw && !matchesCanonical) {
                throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "请求体摘要校验失败（X-YQ-Body-SHA256 不匹配）");
            }
            canonical = h.method().toUpperCase() + "\n" + h.path() + "\n" + tsSec + "\n" + h.nonce().trim()
                    + "\n" + org.getServerSerial().toUpperCase() + "\n" + providedBodySha;
        } else {
            canonical = h.method().toUpperCase() + "\n" + h.path() + "\n" + tsSec + "\n" + h.nonce().trim()
                    + "\n" + org.getServerSerial().toUpperCase();
        }
        if (!encryptionEngine.verifyDeviceHmac(org.getDeviceSecret(), canonical, h.signature())) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "校端设备 HMAC 签名校验失败");
        }
        if (!redisMiddleware.consumeDeviceNonce(serialHash, h.nonce())) {
            throw new BusinessException(ErrorCode.DEVICE_AUTH_FAILED, "检测到重放请求 Nonce，已拦截");
        }
        return true;
    }

    private Map<String, Object> buildSignedTeacherRoster(Organization org, String now) {
        List<SchoolTeacher> rows = teacherRepo.findByOrgIdOrderByCreatedAtAsc(org.getOrgId());
        List<Map<String, Object>> list = new ArrayList<>(rows.size());
        for (SchoolTeacher t : rows) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("uid", t.getUid());
            item.put("username", t.getUsername());
            item.put("display_name", t.getDisplayName());
            item.put("password_hash", t.getPasswordHash());
            item.put("active", t.isActive());
            item.put("updated_at", t.getUpdatedAt());
            list.add(item);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("org_id", org.getOrgId());
        payload.put("server_serial", org.getServerSerial());
        payload.put("synced_at", now);
        payload.put("teachers", list);

        Map<String, Object> wrapper = new LinkedHashMap<>();
        wrapper.put("format", "yq-teacher-roster-v1");
        wrapper.put("payload", payload);
        wrapper.put("signature", cryptoService.signCanonical(payload));
        return wrapper;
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
