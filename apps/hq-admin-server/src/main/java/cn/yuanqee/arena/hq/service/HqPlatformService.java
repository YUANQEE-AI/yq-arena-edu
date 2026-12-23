package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.entity.CloudControlCommand;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.entity.PointVoucher;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;

/**
 * Compatibility facade delegating to focused domain services (AuditChain, LicenseVoucher, DeviceHeartbeat, VaultMaintenance).
 */
@Service
public class HqPlatformService {

    private final AuditChainService auditChainService;
    private final LicenseVoucherService licenseVoucherService;
    private final DeviceHeartbeatService deviceHeartbeatService;
    private final VaultMaintenanceService vaultMaintenanceService;

    public HqPlatformService(
            AuditChainService auditChainService,
            LicenseVoucherService licenseVoucherService,
            DeviceHeartbeatService deviceHeartbeatService,
            VaultMaintenanceService vaultMaintenanceService
    ) {
        this.auditChainService = auditChainService;
        this.licenseVoucherService = licenseVoucherService;
        this.deviceHeartbeatService = deviceHeartbeatService;
        this.vaultMaintenanceService = vaultMaintenanceService;
    }

    public record DeviceAuthHeaders(
            String method,
            String path,
            String timestamp,
            String nonce,
            String signature
    ) {
        DeviceHeartbeatService.DeviceAuthHeaders toHeartbeatHeaders() {
            return new DeviceHeartbeatService.DeviceAuthHeaders(method, path, timestamp, nonce, signature);
        }
    }

    public String nowIso() {
        return auditChainService.nowIso();
    }

    public void logAudit(String orgId, String schoolName, String actor, String role, String action, String detail) {
        auditChainService.logAudit(orgId, schoolName, actor, role, action, detail);
    }

    public Map<String, Object> verifyAuditChain() {
        return auditChainService.verifyAuditChain();
    }

    public List<Map<String, String>> parsePacksJson(String json) {
        return licenseVoucherService.parsePacksJson(json);
    }

    public Map<String, Object> parseJsonMap(String json) {
        return deviceHeartbeatService.parseJsonMap(json);
    }

    public String skuForLicenseType(String licenseType) {
        return licenseVoucherService.skuForLicenseType(licenseType);
    }

    public Map<String, Object> evaluateLicense(LicenseRecord lic) {
        return licenseVoucherService.evaluateLicense(lic);
    }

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
        return licenseVoucherService.issueLicense(
                org, licenseType, studentSeats, teacherAccounts, packIds,
                serviceStartDate, serviceEndDate, expireAt, watermarkText,
                countryCode, locale, tierLabel, actor
        );
    }

    public LicenseRecord resignLicense(LicenseRecord rec, String actor, String action, String detail) {
        return licenseVoucherService.resignLicense(rec, actor, action, detail);
    }

    public PointVoucher issueVoucher(Organization org, int points, String tierLabel, String note, String actor) {
        return licenseVoucherService.issueVoucher(org, points, tierLabel, note, actor);
    }

    public CloudControlCommand dispatchControlCommand(
            Organization org,
            String commandType,
            Map<String, Object> payload,
            String actor
    ) {
        return deviceHeartbeatService.dispatchControlCommand(org, commandType, payload, actor);
    }

    public Map<String, Object> acknowledgeCommand(
            String commandId,
            String serverSerial,
            String status,
            String message,
            DeviceAuthHeaders authHeaders
    ) {
        return deviceHeartbeatService.acknowledgeCommand(
                commandId, serverSerial, status, message,
                authHeaders != null ? authHeaders.toHeartbeatHeaders() : null
        );
    }

    public Map<String, Object> handleSchoolHeartbeat(
            String serverSerial,
            String clientVersion,
            Integer onlineSeats,
            String schoolNameHint,
            boolean silentPoll,
            DeviceAuthHeaders authHeaders
    ) {
        return handleSchoolHeartbeat(
                serverSerial, clientVersion, onlineSeats, schoolNameHint, silentPoll, null, authHeaders
        );
    }

    public Map<String, Object> handleSchoolHeartbeat(
            String serverSerial,
            String clientVersion,
            Integer onlineSeats,
            String schoolNameHint,
            boolean silentPoll,
            String installedLicenseSignature,
            DeviceAuthHeaders authHeaders
    ) {
        return deviceHeartbeatService.handleSchoolHeartbeat(
                serverSerial, clientVersion, onlineSeats, schoolNameHint, silentPoll, installedLicenseSignature,
                authHeaders != null ? authHeaders.toHeartbeatHeaders() : null
        );
    }

    public Map<String, Object> serializeLicense(LicenseRecord lic) {
        return licenseVoucherService.serializeLicense(lic);
    }

    public Map<String, Object> rotateAllEncryptedData(String actor) {
        return vaultMaintenanceService.rotateAllEncryptedData(actor);
    }

    public Map<String, Object> serializeCommand(CloudControlCommand cmd) {
        return deviceHeartbeatService.serializeCommand(cmd);
    }
}
