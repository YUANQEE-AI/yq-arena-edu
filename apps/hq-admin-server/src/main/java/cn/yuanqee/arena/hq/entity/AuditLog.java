package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_audit_logs")
@EntityListeners(TenantEntityListener.class)
public class AuditLog implements TenantScopedEntity {

    @Id
    @Column(name = "log_id", length = 64)
    private String logId;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "org_id", length = 64)
    private String orgId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "school_name", columnDefinition = "TEXT")
    private String schoolName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "actor", nullable = false, columnDefinition = "TEXT")
    private String actor;

    @Column(name = "role", nullable = false, length = 32)
    private String role;

    @Column(name = "action", nullable = false, length = 64)
    private String action;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "detail", nullable = false, columnDefinition = "TEXT")
    private String detail;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "chain_seq")
    private Long chainSeq;

    @Column(name = "prev_hash", length = 64)
    private String prevHash;

    @Column(name = "entry_hash", length = 64)
    private String entryHash;

    public String getLogId() { return logId; }
    public void setLogId(String logId) { this.logId = logId; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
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
    public Long getChainSeq() { return chainSeq; }
    public void setChainSeq(Long chainSeq) { this.chainSeq = chainSeq; }
    public String getPrevHash() { return prevHash; }
    public void setPrevHash(String prevHash) { this.prevHash = prevHash; }
    public String getEntryHash() { return entryHash; }
    public void setEntryHash(String entryHash) { this.entryHash = entryHash; }
}
