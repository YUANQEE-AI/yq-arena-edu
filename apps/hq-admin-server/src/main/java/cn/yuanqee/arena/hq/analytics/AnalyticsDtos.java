package cn.yuanqee.arena.hq.analytics;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;

import java.util.List;

/**
 * Strongly-typed dynamic query & multi-dimensional analytics filter contracts with bounded input caps.
 */
public final class AnalyticsDtos {

    private AnalyticsDtos() {}

    public record AnalyticsFilterRequest(
            @JsonProperty("date_from") @Size(max = 40) String dateFrom,
            @JsonProperty("date_to") @Size(max = 40) String dateTo,
            @JsonProperty("granularity") @Size(max = 16) String granularity, // day | month
            @JsonProperty("org_types") @Size(max = 20) List<String> orgTypes,
            @JsonProperty("statuses") @Size(max = 20) List<String> statuses,
            @JsonProperty("network_status") @Size(max = 24) String networkStatus,
            @JsonProperty("device_auth_mode") @Size(max = 24) String deviceAuthMode,
            @JsonProperty("license_types") @Size(max = 20) List<String> licenseTypes,
            @JsonProperty("skus") @Size(max = 20) List<String> skus,
            @JsonProperty("country_code") @Size(max = 16) String countryCode,
            @JsonProperty("cloud_locked") Boolean cloudLocked,
            @JsonProperty("region_keyword") @Size(max = 120) String regionKeyword,
            @JsonProperty("keyword") @Size(max = 120) String keyword,
            @JsonProperty("min_seats") @Min(0) Integer minSeats,
            @JsonProperty("max_seats") @Max(10000) Integer maxSeats,
            @JsonProperty("min_point_balance") @Min(0) Integer minPointBalance
    ) {}

    public record OrgDynamicQueryRequest(
            @JsonProperty("org_types") @Size(max = 20) List<String> orgTypes,
            @JsonProperty("statuses") @Size(max = 20) List<String> statuses,
            @JsonProperty("network_status") @Size(max = 24) String networkStatus,
            @JsonProperty("device_auth_mode") @Size(max = 24) String deviceAuthMode,
            @JsonProperty("license_types") @Size(max = 20) List<String> licenseTypes,
            @JsonProperty("skus") @Size(max = 20) List<String> skus,
            @JsonProperty("country_code") @Size(max = 16) String countryCode,
            @JsonProperty("cloud_locked") Boolean cloudLocked,
            @JsonProperty("region_keyword") @Size(max = 120) String regionKeyword,
            @JsonProperty("keyword") @Size(max = 120) String keyword,
            @JsonProperty("min_seats") @Min(0) Integer minSeats,
            @JsonProperty("max_seats") @Max(10000) Integer maxSeats,
            @JsonProperty("min_point_balance") @Min(0) Integer minPointBalance,
            @JsonProperty("created_from") @Size(max = 40) String createdFrom,
            @JsonProperty("created_to") @Size(max = 40) String createdTo,
            @JsonProperty("sort_by") @Size(max = 32) String sortBy,   // created_at | online_seats | student_seats | point_balance | total_consumed_points | utilization_pct
            @JsonProperty("sort_dir") @Size(max = 8) String sortDir, // asc | desc
            @Min(0) Integer page,
            @Min(1) @Max(200) Integer size
    ) {}
}
