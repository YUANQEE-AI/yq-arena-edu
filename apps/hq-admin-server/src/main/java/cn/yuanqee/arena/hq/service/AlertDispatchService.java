package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceRoutingContext;
import cn.yuanqee.arena.hq.entity.AsyncOutboxEvent;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.AsyncOutboxRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.resilience4j.bulkhead.Bulkhead;
import io.github.resilience4j.bulkhead.BulkheadRegistry;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import net.javacrumbs.shedlock.spring.annotation.SchedulerLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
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
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate txTemplate;
    private final boolean isPostgreSql;
    private final CircuitBreaker webhookCircuitBreaker;
    private final CircuitBreaker mailCircuitBreaker;
    private final Bulkhead webhookBulkhead;
    private final Bulkhead mailBulkhead;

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
            CircuitBreakerRegistry circuitBreakerRegistry,
            BulkheadRegistry bulkheadRegistry,
            JdbcTemplate jdbcTemplate,
            DataSource dataSource,
            PlatformTransactionManager txManager,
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
        this.jdbcTemplate = jdbcTemplate;
        this.txTemplate = new TransactionTemplate(txManager);
        this.isPostgreSql = detectPostgreSql(dataSource);
        this.webhookCircuitBreaker = circuitBreakerRegistry.circuitBreaker("alertWebhook");
        this.mailCircuitBreaker = circuitBreakerRegistry.circuitBreaker("alertMail");
        this.webhookBulkhead = bulkheadRegistry.bulkhead("alertWebhook");
        this.mailBulkhead = bulkheadRegistry.bulkhead("alertMail");
        this.enabled = enabled;
        this.webhookUrl = webhookUrl != null ? webhookUrl.trim() : "";
        this.webhookType = webhookType != null ? webhookType.trim().toLowerCase() : "generic";
        this.mailTo = mailTo != null ? mailTo.trim() : "";
        this.mailFrom = mailFrom != null ? mailFrom.trim() : "";
        this.cooldownMinutes = Math.max(1, cooldownMinutes);
    }

    private static boolean detectPostgreSql(DataSource dataSource) {
        try (Connection conn = dataSource.getConnection()) {
            String name = conn.getMetaData().getDatabaseProductName();
            return name != null && name.toLowerCase().contains("postgresql");
        } catch (Exception e) {
            return false;
        }
    }

    @Scheduled(fixedDelay = 60000, initialDelay = 30000)
    @SchedulerLock(name = "hq_alert_evaluator", lockAtMostFor = "PT55S", lockAtLeastFor = "PT20S")
    public void evaluateAndNotify() {
        if (!enabled) return;
        boolean hasExternalChannel = !webhookUrl.isEmpty() || isMailConfigured();
        if (!hasExternalChannel) return;

        try {
            // P2-13: Evaluate monitoring snapshot on PRIMARY to avoid stale replica false-positive alerts
            Map<String, Object> snap = DataSourceRoutingContext.executeOnPrimary(monitoringService::buildSnapshot);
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
        try {
            recoverStaleProcessingEvents(Duration.ofMinutes(5));
            List<String> claimedIds = claimDueOutboxEvents(50);
            AlertDispatchService proxy = selfProvider.getIfAvailable();
            AlertDispatchService target = proxy != null ? proxy : this;
            for (String eventId : claimedIds) {
                target.deliverOutboxEventAsync(eventId);
            }
        } catch (Exception e) {
            log.warn("Outbox retry worker warning: {}", e.getMessage());
        }
    }

    /**
     * Atomically claims due Outbox events into 'processing' state.
     * Uses PostgreSQL UPDATE ... FOR UPDATE SKIP LOCKED RETURNING for multi-worker concurrency;
     * uses transactional SELECT ... FOR UPDATE + UPDATE fallback on H2 test databases.
     */
    public List<String> claimDueOutboxEvents(int batchSize) {
        int safeLimit = Math.max(1, Math.min(200, batchSize));
        String nowIso = Instant.now().toString();
        List<String> claimed = txTemplate.execute(status -> {
            if (isPostgreSql) {
                return jdbcTemplate.queryForList("""
                        UPDATE hq_async_outbox
                        SET status = 'processing', updated_at = ?
                        WHERE event_id IN (
                            SELECT event_id FROM hq_async_outbox
                            WHERE status IN ('pending', 'retry_wait')
                              AND (next_retry_at IS NULL OR next_retry_at <= ?)
                            ORDER BY created_at ASC
                            LIMIT ?
                            FOR UPDATE SKIP LOCKED
                        )
                        RETURNING event_id
                        """, String.class, nowIso, nowIso, safeLimit);
            }
            List<String> ids = jdbcTemplate.queryForList("""
                    SELECT event_id FROM hq_async_outbox
                    WHERE status IN ('pending', 'retry_wait')
                      AND (next_retry_at IS NULL OR next_retry_at <= ?)
                    ORDER BY created_at ASC
                    FETCH FIRST ? ROWS ONLY
                    FOR UPDATE
                    """, String.class, nowIso, safeLimit);
            if (!ids.isEmpty()) {
                List<Object[]> batchArgs = ids.stream()
                        .map(id -> new Object[]{nowIso, id})
                        .toList();
                jdbcTemplate.batchUpdate(
                        "UPDATE hq_async_outbox SET status = 'processing', updated_at = ? WHERE event_id = ?",
                        batchArgs
                );
            }
            return ids;
        });
        return claimed != null ? claimed : List.of();
    }

    /**
     * Recovers Outbox events stuck in 'processing' beyond staleThreshold (e.g. after a replica crash).
     */
    public int recoverStaleProcessingEvents(Duration staleThreshold) {
        String nowIso = Instant.now().toString();
        String cutoffIso = Instant.now().minus(staleThreshold).toString();
        Integer recovered = txTemplate.execute(status -> jdbcTemplate.update("""
                UPDATE hq_async_outbox
                SET status = 'retry_wait', next_retry_at = ?, updated_at = ?
                WHERE status = 'processing' AND updated_at < ?
                """, nowIso, nowIso, cutoffIso));
        return recovered != null ? recovered : 0;
    }

    @Async
    public void dispatchAsync(String id, String severity, String source, String title, String detail) {
        // Persist directly as 'processing' so the scheduled retry worker cannot concurrently double-deliver
        AsyncOutboxEvent ev = persistOutbox(id, severity, source, title, detail, "processing");
        deliverOutboxEvent(ev);
    }

    @Async
    public void deliverOutboxEventAsync(String eventId) {
        DataSourceRoutingContext.executeOnPrimary(() -> outboxRepo.findById(eventId))
                .ifPresent(this::deliverOutboxEvent);
    }

    public Map<String, Object> dispatchManualTest(String actor) {
        String title = "监控告警通道连通测试";
        String detail = "由管理员 " + actor + " 手动发起通道自检（当前线程：" + Thread.currentThread() + "）";
        AsyncOutboxEvent ev = persistOutbox("manual_test_" + System.currentTimeMillis(), "info", "总管理端", title, detail, "processing");
        return deliverOutboxEvent(ev);
    }

    public Map<String, Object> retryOutboxEvent(String eventId) {
        // P2-13: Atomically claim retryable outbox event on PRIMARY (blocks duplicate delivery of sent/processing rows)
        String nowIso = Instant.now().toString();
        AsyncOutboxEvent ev = DataSourceRoutingContext.executeOnPrimary(() -> txTemplate.execute(status -> {
            AsyncOutboxEvent existing = outboxRepo.findById(eventId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Outbox 异步告警记录不存在"));
            if ("sent".equalsIgnoreCase(existing.getStatus()) || "processing".equalsIgnoreCase(existing.getStatus())) {
                throw new BusinessException(ErrorCode.CONFLICT, "该告警记录已送达或正在投递中，请勿重复重试");
            }
            int claimed = jdbcTemplate.update("""
                    UPDATE hq_async_outbox
                       SET status = 'processing',
                           next_retry_at = NULL,
                           updated_at = ?
                     WHERE event_id = ?
                       AND status IN ('pending', 'retry_wait', 'dead_letter', 'dry_run')
                    """, nowIso, eventId);
            if (claimed == 0) {
                throw new BusinessException(ErrorCode.CONFLICT, "该告警记录已被其他节点抢占或已完成送达，无需重复重试");
            }
            existing.setStatus("processing");
            existing.setNextRetryAt(null);
            existing.setUpdatedAt(nowIso);
            return existing;
        }));
        return deliverOutboxEvent(ev);
    }

    private AsyncOutboxEvent persistOutbox(String dedupeKey, String severity, String source, String title, String detail, String initialStatus) {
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
        ev.setStatus(initialStatus != null ? initialStatus : "processing");
        ev.setAttempts(0);
        ev.setMaxAttempts(5);
        ev.setCreatedAt(now);
        ev.setUpdatedAt(now);
        return outboxRepo.saveAndFlush(ev);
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

        final String detailText = detail;
        if (webhookConfigured) {
            try {
                executeWithResilience(webhookBulkhead, webhookCircuitBreaker,
                        () -> sendWebhook(ev.getSeverity(), ev.getSource(), ev.getTitle(), detailText, ts));
                channels.add("webhook:" + webhookType);
            } catch (Exception e) {
                errors.add("webhook(" + e.getMessage() + ")");
                log.warn("Alert webhook delivery failed [eventId={}]: {}", ev.getEventId(), e.getMessage());
            }
        }

        if (mailConfigured) {
            try {
                executeWithResilience(mailBulkhead, mailCircuitBreaker,
                        () -> sendMail(ev.getSeverity(), ev.getSource(), ev.getTitle(), detailText, ts));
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

    @FunctionalInterface
    private interface CheckedAction {
        void run() throws Exception;
    }

    private static void executeWithResilience(Bulkhead bulkhead, CircuitBreaker circuitBreaker, CheckedAction action) throws Exception {
        if (!bulkhead.tryAcquirePermission()) {
            throw new IllegalStateException("Bulkhead full: " + bulkhead.getName());
        }
        try {
            if (!circuitBreaker.tryAcquirePermission()) {
                throw new IllegalStateException("CircuitBreaker OPEN: " + circuitBreaker.getName());
            }
            long startNs = System.nanoTime();
            try {
                action.run();
                circuitBreaker.onSuccess(System.nanoTime() - startNs, java.util.concurrent.TimeUnit.NANOSECONDS);
            } catch (Exception ex) {
                circuitBreaker.onError(System.nanoTime() - startNs, java.util.concurrent.TimeUnit.NANOSECONDS, ex);
                throw ex;
            }
        } finally {
            bulkhead.releasePermission();
        }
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
        // P2-13: Read consistent Outbox counts & recent list on PRIMARY so test/retry updates are immediately visible
        Map<String, Object> outbox = DataSourceRoutingContext.executeOnPrimary(() -> {
            Map<String, Object> ob = new LinkedHashMap<>();
            ob.put("pending", outboxRepo.countByStatus("pending"));
            ob.put("processing", outboxRepo.countByStatus("processing"));
            ob.put("retry_wait", outboxRepo.countByStatus("retry_wait"));
            ob.put("dead_letter", outboxRepo.countByStatus("dead_letter"));
            ob.put("sent", outboxRepo.countByStatus("sent"));
            ob.put("dry_run", outboxRepo.countByStatus("dry_run"));
            ob.put("recent", outboxRepo.findTop30ByOrderByCreatedAtDesc().stream().limit(10).map(ev -> {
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
            return ob;
        });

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
