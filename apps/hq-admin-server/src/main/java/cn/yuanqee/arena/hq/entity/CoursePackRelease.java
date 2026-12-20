package cn.yuanqee.arena.hq.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "hq_course_packs")
public class CoursePackRelease {

    @Id
    @Column(name = "pack_id", length = 64)
    private String packId;

    @Column(name = "name", nullable = false, length = 128)
    private String name;

    @Column(name = "pack_type", nullable = false, length = 32)
    private String packType; // base | expansion | virtual_lab | custom

    @Column(name = "version", nullable = false, length = 32)
    private String version;

    @Column(name = "min_runtime_version", nullable = false, length = 32)
    private String minRuntimeVersion = "1.0.0";

    @Column(name = "unit_count", nullable = false)
    private int unitCount;

    @Column(name = "grade_band", length = 64)
    private String gradeBand;

    @Column(name = "description", length = 500)
    private String description;

    @Column(name = "status", nullable = false, length = 24)
    private String status = "published"; // published | beta | deprecated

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
