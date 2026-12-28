package cn.yuanqee.arena.hq.billing;

import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Locale;
import java.util.Set;

/**
 * Pure deterministic pricing, normalization, and settlement calculation engine
 * for YQ Arena Primary Edition V2.1 Annual Service Pricing & Channel Cooperation Policy.
 *
 * All monetary amounts are represented in integer Chinese fen (1 yuan = 100 fen)
 * to eliminate floating-point rounding drift across ledgers and financial settlements.
 */
public final class V21PricingCalculator {

    // ===== Official V2.1 Pricing & Policy Constants (fen = yuan * 100) =====
    public static final String POLICY_VERSION = "V2.1";
    public static final long STANDARD_ANNUAL_PRICE_FEN = 2_980_000L;       // 29,800.00 元 / 校 / 年
    public static final int ORDINARY_PARTNER_DISCOUNT_BPS = 7500;          // 7.5 折 (75%)
    public static final long ORDINARY_PARTNER_UNIT_PRICE_FEN = 2_235_000L; // 22,350.00 元 / 校 / 年
    public static final int CITY_AGENT_DISCOUNT_BPS = 4000;                // 4.0 折 (40%)
    public static final long CITY_AGENT_UNIT_PRICE_FEN = 1_192_000L;       // 11,920.00 元 / 校 / 年
    public static final int CITY_AGENT_PREPAYMENT_SCHOOLS = 3;             // 首批预付 3 所学校额度
    public static final long CITY_AGENT_INITIAL_PREPAYMENT_FEN = 3_576_000L; // 35,760.00 元 (3 × 11,920)

    // Standard Primary Edition Service Package
    public static final int STANDARD_STUDENT_SEATS = 45;
    public static final int STANDARD_TEACHER_ACCOUNTS = 5;
    public static final int DEFAULT_SERVICE_MONTHS = 12;
    public static final int BASE_CURRICULUM_UNITS = 24;
    public static final int EXPANSION_CURRICULUM_UNITS = 24;

    // Deal Registration Protection & Assessment Windows
    public static final int DEFAULT_PROTECTION_DAYS = 30;
    public static final int MAX_PROTECTION_DAYS = 90;
    public static final int DEFAULT_TARGET_90D_SCHOOLS = 1;
    public static final int DEFAULT_TARGET_180D_SCHOOLS = 3;
    public static final int DEFAULT_ANNUAL_TARGET_SCHOOLS = 8;

    // Partner Types
    public static final String PARTNER_TYPE_ORDINARY = "ordinary_partner";
    public static final String PARTNER_TYPE_CITY_EXCLUSIVE = "city_exclusive_agent";

    // Authorization Scopes
    public static final String SCOPE_CITY_WIDE = "city_wide";
    public static final String SCOPE_CUSTOM_DISTRICTS = "custom_districts";

    // Upstream Supplier Types
    public static final String SUPPLIER_YUANQEE = "yuanqee";
    public static final String SUPPLIER_CITY_AGENT = "city_exclusive_agent";

    // Deal Modes
    public static final String DEAL_MODE_NON_EXCLUSIVE_ORDINARY = "non_exclusive_ordinary";
    public static final String DEAL_MODE_EXCLUSIVE_DIRECT = "exclusive_direct";
    public static final String DEAL_MODE_EXCLUSIVE_DISTRIBUTION = "exclusive_distribution";
    public static final String DEAL_MODE_YUANQEE_DIRECT = "yuanqee_direct";

    // Business Types
    public static final String BUSINESS_NEW_SIGN = "new_sign";
    public static final String BUSINESS_RENEWAL = "renewal";

    // Registration Statuses
    public static final String REG_PENDING = "pending";
    public static final String REG_APPROVED = "approved";
    public static final String REG_EXTENDED = "extended";
    public static final String REG_EXPIRED_RELEASED = "expired_released";
    public static final String REG_CONVERTED = "converted";
    public static final String REG_REJECTED = "rejected";
    public static final String REG_CANCELLED = "cancelled";
    public static final Set<String> ACTIVE_REGISTRATION_STATUSES = Set.of(REG_PENDING, REG_APPROVED, REG_EXTENDED);
    public static final Set<String> PROTECTED_REGISTRATION_STATUSES = Set.of(REG_APPROVED, REG_EXTENDED);

    // Order Statuses
    public static final String ORDER_DRAFT = "draft";
    public static final String ORDER_CONFIRMED = "confirmed";
    public static final String ORDER_PAID = "paid";
    public static final String ORDER_ACTIVATED = "activated";
    public static final String ORDER_REFUNDED = "refunded";
    public static final String ORDER_VOIDED = "voided";

    private V21PricingCalculator() {}

    public record SettlementBreakdown(
            String dealMode,
            String upstreamSupplierType,
            long listPriceFen,
            long schoolPaymentFen,
            long partnerPurchasePriceFen,
            long yuanqeeSettlementFen,
            long prepaymentDeductedFen,
            long additionalPayableFen,
            long prepaymentBalanceAfterFen,
            long cityAgentMarginFen,
            long partnerMarginFen
    ) {}

    public static BigDecimal fenToYuan(long fen) {
        return BigDecimal.valueOf(fen, 2);
    }

    public static long yuanToFen(BigDecimal yuan) {
        if (yuan == null) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "金额不能为空");
        }
        if (yuan.compareTo(BigDecimal.ZERO) < 0) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "金额不能为负数");
        }
        return yuan.multiply(BigDecimal.valueOf(100))
                .setScale(0, RoundingMode.HALF_UP)
                .longValueExact();
    }

    public static long yuanToFenOrDefault(BigDecimal yuan, long defaultFen) {
        return yuan == null ? defaultFen : yuanToFen(yuan);
    }

    public static String normalizeTextKey(String raw) {
        if (raw == null) return "";
        return raw.replace('\u3000', ' ')
                .replaceAll("\\s+", "")
                .trim()
                .toLowerCase(Locale.ROOT);
    }

    /**
     * Normalizes Chinese prefecture-level city names so "珠海" and "珠海市" resolve to the same canonical key.
     */
    public static String normalizeCityCore(String city) {
        String key = normalizeTextKey(city);
        if (key.length() > 1 && key.endsWith("市")) {
            key = key.substring(0, key.length() - 1);
        }
        return key;
    }

    /**
     * Normalizes school names for deduplication (strips spaces and full/half-width parentheses/punctuation).
     */
    public static String normalizeSchoolNameKey(String schoolName) {
        String key = normalizeTextKey(schoolName);
        return key.replaceAll("[()（）\\[\\]【】·\\-_,.，。]", "");
    }

    /**
     * Canonical city + normalized school name identity string used for HMAC blind indexing and deduplication.
     */
    public static String buildSchoolIdentityInput(String city, String schoolName) {
        String cityCore = normalizeCityCore(city);
        String schoolKey = normalizeSchoolNameKey(schoolName);
        if (cityCore.isEmpty() || schoolKey.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "学校名称与所属城市不能为空");
        }
        return cityCore + "|" + schoolKey;
    }

    /**
     * Builds the unique active-exclusivity key enforced at DB level (`uq_channel_partner_active_city`).
     * Prefecture-level cities allow at most 1 active `city_wide` exclusive agent.
     * Direct municipalities / mega-cities may use `custom_districts` with distinct `scope_description`.
     */
    public static String buildActiveExclusiveCityKey(
            String city,
            String authorizationScope,
            String scopeDescription
    ) {
        String cityCore = normalizeCityCore(city);
        if (cityCore.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "城市独家代理必须填写授权城市");
        }
        String normScope = (authorizationScope == null || authorizationScope.isBlank())
                ? SCOPE_CITY_WIDE
                : authorizationScope.trim().toLowerCase(Locale.ROOT);
        if (SCOPE_CUSTOM_DISTRICTS.equals(normScope)) {
            String descKey = normalizeTextKey(scopeDescription);
            if (descKey.isEmpty()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "直辖市/超大城市按区片授权（custom_districts）时，必须填写具体的授权区片范围说明（scope_description）");
            }
            return "custom:" + cityCore + ":" + descKey;
        }
        if (!SCOPE_CITY_WIDE.equals(normScope)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "不支持的授权范围类型：" + normScope + "，仅支持 city_wide / custom_districts");
        }
        return "city:" + cityCore;
    }

    /**
     * Builds the DB-level uniqueness key guaranteeing the same school counts at most ONCE
     * toward a given city exclusive agent's assessment target in an assessment year.
     */
    public static String buildQuotaDedupKey(String cityAgentId, String assessmentYear, String schoolCode) {
        if (cityAgentId == null || cityAgentId.isBlank()
                || assessmentYear == null || assessmentYear.isBlank()
                || schoolCode == null || schoolCode.isBlank()) {
            return null;
        }
        return cityAgentId.trim() + "|" + assessmentYear.trim() + "|" + schoolCode.trim().toUpperCase(Locale.ROOT);
    }

    /**
     * Computes exact V2.1 settlement numbers, channel margins, and prepayment deductions.
     */
    public static SettlementBreakdown calculateSettlement(
            String dealMode,
            long schoolPaymentFen,
            long listPriceFen,
            long ordinaryUnitPriceFen,
            long cityAgentUnitPriceFen,
            long availablePrepaymentFen
    ) {
        if (schoolPaymentFen < 0 || listPriceFen < 0 || availablePrepaymentFen < 0) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "结算金额或预付款余额不能为负数");
        }
        long effOrdinaryUnit = ordinaryUnitPriceFen > 0 ? ordinaryUnitPriceFen : ORDINARY_PARTNER_UNIT_PRICE_FEN;
        long effCityAgentUnit = cityAgentUnitPriceFen > 0 ? cityAgentUnitPriceFen : CITY_AGENT_UNIT_PRICE_FEN;

        String upstreamSupplierType;
        long partnerPurchasePriceFen;
        long yuanqeeSettlementFen;
        long cityAgentMarginFen;
        long partnerMarginFen;

        switch (dealMode) {
            case DEAL_MODE_NON_EXCLUSIVE_ORDINARY -> {
                upstreamSupplierType = SUPPLIER_YUANQEE;
                partnerPurchasePriceFen = effOrdinaryUnit;
                yuanqeeSettlementFen = effOrdinaryUnit;
                cityAgentMarginFen = 0L;
                partnerMarginFen = schoolPaymentFen - partnerPurchasePriceFen;
            }
            case DEAL_MODE_EXCLUSIVE_DIRECT -> {
                upstreamSupplierType = SUPPLIER_YUANQEE;
                partnerPurchasePriceFen = 0L;
                yuanqeeSettlementFen = effCityAgentUnit;
                cityAgentMarginFen = schoolPaymentFen - yuanqeeSettlementFen;
                partnerMarginFen = 0L;
            }
            case DEAL_MODE_EXCLUSIVE_DISTRIBUTION -> {
                upstreamSupplierType = SUPPLIER_CITY_AGENT;
                partnerPurchasePriceFen = effOrdinaryUnit;
                yuanqeeSettlementFen = effCityAgentUnit;
                cityAgentMarginFen = partnerPurchasePriceFen - yuanqeeSettlementFen;
                partnerMarginFen = schoolPaymentFen - partnerPurchasePriceFen;
            }
            case DEAL_MODE_YUANQEE_DIRECT -> {
                upstreamSupplierType = SUPPLIER_YUANQEE;
                partnerPurchasePriceFen = 0L;
                yuanqeeSettlementFen = schoolPaymentFen;
                cityAgentMarginFen = 0L;
                partnerMarginFen = 0L;
            }
            default -> throw new BusinessException(ErrorCode.BAD_REQUEST, "不支持的成交结算模式：" + dealMode);
        }

        long prepaymentDeductedFen = Math.min(availablePrepaymentFen, yuanqeeSettlementFen);
        long additionalPayableFen = yuanqeeSettlementFen - prepaymentDeductedFen;
        long prepaymentBalanceAfterFen = availablePrepaymentFen - prepaymentDeductedFen;

        return new SettlementBreakdown(
                dealMode,
                upstreamSupplierType,
                listPriceFen,
                schoolPaymentFen,
                partnerPurchasePriceFen,
                yuanqeeSettlementFen,
                prepaymentDeductedFen,
                additionalPayableFen,
                prepaymentBalanceAfterFen,
                cityAgentMarginFen,
                partnerMarginFen
        );
    }
}
