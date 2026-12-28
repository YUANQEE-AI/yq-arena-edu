package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_control_commands")
@EntityListeners(TenantEntityListener.class)
public class CloudControlCommand implements TenantScopedEntity {

    @Id
    @Column(name = "command_id", length = 64)
    private String commandId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "org_id", nullable = false, length = 64)
    private String orgId;

    @Column(name = "server_serial_hash", nullable = false, length = 64)
    private String serverSerialHash;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "server_serial", nullable = false, columnDefinition = "TEXT")
    private String serverSerial;

    /**
     * PUSH_LICENSE | PUSH_PACK_SYNC | SET_LOCKDOWN | RELEASE_LOCKDOWN | PUSH_ANNOUNCEMENT | CLEAR_ANNOUNCEMENT | FORCE_HEARTBEAT
     */
    @Column(name = "command_type", nullable = false, length = 32)
    private String commandType;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "payload_json", nullable = false, columnDefinition = "TEXT")
    private String payloadJson = "{}";

    /**
     * pending | delivered | acked | failed | cancelled
     */
    @Column(name = "status", nullable = false, length = 24)
    private String status = "pending";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "issued_by", nullable = false, columnDefinition = "TEXT")
    private String issuedBy;

    @Column(name = "issued_at", nullable = false, length = 40)
    private String issuedAt;

    @Column(name = "delivered_at", length = 40)
    private String deliveredAt;

    @Column(name = "acked_at", length = 40)
    private String ackedAt;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "ack_message", columnDefinition = "TEXT")
    private String ackMessage;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    @PrePersist
    @PreUpdate
    public void syncBlindIndexes() {
        if (this.serverSerial != null) {
            this.serverSerialHash = DbEncryptionEngine.current().blindIndex("server_serial", this.serverSerial);
        }
    }

    public String getCommandId() { return commandId; }
    public void setCommandId(String commandId) { this.commandId = commandId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getServerSerialHash() { return serverSerialHash; }
    public void setServerSerialHash(String serverSerialHash) { this.serverSerialHash = serverSerialHash; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getServerSerial() { return serverSerial; }
    public void setServerSerial(String serverSerial) { this.serverSerial = serverSerial; }
    public String getCommandType() { return commandType; }
    public void setCommandType(String commandType) { this.commandType = commandType; }
    public String getPayloadJson() { return payloadJson; }
    public void setPayloadJson(String payloadJson) { this.payloadJson = payloadJson; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getIssuedBy() { return issuedBy; }
    public void setIssuedBy(String issuedBy) { this.issuedBy = issuedBy; }
    public String getIssuedAt() { return issuedAt; }
    public void setIssuedAt(String issuedAt) { this.issuedAt = issuedAt; }
    public String getDeliveredAt() { return deliveredAt; }
    public void setDeliveredAt(String deliveredAt) { this.deliveredAt = deliveredAt; }
    public String getAckedAt() { return ackedAt; }
    public void setAckedAt(String ackedAt) { this.ackedAt = ackedAt; }
    public String getAckMessage() { return ackMessage; }
    public void setAckMessage(String ackMessage) { this.ackMessage = ackMessage; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
