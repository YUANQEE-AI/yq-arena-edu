package cn.yuanqee.arena.hq.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "hq_organizations")
public class Organization {

    @Id
    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "org_code", unique = true, nullable = false, length = 64)
    private String orgCode;

    @Column(name = "school_name", nullable = false, length = 160)
    private String schoolName;

    @Column(name = "org_type", nullable = false, length = 32)
    private String orgType = "primary_school";

    @Column(name = "region", nullable = false, length = 128)
    private String region;

    @Column(name = "country_code", nullable = false, length = 16)
    private String countryCode = "CN";

    @Column(name = "venue_name", nullable = false, length = 128)
    private String venueName;

    @Column(name = "server_serial", unique = true, nullable = false, length = 64)
    private String serverSerial;

    @Column(name = "contact_name", length = 64)
    private String contactName;

    @Column(name = "contact_phone", length = 64)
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

    @Column(name = "point_balance", nullable = false)
    private int pointBalance = 0;

    @Column(name = "total_recharged_points", nullable = false)
    private int totalRechargedPoints = 0;

    @Column(name = "total_consumed_points", nullable = false)
    private int totalConsumedPoints = 0;

    @Column(name = "notes", length = 500)
    private String notes;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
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
    public String getVenueName() { return venueName; }
    public void setVenueName(String venueName) { this.venueName = venueName; }
    public String getServerSerial() { return serverSerial; }
    public void setServerSerial(String serverSerial) { this.serverSerial = serverSerial; }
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
}
