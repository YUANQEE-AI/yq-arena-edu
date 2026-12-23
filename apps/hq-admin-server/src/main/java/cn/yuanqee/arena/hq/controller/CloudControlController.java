package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.dto.HqDtos.DispatchCommandRequest;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import cn.yuanqee.arena.hq.service.VaultMaintenanceService;
import cn.yuanqee.arena.hq.util.StringSupport;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "云端远程控制、加密存储与 Redis 中间件", description = "云控指令派发回执、PostgreSQL 非明文文件库、在线密钥轮换与 Redis 监控")
public class CloudControlController {

    private final DeviceHeartbeatService deviceHeartbeatService;
    private final VaultMaintenanceService vaultMaintenanceService;

    public CloudControlController(
            DeviceHeartbeatService deviceHeartbeatService,
            VaultMaintenanceService vaultMaintenanceService
    ) {
        this.deviceHeartbeatService = deviceHeartbeatService;
        this.vaultMaintenanceService = vaultMaintenanceService;
    }

    @GetMapping("/control/overview")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取纳管校端控制态与分页控制指令队列")
    public Map<String, Object> controlOverview(
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "50") int size
    ) {
        return deviceHeartbeatService.buildControlOverview(page, size);
    }

    @PostMapping("/control/commands")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Idempotent(prefix = "dispatch_cmd", ttlSeconds = 5, message = "控制指令已派发，请勿重复提交")
    @AuditAction(action = "dispatch_cmd")
    @Operation(summary = "单校或批量派发云端远程控制指令")
    public Map<String, Object> dispatchCommands(
            HttpServletRequest req,
            @Valid @RequestBody DispatchCommandRequest body
    ) {
        return deviceHeartbeatService.dispatchControlCommandsBatch(body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/control/commands/{commandId}/cancel")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "撤销尚未执行的待送达云控指令")
    public Map<String, Object> cancelCommand(
            HttpServletRequest req,
            @PathVariable String commandId
    ) {
        return deviceHeartbeatService.cancelCommand(commandId, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/vault/status")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "获取加密 PostgreSQL、Flyway 迁移、密文文件库与 Redis 遥测状态")
    public Map<String, Object> vaultStatus() {
        return vaultMaintenanceService.buildVaultStatus();
    }

    @PostMapping("/vault/redis/flush-cache")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "手动清空 Redis 业务缓存")
    public Map<String, Object> flushRedisCache(HttpServletRequest req) {
        return vaultMaintenanceService.flushRedisCache(AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/vault/rotate-encryption")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "rotate_enc", ttlSeconds = 15, message = "密钥重加密正在执行，请勿重复触发")
    @AuditAction(action = "rotate_enc")
    @Operation(summary = "在线全库重加密迁移至当前激活主密钥版本（仅超级管理员）")
    public Map<String, Object> rotateEncryption(HttpServletRequest req) {
        return vaultMaintenanceService.rotateAllEncryptedData(AuthRequestContext.currentClaims(req).username());
    }

    @PostMapping("/vault/migrate-storage")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "migrate_vault", ttlSeconds = 15, message = "密文文件迁移正在执行，请勿重复触发")
    @AuditAction(action = "migrate_vault_storage")
    @Operation(summary = "将 PostgreSQL BYTEA 中的非密钥密文文件批量迁移至外部 S3/MinIO 对象存储（仅超级管理员）")
    public Map<String, Object> migrateVaultStorage(HttpServletRequest req) {
        return vaultMaintenanceService.migrateVaultBlobsToExternal(AuthRequestContext.currentClaims(req).username());
    }

    @GetMapping("/vault/files/{fileId}/download")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "解密下载密文文件库中的授权/点卡凭证（严格禁止下载签名私钥）")
    public ResponseEntity<byte[]> downloadVaultFile(@PathVariable String fileId) {
        VaultMaintenanceService.VaultDownload file = vaultMaintenanceService.loadDownloadableVaultFile(fileId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(file.fileName()))
                .contentType(MediaType.parseMediaType(file.mimeType()))
                .body(file.bytes());
    }
}
