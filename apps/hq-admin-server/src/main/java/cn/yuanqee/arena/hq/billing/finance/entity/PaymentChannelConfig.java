package cn.yuanqee.arena.hq.billing.finance.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_payment_channel_configs")
public class PaymentChannelConfig {

    @Id
    @Column(name = "channel_group", length = 32)
    private String channelGroup; // wechat_v3 | alipay | bank_transfer | finance_policy

    @Column(name = "enabled", nullable = false)
    private boolean enabled = false;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "display_name", nullable = false, columnDefinition = "TEXT")
    private String displayName;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "config_json", nullable = false, columnDefinition = "TEXT")
    private String configJson = "{}";

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "updated_by", nullable = false, columnDefinition = "TEXT")
    private String updatedBy;

    @Column(name = "updated_at", nullable = false, length = 40)
    private String updatedAt;

    @Version
    @Column(name = "version", nullable = false)
    private long version = 0L;

    public String getChannelGroup() { return channelGroup; }
    public void setChannelGroup(String channelGroup) { this.channelGroup = channelGroup; }
    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }
    public String getDisplayName() { return displayName; }
    public void setDisplayName(String displayName) { this.displayName = displayName; }
    public String getConfigJson() { return configJson; }
    public void setConfigJson(String configJson) { this.configJson = configJson; }
    public String getUpdatedBy() { return updatedBy; }
    public void setUpdatedBy(String updatedBy) { this.updatedBy = updatedBy; }
    public String getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(String updatedAt) { this.updatedAt = updatedAt; }
    public long getVersion() { return version; }
    public void setVersion(long version) { this.version = version; }
}
