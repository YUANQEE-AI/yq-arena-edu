package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_organizations")
@EntityListeners(TenantEntityListener.class)
public class Organization implements TenantScopedEntity {

    @Id
    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "org_code_hash", unique = true, nullable = false, length = 64)
    private String orgCodeHash;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "org_code", nullable = false, columnDefinition = "TEXT")
    private String orgCode;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", nullable = false, columnDefinition = "TEXT")
    private String schoolName;

    @Column(name = "org_type", nullable = false, length = 32)
    private String orgType = "primary_school";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "region", nullable = false, columnDefinition = "TEXT")
    private String region;

    @Column(name = "country_code", nullable = false, length = 16)
    private String countryCode = "CN";

    @Column(name = "school_code", length = 64)
    private String schoolCode;

    @Column(name = "channel_partner_id", length = 64)
    private String channelPartnerId;

    @Column(name = "city_agent_id", length = 64)
    private String cityAgentId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "venue_name", nullable = false, columnDefinition = "TEXT")
    private String venueName;

    @Column(name = "server_serial_hash", unique = true, nullable = false, length = 64)
    private String serverSerialHash;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "server_serial", nullable = false, columnDefinition = "TEXT")
    private String serverSerial;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "device_secret", columnDefinition = "TEXT")
    private String deviceSecret;

    @Column(name = "device_auth_mode", nullable = false, length = 24)
    private String deviceAuthMode = "hybrid"; // hybrid | strict_hmac

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_name", columnDefinition = "TEXT")
    private String contactName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "contact_phone", columnDefinition = "TEXT")
    private String contactPhone;

    @Column(name = "network_status", nullable = false, length = 24)
    private String networkStatus = "offline";

    @Column(name = "client_version", length = 32)
    private String clientVersion = "2.0.0";

    @Column(name = "online_seats", nullable = false)
    private int onlineSeats = 0;

    @Column(name = "last_heartbeat_at", length = 40)
    private String lastHeartbeatAt;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "active";

    @Column(name = "cloud_locked", nullable = false)
    private boolean cloudLocked = false;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "cloud_lock_reason", columnDefinition = "TEXT")
    private String cloudLockReason;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "cloud_announcement", columnDefinition = "TEXT")
    private String cloudAnnouncement;

    @Column(name = "last_control_sync_at", length = 40)
    private String lastControlSyncAt;

    @Column(name = "point_balance", nullable = false)
    private int pointBalance = 0;

    @Column(name = "total_recharged_points", nullable = false)
    private int totalRechargedPoints = 0;

    @Column(name = "total_consumed_points", nullable = false)
    private int totalConsumedPoints = 0;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "notes", columnDefinition = "TEXT")
    private String notes;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    @PrePersist
    @PreUpdate
    public void syncBlindIndexes() {
        DbEncryptionEngine enc = DbEncryptionEngine.current();
        if (this.orgCode != null) {
            this.orgCodeHash = enc.blindIndex("org_code", this.orgCode);
        }
        if (this.serverSerial != null) {
            this.serverSerialHash = enc.blindIndex("server_serial", this.serverSerial);
        }
    }

    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getOrgCodeHash() { return orgCodeHash; }
    public void setOrgCodeHash(String orgCodeHash) { this.orgCodeHash = orgCodeHash; }
    public String getOrgCode() { return orgCode; }
    public void setOrgCode(String orgCode) { this.orgCode = orgCode; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getOrgType() { return orgType; }
    public void setOrgType(String orgType) { this.orgType = orgType; }
    public String getRegion() { return region; }
    public void setRegion(String region) { this.region = region; }
    public String getCountryCode() { return countryCode; }
    public void setCountryCode(String countryCode) { this.countryCode = countryCode; }
    public String getSchoolCode() { return schoolCode; }
    public void setSchoolCode(String schoolCode) { this.schoolCode = schoolCode; }
    public String getChannelPartnerId() { return channelPartnerId; }
    public void setChannelPartnerId(String channelPartnerId) { this.channelPartnerId = channelPartnerId; }
    public String getCityAgentId() { return cityAgentId; }
    public void setCityAgentId(String cityAgentId) { this.cityAgentId = cityAgentId; }
    public String getVenueName() { return venueName; }
    public void setVenueName(String venueName) { this.venueName = venueName; }
    public String getServerSerialHash() { return serverSerialHash; }
    public void setServerSerialHash(String serverSerialHash) { this.serverSerialHash = serverSerialHash; }
    public String getServerSerial() { return serverSerial; }
    public void setServerSerial(String serverSerial) { this.serverSerial = serverSerial; }
    public String getDeviceSecret() { return deviceSecret; }
    public void setDeviceSecret(String deviceSecret) { this.deviceSecret = deviceSecret; }
    public String getDeviceAuthMode() { return deviceAuthMode; }
    public void setDeviceAuthMode(String deviceAuthMode) { this.deviceAuthMode = deviceAuthMode; }
    public String getContactName() { return contactName; }
    public void setContactName(String contactName) { this.contactName = contactName; }
    public String getContactPhone() { return contactPhone; }
    public void setContactPhone(String contactPhone) { this.contactPhone = contactPhone; }
    public String getNetworkStatus() { return networkStatus; }
    public void setNetworkStatus(String networkStatus) { this.networkStatus = networkStatus; }
    public String getClientVersion() { return clientVersion; }
    public void setClientVersion(String clientVersion) { this.clientVersion = clientVersion; }
    public int getOnlineSeats() { return onlineSeats; }
    public void setOnlineSeats(int onlineSeats) { this.onlineSeats = onlineSeats; }
    public String getLastHeartbeatAt() { return lastHeartbeatAt; }
    public void setLastHeartbeatAt(String lastHeartbeatAt) { this.lastHeartbeatAt = lastHeartbeatAt; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public boolean isCloudLocked() { return cloudLocked; }
    public void setCloudLocked(boolean cloudLocked) { this.cloudLocked = cloudLocked; }
    public String getCloudLockReason() { return cloudLockReason; }
    public void setCloudLockReason(String cloudLockReason) { this.cloudLockReason = cloudLockReason; }
    public String getCloudAnnouncement() { return cloudAnnouncement; }
    public void setCloudAnnouncement(String cloudAnnouncement) { this.cloudAnnouncement = cloudAnnouncement; }
    public String getLastControlSyncAt() { return lastControlSyncAt; }
    public void setLastControlSyncAt(String lastControlSyncAt) { this.lastControlSyncAt = lastControlSyncAt; }
    public int getPointBalance() { return pointBalance; }
    public void setPointBalance(int pointBalance) { this.pointBalance = pointBalance; }
    public int getTotalRechargedPoints() { return totalRechargedPoints; }
    public void setTotalRechargedPoints(int totalRechargedPoints) { this.totalRechargedPoints = totalRechargedPoints; }
    public int getTotalConsumedPoints() { return totalConsumedPoints; }
    public void setTotalConsumedPoints(int totalConsumedPoints) { this.totalConsumedPoints = totalConsumedPoints; }
    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
