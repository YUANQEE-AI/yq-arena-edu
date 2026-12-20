package cn.yuanqee.arena.hq.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "hq_audit_logs")
public class AuditLog {

    @Id
    @Column(name = "log_id", length = 64)
    private String logId;

    @Column(name = "org_id", length = 64)
    private String orgId;

    @Column(name = "school_name", length = 160)
    private String schoolName;

    @Column(name = "actor", nullable = false, length = 64)
    private String actor;

    @Column(name = "role", nullable = false, length = 32)
    private String role;

    @Column(name = "action", nullable = false, length = 64)
    private String action;

    @Column(name = "detail", nullable = false, length = 1000)
    private String detail;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    public String getLogId() { return logId; }
    public void setLogId(String logId) { this.logId = logId; }
    public String getOrgId() { return orgId; }
    public void setOrgId(String orgId) { this.orgId = orgId; }
    public String getSchoolName() { return schoolName; }
    public void setSchoolName(String schoolName) { this.schoolName = schoolName; }
    public String getActor() { return actor; }
    public void setActor(String actor) { this.actor = actor; }
    public String getRole() { return role; }
    public void setRole(String role) { this.role = role; }
    public String getAction() { return action; }
    public void setAction(String action) { this.action = action; }
    public String getDetail() { return detail; }
    public void setDetail(String detail) { this.detail = detail; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
}
