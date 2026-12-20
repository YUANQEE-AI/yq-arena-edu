package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.service.HqPlatformService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/online")
public class OnlineVerifyController {

    private final HqPlatformService platformService;

    public OnlineVerifyController(HqPlatformService platformService) {
        this.platformService = platformService;
    }

    @PostMapping({"/heartbeat", "/verify"})
    public ResponseEntity<Map<String, Object>> heartbeat(@RequestBody Map<String, Object> body) {
        String serial = body.get("server_serial") != null ? String.valueOf(body.get("server_serial")).trim().toUpperCase() : "";
        if (serial.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "缺少 server_serial 参数"));
        }
        String clientVer = body.get("client_version") != null ? String.valueOf(body.get("client_version")).trim() : null;
        Integer onlineSeats = null;
        if (body.get("online_seats") != null) {
            try {
                onlineSeats = Integer.parseInt(String.valueOf(body.get("online_seats")));
            } catch (Exception ignored) {}
        }
        String schoolHint = body.get("school_name") != null ? String.valueOf(body.get("school_name")).trim() : null;
        boolean silentPoll = Boolean.TRUE.equals(body.get("silent"));
        Map<String, Object> result = platformService.handleSchoolHeartbeat(serial, clientVer, onlineSeats, schoolHint, silentPoll);
        if (Boolean.TRUE.equals(result.get("rate_limited"))) {
            return ResponseEntity.status(429).body(result);
        }
        return ResponseEntity.ok(result);
    }

    @PostMapping("/commands/{commandId}/ack")
    public ResponseEntity<Map<String, Object>> ackCommand(
            @PathVariable String commandId,
            @RequestBody Map<String, Object> body
    ) {
        String serial = body.get("server_serial") != null ? String.valueOf(body.get("server_serial")).trim().toUpperCase() : "";
        if (serial.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("ok", false, "message", "缺少 server_serial 参数"));
        }
        String status = body.get("status") != null ? String.valueOf(body.get("status")).trim() : "acked";
        String message = body.get("message") != null ? String.valueOf(body.get("message")).trim() : "校端已执行完成";
        Map<String, Object> result = platformService.acknowledgeCommand(commandId, serial, status, message);
        if (Boolean.FALSE.equals(result.get("ok"))) {
            return ResponseEntity.badRequest().body(result);
        }
        return ResponseEntity.ok(result);
    }
}
