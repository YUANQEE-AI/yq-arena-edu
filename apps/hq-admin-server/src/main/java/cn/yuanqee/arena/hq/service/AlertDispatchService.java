package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.AsyncOutboxRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import net.javacrumbs.shedlock.spring.annotation.SchedulerLock;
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
 * Asynchronous alert notification engine running on Java 21 Virtual Threads,
 * protected by ShedLock distributed scheduler locks, Redis cooldown deduplication,
 * and a PostgreSQL-encrypted persistent Outbox queue with exponential backoff retries.
 */
@Service
public class AlertDispatchService {

    private static final Logger log = LoggerFactory.getLogger(AlertDispatchService.class);
    private static final int MAX_DISPATCH_HISTORY = 20;
    private static final long[] BACKOFF_SECONDS = {60L, 300L, 900L, 3600L};

    private final SystemMonitoringService monitoringService;
    private final RedisMiddlewareService redisMiddleware;
    private final AsyncOutboxRepository outboxRepo;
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
            AsyncOutboxRepository outboxRepo,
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
        this.outboxRepo = outboxRepo;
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
    @SchedulerLock(name = "hq_alert_evaluator", lockAtMostFor = "PT55S", lockAtLeastFor = "PT20S")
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

    @Scheduled(fixedDelay = 30000, initialDelay = 20000)
    @SchedulerLock(name = "hq_outbox_retry_worker", lockAtMostFor = "PT45S", lockAtLeastFor = "PT10S")
    public void processRetryOutbox() {
        if (!enabled) return;
        String nowIso = Instant.now().toString();
        try {
            List<AsyncOutboxEvent> due = outboxRepo.findTop50ByStatusInOrderByCreatedAtAsc(List.of("pending", "retry_wait"));
            for (AsyncOutboxEvent ev : due) {
                if (ev.getNextRetryAt() != null && ev.getNextRetryAt().compareTo(nowIso) > 0) {
                    continue;
                }
                AlertDispatchService proxy = selfProvider.getIfAvailable();
                (proxy != null ? proxy : this).deliverOutboxEventAsync(ev.getEventId());
            }
        } catch (Exception e) {
            log.warn("Outbox retry worker warning: {}", e.getMessage());
        }
    }

    @Async
    public void dispatchAsync(String id, String severity, String source, String title, String detail) {
        AsyncOutboxEvent ev = persistOutbox(id, severity, source, title, detail);
        deliverOutboxEvent(ev);
    }

    @Async
    public void deliverOutboxEventAsync(String eventId) {
        outboxRepo.findById(eventId).ifPresent(this::deliverOutboxEvent);
    }

    public Map<String, Object> dispatchManualTest(String actor) {
        String title = "监控告警通道连通测试";
        String detail = "由管理员 " + actor + " 手动发起通道自检（当前线程：" + Thread.currentThread() + "）";
        AsyncOutboxEvent ev = persistOutbox("manual_test_" + System.currentTimeMillis(), "info", "总管理端", title, detail);
        return deliverOutboxEvent(ev);
    }

    public Map<String, Object> retryOutboxEvent(String eventId) {
        AsyncOutboxEvent ev = outboxRepo.findById(eventId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Outbox 异步告警记录不存在"));
        ev.setStatus("pending");
        ev.setNextRetryAt(null);
        ev.setUpdatedAt(Instant.now().toString());
        outboxRepo.save(ev);
        return deliverOutboxEvent(ev);
    }

    private AsyncOutboxEvent persistOutbox(String dedupeKey, String severity, String source, String title, String detail) {
        String now = Instant.now().toString();
        AsyncOutboxEvent ev = new AsyncOutboxEvent();
        ev.setEventId("OUT-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase());
        ev.setTopic("alert_dispatch");
        ev.setDedupeKey(dedupeKey);
        ev.setSeverity(severity);
        ev.setSource(source);
        ev.setTitle(title);
        try {
            ev.setPayloadJson(objectMapper.writeValueAsString(Map.of(
                    "severity", severity,
                    "source", source,
                    "title", title,
                    "detail", detail
            )));
        } catch (Exception e) {
            ev.setPayloadJson("{\"detail\":\"\"}");
        }
        ev.setStatus("pending");
        ev.setAttempts(0);
        ev.setMaxAttempts(5);
        ev.setCreatedAt(now);
        ev.setUpdatedAt(now);
        return outboxRepo.save(ev);
    }

    private Map<String, Object> deliverOutboxEvent(AsyncOutboxEvent ev) {
        String ts = Instant.now().toString();
        ev.setAttempts(ev.getAttempts() + 1);
        ev.setUpdatedAt(ts);

        String detail = "";
        try {
            Map<String, Object> payload = objectMapper.readValue(ev.getPayloadJson(), new TypeReference<>() {});
            detail = String.valueOf(payload.getOrDefault("detail", ""));
        } catch (Exception ignored) {}

        boolean webhookConfigured = !webhookUrl.isEmpty();
        boolean mailConfigured = isMailConfigured();

        if (!webhookConfigured && !mailConfigured) {
            ev.setStatus("dry_run");
            ev.setLastError(null);
            ev.setNextRetryAt(null);
            outboxRepo.save(ev);
            totalDryRun.incrementAndGet();
            Map<String, Object> rec = recordDispatch(ev.getEventId(), "dry_run", ev.getSeverity(), ev.getSource(),
                    ev.getTitle(), "未配置 Webhook/邮件通道，已持久化演练记录", ts);
            log.info("ALERT_DRY_RUN eventId={} severity={} source={} title={}", ev.getEventId(), ev.getSeverity(), ev.getSource(), ev.getTitle());
            return rec;
        }

        List<String> channels = new ArrayList<>();
        List<String> errors = new ArrayList<>();

        if (webhookConfigured) {
            try {
                sendWebhook(ev.getSeverity(), ev.getSource(), ev.getTitle(), detail, ts);
                channels.add("webhook:" + webhookType);
            } catch (Exception e) {
                errors.add("webhook(" + e.getMessage() + ")");
                log.warn("Alert webhook delivery failed [eventId={}]: {}", ev.getEventId(), e.getMessage());
            }
        }

        if (mailConfigured) {
            try {
                sendMail(ev.getSeverity(), ev.getSource(), ev.getTitle(), detail, ts);
                channels.add("mail");
            } catch (Exception e) {
                errors.add("mail(" + e.getMessage() + ")");
                log.warn("Alert mail delivery failed [eventId={}]: {}", ev.getEventId(), e.getMessage());
            }
        }

        if (!channels.isEmpty() && errors.isEmpty()) {
            ev.setStatus("sent");
            ev.setLastError(null);
            ev.setNextRetryAt(null);
            outboxRepo.save(ev);
            totalSent.incrementAndGet();
            return recordDispatch(ev.getEventId(), "sent", ev.getSeverity(), ev.getSource(),
                    ev.getTitle(), "已送达：" + String.join(", ", channels), ts);
        }

        String errSummary = String.join("; ", errors);
        ev.setLastError(errSummary);
        if (ev.getAttempts() >= ev.getMaxAttempts()) {
            ev.setStatus("dead_letter");
            ev.setNextRetryAt(null);
        } else {
            ev.setStatus("retry_wait");
            long delaySec = BACKOFF_SECONDS[Math.min(ev.getAttempts() - 1, BACKOFF_SECONDS.length - 1)];
            ev.setNextRetryAt(Instant.now().plusSeconds(delaySec).toString());
        }
        outboxRepo.save(ev);
        totalFailed.incrementAndGet();
        return recordDispatch(ev.getEventId(), ev.getStatus(), ev.getSeverity(), ev.getSource(),
                ev.getTitle(), "推送异常（第 " + ev.getAttempts() + "/" + ev.getMaxAttempts() + " 次）：" + errSummary, ts);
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
        Map<String, Object> outbox = new LinkedHashMap<>();
        outbox.put("pending", outboxRepo.countByStatus("pending"));
        outbox.put("retry_wait", outboxRepo.countByStatus("retry_wait"));
        outbox.put("dead_letter", outboxRepo.countByStatus("dead_letter"));
        outbox.put("sent", outboxRepo.countByStatus("sent"));
        outbox.put("dry_run", outboxRepo.countByStatus("dry_run"));
        outbox.put("recent", outboxRepo.findTop30ByOrderByCreatedAtDesc().stream().limit(10).map(ev -> {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("event_id", ev.getEventId());
            row.put("severity", ev.getSeverity());
            row.put("source", ev.getSource());
            row.put("title", ev.getTitle());
            row.put("status", ev.getStatus());
            row.put("attempts", ev.getAttempts());
            row.put("max_attempts", ev.getMaxAttempts());
            row.put("next_retry_at", ev.getNextRetryAt());
            row.put("last_error", ev.getLastError());
            row.put("updated_at", ev.getUpdatedAt());
            return row;
        }).toList());

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", enabled);
        m.put("webhook_configured", !webhookUrl.isEmpty());
        m.put("webhook_type", webhookType);
        m.put("mail_configured", isMailConfigured());
        m.put("cooldown_minutes", cooldownMinutes);
        m.put("total_sent", totalSent.get());
        m.put("total_dry_run", totalDryRun.get());
        m.put("total_failed", totalFailed.get());
        m.put("outbox", outbox);
        m.put("recent_dispatches", new ArrayList<>(recentDispatches));
        return m;
    }
}
