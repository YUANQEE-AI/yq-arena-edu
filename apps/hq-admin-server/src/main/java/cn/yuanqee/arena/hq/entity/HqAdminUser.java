package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import cn.yuanqee.arena.hq.tenant.TenantEntityListener;
import cn.yuanqee.arena.hq.tenant.TenantScopedEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_admin_users")
@EntityListeners(TenantEntityListener.class)
public class HqAdminUser implements TenantScopedEntity {

    @Id
    @Column(name = "uid", length = 64)
    private String uid;

    @Column(name = "tenant_id", nullable = false, length = 64)
    private String tenantId;

    @Column(name = "platform_scope", nullable = false)
    private boolean platformScope = false;

    @Column(name = "username_hash", unique = true, nullable = false, length = 64)
    private String usernameHash;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "username", nullable = false, columnDefinition = "TEXT")
    private String username;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "display_name", nullable = false, columnDefinition = "TEXT")
    private String displayName;

    @Column(name = "role", nullable = false, length = 32)
    private String role = "hq_admin";

    @Column(name = "password_hash", nullable = false, length = 256)
    private String passwordHash;

    @Column(name = "active", nullable = false)
    private boolean active = true;

    @Column(name = "failed_attempts", nullable = false)
    private int failedAttempts = 0;

    @Column(name = "locked_until", length = 40)
    private String lockedUntil;

    @Column(name = "mfa_enabled", nullable = false)
    private boolean mfaEnabled = false;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "mfa_secret", columnDefinition = "TEXT")
    private String mfaSecret;

    @Column(name = "mfa_verified_at", length = 40)
    private String mfaVerifiedAt;

    @Column(name = "must_change_password", nullable = false)
    private boolean mustChangePassword = false;

    @Column(name = "tokens_invalid_before", length = 64)
    private String tokensInvalidBefore;

    @Version
    @Column(name = "version", nullable = false)
    private Long version = 0L;

    @Column(name = "token_version", nullable = false)
    private long tokenVersion = 0L;

    @Column(name = "created_at", nullable = false, length = 40)
    private String createdAt;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @PrePersist
    @PreUpdate
    public void syncBlindIndexes() {
        if (this.username != null) {
            this.usernameHash = DbEncryptionEngine.current().blindIndex("admin_user", this.username);
        }
    }

    public String getUid() { return uid; }
    public void setUid(String uid) { this.uid = uid; }
    @Override public String getTenantId() { return tenantId; }
    @Override public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public boolean isPlatformScope() { return platformScope; }
    public void setPlatformScope(boolean platformScope) { this.platformScope = platformScope; }
    public String getUsernameHash() { return usernameHash; }
    public void setUsernameHash(String usernameHash) { this.usernameHash = usernameHash; }
    public String getUsername() { return username; }
    public void setUsername(String username) { this.username = username; }
    public String getDisplayName() { return displayName; }
    public void setDisplayName(String displayName) { this.displayName = displayName; }
    public String getRole() { return role; }
    public void setRole(String role) { this.role = role; }
    public String getPasswordHash() { return passwordHash; }
    public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }
    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }
    public int getFailedAttempts() { return failedAttempts; }
    public void setFailedAttempts(int failedAttempts) { this.failedAttempts = failedAttempts; }
    public String getLockedUntil() { return lockedUntil; }
    public void setLockedUntil(String lockedUntil) { this.lockedUntil = lockedUntil; }
    public boolean isMfaEnabled() { return mfaEnabled; }
    public void setMfaEnabled(boolean mfaEnabled) { this.mfaEnabled = mfaEnabled; }
    public String getMfaSecret() { return mfaSecret; }
    public void setMfaSecret(String mfaSecret) { this.mfaSecret = mfaSecret; }
    public String getMfaVerifiedAt() { return mfaVerifiedAt; }
    public void setMfaVerifiedAt(String mfaVerifiedAt) { this.mfaVerifiedAt = mfaVerifiedAt; }
    public boolean isMustChangePassword() { return mustChangePassword; }
    public void setMustChangePassword(boolean mustChangePassword) { this.mustChangePassword = mustChangePassword; }
    public String getTokensInvalidBefore() { return tokensInvalidBefore; }
    public void setTokensInvalidBefore(String tokensInvalidBefore) { this.tokensInvalidBefore = tokensInvalidBefore; }
    public Long getVersion() { return version; }
    public void setVersion(Long version) { this.version = version; }
    public long getTokenVersion() { return tokenVersion; }
    public void setTokenVersion(long tokenVersion) { this.tokenVersion = tokenVersion; }
    public String getCreatedAt() { return createdAt; }
    public void setCreatedAt(String createdAt) { this.createdAt = createdAt; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
}
