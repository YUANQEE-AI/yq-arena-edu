package cn.yuanqee.arena.hq.analytics;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

import java.util.List;

/**
 * Strongly-typed dynamic query & multi-dimensional analytics filter contracts.
 */
public final class AnalyticsDtos {

    private AnalyticsDtos() {}

    public record AnalyticsFilterRequest(
            @JsonProperty("date_from") String dateFrom,
            @JsonProperty("date_to") String dateTo,
            @JsonProperty("granularity") String granularity, // day | month
            @JsonProperty("org_types") List<String> orgTypes,
            @JsonProperty("statuses") List<String> statuses,
            @JsonProperty("network_status") String networkStatus,
            @JsonProperty("device_auth_mode") String deviceAuthMode,
            @JsonProperty("license_types") List<String> licenseTypes,
            @JsonProperty("skus") List<String> skus,
            @JsonProperty("country_code") String countryCode,
            @JsonProperty("cloud_locked") Boolean cloudLocked,
            @JsonProperty("region_keyword") String regionKeyword,
            @JsonProperty("keyword") String keyword,
            @JsonProperty("min_seats") @Min(0) Integer minSeats,
            @JsonProperty("max_seats") @Max(10000) Integer maxSeats,
            @JsonProperty("min_point_balance") @Min(0) Integer minPointBalance
    ) {}

    public record OrgDynamicQueryRequest(
            @JsonProperty("org_types") List<String> orgTypes,
            @JsonProperty("statuses") List<String> statuses,
            @JsonProperty("network_status") String networkStatus,
            @JsonProperty("device_auth_mode") String deviceAuthMode,
            @JsonProperty("license_types") List<String> licenseTypes,
            @JsonProperty("skus") List<String> skus,
            @JsonProperty("country_code") String countryCode,
            @JsonProperty("cloud_locked") Boolean cloudLocked,
            @JsonProperty("region_keyword") String regionKeyword,
            @JsonProperty("keyword") String keyword,
            @JsonProperty("min_seats") @Min(0) Integer minSeats,
            @JsonProperty("max_seats") @Max(10000) Integer maxSeats,
            @JsonProperty("min_point_balance") @Min(0) Integer minPointBalance,
            @JsonProperty("created_from") String createdFrom,
            @JsonProperty("created_to") String createdTo,
            @JsonProperty("sort_by") String sortBy,   // created_at | online_seats | student_seats | point_balance | total_consumed_points | utilization_pct
            @JsonProperty("sort_dir") String sortDir, // asc | desc
            @Min(0) Integer page,
            @Min(1) @Max(200) Integer size
    ) {}
}
