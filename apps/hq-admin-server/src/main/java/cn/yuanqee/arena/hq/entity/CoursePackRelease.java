package cn.yuanqee.arena.hq.entity;

import cn.yuanqee.arena.hq.crypto.EncryptedStringConverter;
import jakarta.persistence.*;

@Entity
@Table(name = "hq_course_packs")
public class CoursePackRelease {

    @Id
    @Column(name = "pack_id", length = 64)
    private String packId;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "name", nullable = false, columnDefinition = "TEXT")
    private String name;

    @Column(name = "pack_type", nullable = false, length = 32)
    private String packType;

    @Column(name = "version", nullable = false, length = 32)
    private String version;

    @Column(name = "min_runtime_version", nullable = false, length = 32)
    private String minRuntimeVersion = "1.0.0";

    @Column(name = "unit_count", nullable = false)
    private int unitCount;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "grade_band", columnDefinition = "TEXT")
    private String gradeBand;

    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "description", columnDefinition = "TEXT")
    private String description;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "published";

    @Column(name = "published_at", nullable = false, length = 40)
    private String publishedAt;

    public String getPackId() { return packId; }
    public void setPackId(String packId) { this.packId = packId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getPackType() { return packType; }
    public void setPackType(String packType) { this.packType = packType; }
    public String getVersion() { return version; }
    public void setVersion(String version) { this.version = version; }
    public String getMinRuntimeVersion() { return minRuntimeVersion; }
    public void setMinRuntimeVersion(String minRuntimeVersion) { this.minRuntimeVersion = minRuntimeVersion; }
    public int getUnitCount() { return unitCount; }
    public void setUnitCount(int unitCount) { this.unitCount = unitCount; }
    public String getGradeBand() { return gradeBand; }
    public void setGradeBand(String gradeBand) { this.gradeBand = gradeBand; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getPublishedAt() { return publishedAt; }
    public void setPublishedAt(String publishedAt) { this.publishedAt = publishedAt; }
}
