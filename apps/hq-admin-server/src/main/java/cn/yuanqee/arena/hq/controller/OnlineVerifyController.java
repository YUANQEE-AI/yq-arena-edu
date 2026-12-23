package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.dto.HqDtos.CommandAckRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.LicenseApplyRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.MeterConsumeRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.SchoolHeartbeatRequest;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import cn.yuanqee.arena.hq.service.LicenseApplicationService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/online")
@Tag(name = "校端联网心跳与云控回执", description = "支持设备专属 HMAC-SHA256 防重放签名校验的校端双向同步通道与自助许可申请")
public class OnlineVerifyController {

    public static final String HDR_TIMESTAMP = "X-YQ-Timestamp";
    public static final String HDR_NONCE = "X-YQ-Nonce";
    public static final String HDR_SIGNATURE = "X-YQ-Signature";
    public static final String HDR_BODY_SHA256 = "X-YQ-Body-SHA256";

    private final DeviceHeartbeatService deviceHeartbeatService;
    private final LicenseApplicationService licenseApplicationService;

    public OnlineVerifyController(
            DeviceHeartbeatService deviceHeartbeatService,
            LicenseApplicationService licenseApplicationService
    ) {
        this.deviceHeartbeatService = deviceHeartbeatService;
        this.licenseApplicationService = licenseApplicationService;
    }

    @PostMapping("/license-apply")
    @Operation(summary = "校端凭本机设备序列号在线提交许可申请（幂等更新待审核记录）")
    public ResponseEntity<Map<String, Object>> applyLicense(@Valid @RequestBody LicenseApplyRequest body) {
        return ResponseEntity.ok(licenseApplicationService.submitApplication(body));
    }

    @GetMapping("/license-apply/status")
    @Operation(summary = "校端查询本机序列号许可申请审批状态")
    public ResponseEntity<Map<String, Object>> applyStatus(@RequestParam("server_serial") String serverSerial) {
        return ResponseEntity.ok(licenseApplicationService.queryStatusBySerial(serverSerial));
    }

    @PostMapping({"/heartbeat", "/verify"})
    @Operation(summary = "校端心跳上报、授权核验与云控指令拉取（支持防重放 HMAC 签名）")
    public ResponseEntity<Map<String, Object>> heartbeat(
            HttpServletRequest req,
            @Valid @RequestBody SchoolHeartbeatRequest body
    ) {
        String serial = body.serverSerial().trim().toUpperCase();
        Map<String, Object> result = deviceHeartbeatService.handleSchoolHeartbeat(
                serial,
                body.clientVersion(),
                body.onlineSeats(),
                body.schoolName(),
                Boolean.TRUE.equals(body.silent()),
                body.installedLicenseSignature(),
                buildAuthHeaders(req, body)
        );
        if (Boolean.TRUE.equals(result.get("rate_limited"))) {
            return ResponseEntity.status(429).body(result);
        }
        return ResponseEntity.ok(result);
    }

    @PostMapping("/commands/{commandId}/ack")
    @Operation(summary = "校端上报云控指令执行回执（支持防重放 HMAC 签名）")
    public ResponseEntity<Map<String, Object>> ackCommand(
            HttpServletRequest req,
            @PathVariable String commandId,
            @Valid @RequestBody CommandAckRequest body
    ) {
        String serial = body.serverSerial().trim().toUpperCase();
        String status = body.status() != null && !body.status().isBlank() ? body.status().trim() : "acked";
        String message = body.message() != null && !body.message().isBlank() ? body.message().trim() : "校端已执行完成";
        Map<String, Object> result = deviceHeartbeatService.acknowledgeCommand(
                commandId,
                serial,
                status,
                message,
                buildAuthHeaders(req, body)
        );
        if (Boolean.FALSE.equals(result.get("ok"))) {
            return ResponseEntity.badRequest().body(result);
        }
        return ResponseEntity.ok(result);
    }

    @PostMapping("/meter-consume")
    @Operation(summary = "校端上报 EDU-Y1 计次点数消耗对账（按 batch_id 严格幂等扣点，支持 HMAC 防重放签名）")
    public ResponseEntity<Map<String, Object>> meterConsume(
            HttpServletRequest req,
            @Valid @RequestBody MeterConsumeRequest body
    ) {
        Map<String, Object> result = deviceHeartbeatService.handleMeterConsume(
                body,
                buildAuthHeaders(req, body)
        );
        if (Boolean.TRUE.equals(result.get("rate_limited"))) {
            return ResponseEntity.status(429).body(result);
        }
        return ResponseEntity.ok(result);
    }

    private static DeviceHeartbeatService.DeviceAuthHeaders buildAuthHeaders(HttpServletRequest req, Object body) {
        return new DeviceHeartbeatService.DeviceAuthHeaders(
                req.getMethod(),
                canonicalApiPath(req),
                req.getHeader(HDR_TIMESTAMP),
                req.getHeader(HDR_NONCE),
                req.getHeader(HDR_SIGNATURE),
                req.getHeader(HDR_BODY_SHA256),
                body
        );
    }

    private static String canonicalApiPath(HttpServletRequest req) {
        String path = req.getServletPath();
        String ctx = req.getContextPath();
        if (path == null || path.isBlank()) {
            String uri = req.getRequestURI();
            if (uri != null && ctx != null && !ctx.isEmpty() && uri.startsWith(ctx)) {
                path = uri.substring(ctx.length());
            } else {
                path = uri != null ? uri : "";
            }
        } else if (ctx != null && !ctx.isEmpty() && path.startsWith(ctx + "/")) {
            path = path.substring(ctx.length());
        }
        return path;
    }
}
