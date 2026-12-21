package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.dto.HqDtos.CommandAckRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.SchoolHeartbeatRequest;
import cn.yuanqee.arena.hq.service.DeviceHeartbeatService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/online")
@Tag(name = "校端联网心跳与云控回执", description = "支持设备专属 HMAC-SHA256 防重放签名校验的校端双向同步通道")
public class OnlineVerifyController {

    public static final String HDR_TIMESTAMP = "X-YQ-Timestamp";
    public static final String HDR_NONCE = "X-YQ-Nonce";
    public static final String HDR_SIGNATURE = "X-YQ-Signature";

    private final DeviceHeartbeatService deviceHeartbeatService;

    public OnlineVerifyController(DeviceHeartbeatService deviceHeartbeatService) {
        this.deviceHeartbeatService = deviceHeartbeatService;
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
                new DeviceHeartbeatService.DeviceAuthHeaders(
                        req.getMethod(),
                        "/api/v1/online/heartbeat",
                        req.getHeader(HDR_TIMESTAMP),
                        req.getHeader(HDR_NONCE),
                        req.getHeader(HDR_SIGNATURE)
                )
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
                new DeviceHeartbeatService.DeviceAuthHeaders(
                        req.getMethod(),
                        "/api/v1/online/commands/" + commandId + "/ack",
                        req.getHeader(HDR_TIMESTAMP),
                        req.getHeader(HDR_NONCE),
                        req.getHeader(HDR_SIGNATURE)
                )
        );
        if (Boolean.FALSE.equals(result.get("ok"))) {
            return ResponseEntity.badRequest().body(result);
        }
        return ResponseEntity.ok(result);
    }
}
