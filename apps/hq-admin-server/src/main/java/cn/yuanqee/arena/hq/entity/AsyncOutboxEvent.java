package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_async_outbox")
public class AsyncOutboxEvent {

    @Id
    @Column(name = "event_id", length = 64)
    private String eventId;

    @Column(name = "topic", nullable = false, length = 48)
    private String topic; // alert_dispatch

    @Column(name = "dedupe_key", length = 128)
    private String dedupeKey;

    @Column(name = "severity", nullable = false, length = 16)
    private String severity = "info";

    @Column(name = "source", nullable = false, length = 64)
    private String source = "总管理端";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "title", nullable = false, columnDefinition = "TEXT")
    private String title;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "payload_json", nullable = false, columnDefinition = "TEXT")
    private String payloadJson;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "pending"; // pending | sent | retry_wait | dead_letter | dry_run

    @Column(name = "attempts", nullable = false)
    private int attempts = 0;

    @Column(name = "max_attempts", nullable = false)
    private int maxAttempts = 5;

    @Column(name = "next_retry_at", length = 40)
    private String nextRetryAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "last_error", columnDefinition = "TEXT")
    private String lastError;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    public String getEventId() { return eventId; }
    public void setEventId(String eventId) { this.eventId = eventId; }
    public String getTopic() { return topic; }
    public void setTopic(String topic) { this.topic = topic; }
    public String getDedupeKey() { return dedupeKey; }
    public void setDedupeKey(String dedupeKey) { this.dedupeKey = dedupeKey; }
    public String getSeverity() { return severity; }
    public void setSeverity(String severity) { this.severity = severity; }
    public String getSource() { return source; }
    public void setSource(String source) { this.source = source; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getPayloadJson() { return payloadJson; }
    public void setPayloadJson(String payloadJson) { this.payloadJson = payloadJson; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public int getAttempts() { return attempts; }
    public void setAttempts(int attempts) { this.attempts = attempts; }
    public int getMaxAttempts() { return maxAttempts; }
    public void setMaxAttempts(int maxAttempts) { this.maxAttempts = maxAttempts; }
    public String getNextRetryAt() { return nextRetryAt; }
    public void setNextRetryAt(String nextRetryAt) { this.nextRetryAt = nextRetryAt; }
    public String getLastError() { return lastError; }
    public void setLastError(String lastError) { this.lastError = lastError; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
}
