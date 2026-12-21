package cn.yuanqee.arena.hq.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Asynchronous alert notification engine running on Java 21 Virtual Threads.
 * Supports DingTalk, Feishu, WeCom, generic JSON webhooks and optional SMTP mail,
 * protected by Redis-backed cooldown deduplication to prevent alert storms.
 */
@Service
public class AlertDispatchService {

    private static final Logger log = LoggerFactory.getLogger(AlertDispatchService.class);
    private static final int MAX_DISPATCH_HISTORY = 20;

    private final SystemMonitoringService monitoringService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;
    private final ObjectProvider<JavaMailSender> mailSenderProvider;
    private final ObjectProvider<AlertDispatchService> selfProvider;

    private final boolean enabled;
    private final String webhookUrl;
    private final String webhookType;
    private final String mailTo;
    private final String mailFrom;
    private final long cooldownMinutes;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(4))
            .build();

    private final ConcurrentLinkedDeque<Map<String, Object>> recentDispatches = new ConcurrentLinkedDeque<>();
    private final AtomicLong totalSent = new AtomicLong();
    private final AtomicLong totalDryRun = new AtomicLong();
    private final AtomicLong totalFailed = new AtomicLong();

    public AlertDispatchService(
            SystemMonitoringService monitoringService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper,
            ObjectProvider<JavaMailSender> mailSenderProvider,
            ObjectProvider<AlertDispatchService> selfProvider,
            @Value("${yq.hq.alert.enabled:true}") boolean enabled,
            @Value("${yq.hq.alert.webhook-url:}") String webhookUrl,
            @Value("${yq.hq.alert.webhook-type:generic}") String webhookType,
            @Value("${yq.hq.alert.mail-to:}") String mailTo,
            @Value("${spring.mail.username:}") String mailFrom,
            @Value("${yq.hq.alert.cooldown-minutes:30}") long cooldownMinutes
    ) {
        this.monitoringService = monitoringService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
        this.mailSenderProvider = mailSenderProvider;
        this.selfProvider = selfProvider;
        this.enabled = enabled;
        this.webhookUrl = webhookUrl != null ? webhookUrl.trim() : "";
        this.webhookType = webhookType != null ? webhookType.trim().toLowerCase() : "generic";
        this.mailTo = mailTo != null ? mailTo.trim() : "";
        this.mailFrom = mailFrom != null ? mailFrom.trim() : "";
        this.cooldownMinutes = Math.max(1, cooldownMinutes);
    }

    @Scheduled(fixedDelay = 60000, initialDelay = 30000)
    public void evaluateAndNotify() {
        if (!enabled) return;
        boolean hasExternalChannel = !webhookUrl.isEmpty() || isMailConfigured();
        if (!hasExternalChannel) return;

        try {
            Map<String, Object> snap = monitoringService.buildSnapshot();
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> alerts = (List<Map<String, Object>>) snap.getOrDefault("alerts", List.of());
            for (Map<String, Object> alert : alerts) {
                String severity = String.valueOf(alert.getOrDefault("severity", "info"));
                if (!"critical".equals(severity) && !"warn".equals(severity)) continue;
                String id = String.valueOf(alert.getOrDefault("id", "unknown"));
                String cooldownKey = severity + ":" + id;
                if (!redisMiddleware.tryConsumeAlertCooldown(cooldownKey, Duration.ofMinutes(cooldownMinutes))) {
                    continue;
                }
                AlertDispatchService proxy = selfProvider.getIfAvailable();
                (proxy != null ? proxy : this).dispatchAsync(
                        id,
                        severity,
                        String.valueOf(alert.getOrDefault("source", "系统监控")),
                        String.valueOf(alert.getOrDefault("title", "系统告警")),
                        String.valueOf(alert.getOrDefault("detail", ""))
                );
            }
        } catch (Exception e) {
            log.warn("Scheduled alert evaluation warning: {}", e.getMessage());
        }
    }

    @Async
    public void dispatchAsync(String id, String severity, String source, String title, String detail) {
        deliverNow(id, severity, source, title, detail);
    }

    public Map<String, Object> dispatchManualTest(String actor) {
        String title = "监控告警通道连通测试";
        String detail = "由管理员 " + actor + " 手动发起通道自检（当前线程：" + Thread.currentThread() + "）";
        return deliverNow("manual_test_" + System.currentTimeMillis(), "info", "总管理端", title, detail);
    }

    private Map<String, Object> deliverNow(String id, String severity, String source, String title, String detail) {
        String ts = Instant.now().toString();
        boolean webhookConfigured = !webhookUrl.isEmpty();
        boolean mailConfigured = isMailConfigured();

        if (!webhookConfigured && !mailConfigured) {
            totalDryRun.incrementAndGet();
            Map<String, Object> rec = recordDispatch(id, "dry_run", severity, source, title, "未配置 Webhook/邮件通道，已演练记录", ts);
            log.info("ALERT_DRY_RUN severity={} source={} title={} detail={}", severity, source, title, detail);
            return rec;
        }

        List<String> channels = new ArrayList<>();
        List<String> errors = new ArrayList<>();

        if (webhookConfigured) {
            try {
                sendWebhook(severity, source, title, detail, ts);
                channels.add("webhook:" + webhookType);
            } catch (Exception e) {
                errors.add("webhook(" + e.getMessage() + ")");
                log.warn("Alert webhook delivery failed: {}", e.getMessage());
            }
        }

        if (mailConfigured) {
            try {
                sendMail(severity, source, title, detail, ts);
                channels.add("mail");
            } catch (Exception e) {
                errors.add("mail(" + e.getMessage() + ")");
                log.warn("Alert mail delivery failed: {}", e.getMessage());
            }
        }

        if (!channels.isEmpty() && errors.isEmpty()) {
            totalSent.incrementAndGet();
            return recordDispatch(id, "sent", severity, source, title, "已送达：" + String.join(", ", channels), ts);
        }
        totalFailed.incrementAndGet();
        return recordDispatch(id, "failed", severity, source, title, "推送异常：" + String.join("; ", errors), ts);
    }

    private void sendWebhook(String severity, String source, String title, String detail, String ts) throws Exception {
        String text = String.format("[%s] %s · %s\n%s\n时间：%s", severity.toUpperCase(), source, title, detail, ts);
        Map<String, Object> payload = switch (webhookType) {
            case "dingtalk" -> Map.of(
                    "msgtype", "markdown",
                    "markdown", Map.of("title", "[YQ Arena] " + title, "text", "### " + title + "\n- 来源：" + source + "\n- 级别：" + severity + "\n- 详情：" + detail + "\n- 时间：" + ts)
            );
            case "feishu" -> Map.of(
                    "msg_type", "text",
                    "content", Map.of("text", "[YQ Arena] " + text)
            );
            case "wecom" -> Map.of(
                    "msgtype", "markdown",
                    "markdown", Map.of("content", "**[YQ Arena] " + title + "**\n> 来源：" + source + "\n> 级别：" + severity + "\n> 详情：" + detail)
            );
            default -> Map.of(
                    "service", "yq-hq-admin-server",
                    "severity", severity,
                    "source", source,
                    "title", title,
                    "detail", detail,
                    "timestamp", ts
            );
        };

        String json = objectMapper.writeValueAsString(payload);
        HttpRequest req = HttpRequest.newBuilder(URI.create(webhookUrl))
                .timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();
        HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new IllegalStateException("HTTP " + resp.statusCode());
        }
    }

    private void sendMail(String severity, String source, String title, String detail, String ts) {
        JavaMailSender sender = mailSenderProvider.getIfAvailable();
        if (sender == null) throw new IllegalStateException("JavaMailSender unavailable");
        SimpleMailMessage msg = new SimpleMailMessage();
        if (!mailFrom.isEmpty()) msg.setFrom(mailFrom);
        msg.setTo(mailTo.split(","));
        msg.setSubject("[YQ Arena 告警][" + severity.toUpperCase() + "] " + title);
        msg.setText("来源：" + source + "\n级别：" + severity + "\n详情：" + detail + "\n时间：" + ts);
        sender.send(msg);
    }

    private boolean isMailConfigured() {
        return !mailTo.isEmpty() && mailSenderProvider.getIfAvailable() != null;
    }

    private Map<String, Object> recordDispatch(
            String id, String status, String severity, String source, String title, String message, String ts
    ) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("status", status);
        m.put("severity", severity);
        m.put("source", source);
        m.put("title", title);
        m.put("message", message);
        m.put("virtual_thread", Thread.currentThread().isVirtual());
        m.put("ts", ts);
        recentDispatches.addFirst(m);
        while (recentDispatches.size() > MAX_DISPATCH_HISTORY) {
            recentDispatches.pollLast();
        }
        return m;
    }

    public Map<String, Object> getStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", enabled);
        m.put("webhook_configured", !webhookUrl.isEmpty());
        m.put("webhook_type", webhookType);
        m.put("mail_configured", isMailConfigured());
        m.put("cooldown_minutes", cooldownMinutes);
        m.put("total_sent", totalSent.get());
        m.put("total_dry_run", totalDryRun.get());
        m.put("total_failed", totalFailed.get());
        m.put("recent_dispatches", new ArrayList<>(recentDispatches));
        return m;
    }
}
