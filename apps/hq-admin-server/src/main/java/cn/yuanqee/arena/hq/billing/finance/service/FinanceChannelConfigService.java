package cn.yuanqee.arena.hq.billing.finance.service;

import cn.yuanqee.arena.hq.billing.finance.dto.FinanceDtos.*;
import cn.yuanqee.arena.hq.billing.finance.entity.PaymentChannelConfig;
import cn.yuanqee.arena.hq.billing.finance.repository.PaymentChannelConfigRepository;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.service.AuditChainService;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.TenantContext;
import cn.yuanqee.arena.hq.tenant.TenantScopeGuard;
import com.alipay.api.internal.util.AlipaySignature;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wechat.pay.java.core.util.PemUtil;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Multi-tenant, AES-256-GCM encrypted, zero-restart hot-reloadable payment channel & finance policy configuration store.
 * - Each tenant (`tenant_id`) stores its own isolated WeChat Pay V3 / Alipay / Bank Transfer / Finance Policy rows.
 * - When a sub-tenant has not configured a payment channel and `fallback_to_platform_payment = true`,
 *   reads seamlessly fall back to `tenant_platform`'s configured payment channel (`source = "platform_fallback"`).
 * - Never leaks raw private keys or APIv3 keys in read responses, preserves untouched tenant-own secrets on partial
 *   updates (never copying platform secrets into sub-tenant rows), and provides live cryptographic self-tests.
 */
@Service
public class FinanceChannelConfigService {

    public static final String GROUP_WECHAT = "wechat_v3";
    public static final String GROUP_ALIPAY = "alipay";
    public static final String GROUP_BANK = "bank_transfer";
    public static final String GROUP_POLICY = "finance_policy";

    private static final long CACHE_TTL_MS = 5_000L;

    public record WechatConfigSnapshot(
            boolean enabled,
            String mchId,
            String appId,
            String mchSerialNo,
            String privateKeyPem,
            String privateKeyPath,
            String apiV3Key,
            String authMode, // public_key | auto_cert
            String publicKeyId,
            String publicKeyPem,
            String publicKeyPath,
            String notifyUrl,
            String refundNotifyUrl,
            String source,
            String updatedBy,
            String updatedAt
    ) {
        public boolean usesPublicKeyMode() {
            if ("auto_cert".equalsIgnoreCase(authMode)) return false;
            return !publicKeyId.isEmpty() && (!publicKeyPem.isEmpty() || !publicKeyPath.isEmpty());
        }

        public boolean isConfigured() {
            boolean hasPrivateKey = !privateKeyPem.isEmpty() || !privateKeyPath.isEmpty();
            return enabled && !mchId.isEmpty() && !appId.isEmpty()
                    && !mchSerialNo.isEmpty() && hasPrivateKey && !apiV3Key.isEmpty();
        }
    }

    public record AlipayConfigSnapshot(
            boolean enabled,
            String appId,
            String sellerId,
            String gatewayUrl,
            String privateKey,
            String alipayPublicKey,
            String signType,
            String notifyUrl,
            String returnUrl,
            String source,
            String updatedBy,
            String updatedAt
    ) {
        public boolean isConfigured() {
            return enabled && !appId.isEmpty() && !privateKey.isEmpty() && !alipayPublicKey.isEmpty();
        }
    }

    public record BankTransferConfigSnapshot(
            boolean enabled,
            String accountName,
            String bankName,
            String accountNumber,
            String bankBranchCode,
            int expireHours,
            String source,
            String updatedBy,
            String updatedAt
    ) {
        public boolean isConfigured() {
            return enabled && !accountName.isEmpty() && !bankName.isEmpty() && !accountNumber.isEmpty();
        }
    }

    public record FinancePolicySnapshot(
            String sellerCompanyName,
            String sellerTaxNo,
            String sellerAddressPhone,
            String defaultInvoiceType,
            int defaultTaxRateBps,
            int defaultPaymentExpireMinutes,
            boolean v21AnnualOnlyNewContracts,
            String publicWebhookBaseUrl,
            String source,
            String updatedBy,
            String updatedAt
    ) {}

    private final PaymentChannelConfigRepository configRepo;
    private final AuditChainService auditChainService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;
    private final TenantScopeGuard scopeGuard;

    // Environment defaults from application.yml (platform defaults)
    private final WechatConfigSnapshot envWechat;
    private final AlipayConfigSnapshot envAlipay;
    private final BankTransferConfigSnapshot envBank;
    private final FinancePolicySnapshot envPolicy;

    private final AtomicLong configRevision = new AtomicLong(1L);
    private volatile long cacheLoadedAtMs = 0L;
    // Keyed by PaymentChannelConfig.configId (`<tenantId>:<channelGroup>`)
    private volatile Map<String, PaymentChannelConfig> cachedRows = Map.of();

    @Autowired
    public FinanceChannelConfigService(
            PaymentChannelConfigRepository configRepo,
            AuditChainService auditChainService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper,
            ObjectProvider<TenantScopeGuard> scopeGuardProvider,
            @Value("${yq.hq.payment.wechat.enabled:false}") boolean wxEnabled,
            @Value("${yq.hq.payment.wechat.mch-id:}") String wxMchId,
            @Value("${yq.hq.payment.wechat.app-id:}") String wxAppId,
            @Value("${yq.hq.payment.wechat.mch-serial-no:}") String wxMchSerialNo,
            @Value("${yq.hq.payment.wechat.private-key-pem:}") String wxPrivPem,
            @Value("${yq.hq.payment.wechat.private-key-path:}") String wxPrivPath,
            @Value("${yq.hq.payment.wechat.api-v3-key:}") String wxApiV3Key,
            @Value("${yq.hq.payment.wechat.public-key-id:}") String wxPubKeyId,
            @Value("${yq.hq.payment.wechat.public-key-pem:}") String wxPubPem,
            @Value("${yq.hq.payment.wechat.public-key-path:}") String wxPubPath,
            @Value("${yq.hq.payment.wechat.notify-url:}") String wxNotifyUrl,
            @Value("${yq.hq.payment.wechat.refund-notify-url:}") String wxRefundNotifyUrl,
            @Value("${yq.hq.payment.alipay.enabled:false}") boolean aliEnabled,
            @Value("${yq.hq.payment.alipay.app-id:}") String aliAppId,
            @Value("${yq.hq.payment.alipay.seller-id:}") String aliSellerId,
            @Value("${yq.hq.payment.alipay.gateway-url:https://openapi.alipay.com/gateway.do}") String aliGatewayUrl,
            @Value("${yq.hq.payment.alipay.private-key:}") String aliPrivateKey,
            @Value("${yq.hq.payment.alipay.alipay-public-key:}") String aliPublicKey,
            @Value("${yq.hq.payment.alipay.sign-type:RSA2}") String aliSignType,
            @Value("${yq.hq.payment.alipay.notify-url:}") String aliNotifyUrl,
            @Value("${yq.hq.payment.alipay.return-url:}") String aliReturnUrl,
            @Value("${yq.hq.payment.bank-transfer.enabled:true}") boolean bankEnabled,
            @Value("${yq.hq.payment.bank-transfer.account-name:元企科技（珠海）有限公司}") String bankAccountName,
            @Value("${yq.hq.payment.bank-transfer.bank-name:中国建设银行珠海分行营业部}") String bankName,
            @Value("${yq.hq.payment.bank-transfer.account-number:请在生产环境配置对公收款账号}") String bankAccountNo,
            @Value("${yq.hq.payment.bank-transfer.bank-branch-code:}") String bankBranchCode,
            @Value("${yq.hq.payment.bank-transfer.expire-hours:168}") int bankExpireHours,
            @Value("${yq.hq.payment.default-expire-minutes:120}") int defaultExpireMinutes,
            @Value("${yq.hq.billing.v21-annual-only-new-contracts:false}") boolean v21AnnualOnly
    ) {
        this.configRepo = configRepo;
        this.auditChainService = auditChainService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
        this.scopeGuard = scopeGuardProvider != null ? scopeGuardProvider.getIfAvailable() : null;

        String defaultWxAuthMode = (!trim(wxPubKeyId).isEmpty() && (!unescapePem(wxPubPem).isEmpty() || !trim(wxPubPath).isEmpty()))
                ? "public_key" : "auto_cert";
        this.envWechat = new WechatConfigSnapshot(
                wxEnabled, trim(wxMchId), trim(wxAppId), trim(wxMchSerialNo),
                unescapePem(wxPrivPem), trim(wxPrivPath), trim(wxApiV3Key),
                defaultWxAuthMode, trim(wxPubKeyId), unescapePem(wxPubPem), trim(wxPubPath),
                trim(wxNotifyUrl), trim(wxRefundNotifyUrl), "env", null, null
        );
        this.envAlipay = new AlipayConfigSnapshot(
                aliEnabled, trim(aliAppId), trim(aliSellerId),
                trim(aliGatewayUrl).isEmpty() ? "https://openapi.alipay.com/gateway.do" : trim(aliGatewayUrl),
                normalizeKeyBody(aliPrivateKey), normalizeKeyBody(aliPublicKey),
                trim(aliSignType).isEmpty() ? "RSA2" : trim(aliSignType).toUpperCase(Locale.ROOT),
                trim(aliNotifyUrl), trim(aliReturnUrl), "env", null, null
        );
        this.envBank = new BankTransferConfigSnapshot(
                bankEnabled, trim(bankAccountName), trim(bankName), trim(bankAccountNo),
                trim(bankBranchCode), Math.max(1, bankExpireHours), "env", null, null
        );
        this.envPolicy = new FinancePolicySnapshot(
                trim(bankAccountName).isEmpty() ? "元企科技（珠海）有限公司" : trim(bankAccountName),
                "", "", "vat_normal", 600, Math.max(5, defaultExpireMinutes),
                v21AnnualOnly, "https://edu.arena.yuanqee.cn", "env", null, null
        );
    }

    public long getConfigRevision() {
        ensureFreshCache();
        return configRevision.get();
    }

    private Map<String, PaymentChannelConfig> ensureFreshCache() {
        long now = System.currentTimeMillis();
        if (now - cacheLoadedAtMs > CACHE_TTL_MS) {
            synchronized (this) {
                if (System.currentTimeMillis() - cacheLoadedAtMs > CACHE_TTL_MS) {
                    try {
                        List<PaymentChannelConfig> all = TenantContext.runAsSystem(() -> configRepo.findAll());
                        Map<String, PaymentChannelConfig> next = new HashMap<>();
                        for (PaymentChannelConfig row : all) {
                            next.put(row.getConfigId(), row);
                        }
                        if (!sameVersions(cachedRows, next)) {
                            configRevision.incrementAndGet();
                        }
                        cachedRows = next;
                        cacheLoadedAtMs = System.currentTimeMillis();
                    } catch (Exception ignored) {
                    }
                }
            }
        }
        return cachedRows;
    }

    private void invalidateCacheImmediately() {
        synchronized (this) {
            cacheLoadedAtMs = 0L;
            configRevision.incrementAndGet();
        }
        ensureFreshCache();
    }

    private static boolean sameVersions(Map<String, PaymentChannelConfig> a, Map<String, PaymentChannelConfig> b) {
        if (a.size() != b.size()) return false;
        for (Map.Entry<String, PaymentChannelConfig> e : a.entrySet()) {
            PaymentChannelConfig other = b.get(e.getKey());
            if (other == null || other.getVersion() != e.getValue().getVersion()
                    || !Objects.equals(other.getUpdatedAt(), e.getValue().getUpdatedAt())) {
                return false;
            }
        }
        return true;
    }

    private String activeTenantId() {
        return TenantContext.currentWriteTenantId();
    }

    private boolean allowsPlatformFallback(String tenantId) {
        if (TenantContext.DEFAULT_TENANT_ID.equals(tenantId)) return false;
        return scopeGuard == null || scopeGuard.isFallbackToPlatformPayment(tenantId);
    }

    private boolean allowsCustomChannels(String tenantId) {
        if (TenantContext.DEFAULT_TENANT_ID.equals(tenantId)) return true;
        return scopeGuard == null || scopeGuard.isCustomPaymentChannelsAllowed(tenantId);
    }

    public WechatConfigSnapshot getWechatConfig() {
        return getWechatConfig(activeTenantId());
    }

    public WechatConfigSnapshot getWechatConfig(String tenantId) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        Map<String, PaymentChannelConfig> rows = ensureFreshCache();
        PaymentChannelConfig own = rows.get(PaymentChannelConfig.composeId(tid, GROUP_WECHAT));
        if (own != null) {
            return mapWechatRow(own, TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envWechat : emptyWechat(), "database");
        }
        if (TenantContext.DEFAULT_TENANT_ID.equals(tid)) {
            return envWechat;
        }
        if (allowsPlatformFallback(tid)) {
            WechatConfigSnapshot plat = getWechatConfig(TenantContext.DEFAULT_TENANT_ID);
            return new WechatConfigSnapshot(
                    plat.enabled(), plat.mchId(), plat.appId(), plat.mchSerialNo(),
                    plat.privateKeyPem(), plat.privateKeyPath(), plat.apiV3Key(),
                    plat.authMode(), plat.publicKeyId(), plat.publicKeyPem(), plat.publicKeyPath(),
                    plat.notifyUrl(), plat.refundNotifyUrl(), "platform_fallback", plat.updatedBy(), plat.updatedAt()
            );
        }
        return emptyWechat();
    }

    private WechatConfigSnapshot getOwnWechatRowOrEmpty(String tenantId) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        PaymentChannelConfig own = ensureFreshCache().get(PaymentChannelConfig.composeId(tid, GROUP_WECHAT));
        if (own != null) {
            return mapWechatRow(own, TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envWechat : emptyWechat(), "database");
        }
        return TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envWechat : emptyWechat();
    }

    private WechatConfigSnapshot mapWechatRow(PaymentChannelConfig row, WechatConfigSnapshot fallback, String source) {
        Map<String, Object> m = parseMap(row.getConfigJson());
        return new WechatConfigSnapshot(
                row.isEnabled(),
                strOr(m, "mch_id", fallback.mchId()),
                strOr(m, "app_id", fallback.appId()),
                strOr(m, "mch_serial_no", fallback.mchSerialNo()),
                unescapePem(strOr(m, "private_key_pem", fallback.privateKeyPem())),
                strOr(m, "private_key_path", fallback.privateKeyPath()),
                strOr(m, "api_v3_key", fallback.apiV3Key()),
                strOr(m, "auth_mode", fallback.authMode()),
                strOr(m, "public_key_id", fallback.publicKeyId()),
                unescapePem(strOr(m, "public_key_pem", fallback.publicKeyPem())),
                strOr(m, "public_key_path", fallback.publicKeyPath()),
                strOr(m, "notify_url", fallback.notifyUrl()),
                strOr(m, "refund_notify_url", fallback.refundNotifyUrl()),
                source,
                row.getUpdatedBy(),
                row.getUpdatedAt()
        );
    }

    private static WechatConfigSnapshot emptyWechat() {
        return new WechatConfigSnapshot(false, "", "", "", "", "", "", "public_key", "", "", "", "", "", "unconfigured", null, null);
    }

    public AlipayConfigSnapshot getAlipayConfig() {
        return getAlipayConfig(activeTenantId());
    }

    public AlipayConfigSnapshot getAlipayConfig(String tenantId) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        Map<String, PaymentChannelConfig> rows = ensureFreshCache();
        PaymentChannelConfig own = rows.get(PaymentChannelConfig.composeId(tid, GROUP_ALIPAY));
        if (own != null) {
            return mapAlipayRow(own, TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envAlipay : emptyAlipay(), "database");
        }
        if (TenantContext.DEFAULT_TENANT_ID.equals(tid)) {
            return envAlipay;
        }
        if (allowsPlatformFallback(tid)) {
            AlipayConfigSnapshot plat = getAlipayConfig(TenantContext.DEFAULT_TENANT_ID);
            return new AlipayConfigSnapshot(
                    plat.enabled(), plat.appId(), plat.sellerId(), plat.gatewayUrl(),
                    plat.privateKey(), plat.alipayPublicKey(), plat.signType(),
                    plat.notifyUrl(), plat.returnUrl(), "platform_fallback", plat.updatedBy(), plat.updatedAt()
            );
        }
        return emptyAlipay();
    }

    private AlipayConfigSnapshot getOwnAlipayRowOrEmpty(String tenantId) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        PaymentChannelConfig own = ensureFreshCache().get(PaymentChannelConfig.composeId(tid, GROUP_ALIPAY));
        if (own != null) {
            return mapAlipayRow(own, TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envAlipay : emptyAlipay(), "database");
        }
        return TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envAlipay : emptyAlipay();
    }

    private AlipayConfigSnapshot mapAlipayRow(PaymentChannelConfig row, AlipayConfigSnapshot fallback, String source) {
        Map<String, Object> m = parseMap(row.getConfigJson());
        String gw = strOr(m, "gateway_url", fallback.gatewayUrl());
        String sign = strOr(m, "sign_type", fallback.signType());
        return new AlipayConfigSnapshot(
                row.isEnabled(),
                strOr(m, "app_id", fallback.appId()),
                strOr(m, "seller_id", fallback.sellerId()),
                gw.isEmpty() ? "https://openapi.alipay.com/gateway.do" : gw,
                normalizeKeyBody(strOr(m, "private_key", fallback.privateKey())),
                normalizeKeyBody(strOr(m, "alipay_public_key", fallback.alipayPublicKey())),
                sign.isEmpty() ? "RSA2" : sign.toUpperCase(Locale.ROOT),
                strOr(m, "notify_url", fallback.notifyUrl()),
                strOr(m, "return_url", fallback.returnUrl()),
                source,
                row.getUpdatedBy(),
                row.getUpdatedAt()
        );
    }

    private static AlipayConfigSnapshot emptyAlipay() {
        return new AlipayConfigSnapshot(false, "", "", "https://openapi.alipay.com/gateway.do", "", "", "RSA2", "", "", "unconfigured", null, null);
    }

    public BankTransferConfigSnapshot getBankTransferConfig() {
        return getBankTransferConfig(activeTenantId());
    }

    public BankTransferConfigSnapshot getBankTransferConfig(String tenantId) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        Map<String, PaymentChannelConfig> rows = ensureFreshCache();
        PaymentChannelConfig own = rows.get(PaymentChannelConfig.composeId(tid, GROUP_BANK));
        if (own != null) {
            return mapBankRow(own, TenantContext.DEFAULT_TENANT_ID.equals(tid) ? envBank : emptyBank(), "database");
        }
        if (TenantContext.DEFAULT_TENANT_ID.equals(tid)) {
            return envBank;
        }
        if (allowsPlatformFallback(tid)) {
            BankTransferConfigSnapshot plat = getBankTransferConfig(TenantContext.DEFAULT_TENANT_ID);
            return new BankTransferConfigSnapshot(
                    plat.enabled(), plat.accountName(), plat.bankName(), plat.accountNumber(),
                    plat.bankBranchCode(), plat.expireHours(), "platform_fallback", plat.updatedBy(), plat.updatedAt()
            );
        }
        return emptyBank();
    }

    private BankTransferConfigSnapshot mapBankRow(PaymentChannelConfig row, BankTransferConfigSnapshot fallback, String source) {
        Map<String, Object> m = parseMap(row.getConfigJson());
        return new BankTransferConfigSnapshot(
                row.isEnabled(),
                strOr(m, "account_name", fallback.accountName()),
                strOr(m, "bank_name", fallback.bankName()),
                strOr(m, "account_number", fallback.accountNumber()),
                strOr(m, "bank_branch_code", fallback.bankBranchCode()),
                intOr(m, "expire_hours", fallback.expireHours()),
                source,
                row.getUpdatedBy(),
                row.getUpdatedAt()
        );
    }

    private static BankTransferConfigSnapshot emptyBank() {
        return new BankTransferConfigSnapshot(false, "", "", "", "", 168, "unconfigured", null, null);
    }

    public FinancePolicySnapshot getFinancePolicy() {
        return getFinancePolicy(activeTenantId());
    }

    public FinancePolicySnapshot getFinancePolicy(String tenantId) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        Map<String, PaymentChannelConfig> rows = ensureFreshCache();
        PaymentChannelConfig own = rows.get(PaymentChannelConfig.composeId(tid, GROUP_POLICY));
        if (own != null) {
            Map<String, Object> m = parseMap(own.getConfigJson());
            return new FinancePolicySnapshot(
                    strOr(m, "seller_company_name", envPolicy.sellerCompanyName()),
                    strOr(m, "seller_tax_no", envPolicy.sellerTaxNo()),
                    strOr(m, "seller_address_phone", envPolicy.sellerAddressPhone()),
                    strOr(m, "default_invoice_type", envPolicy.defaultInvoiceType()),
                    intOr(m, "default_tax_rate_bps", envPolicy.defaultTaxRateBps()),
                    intOr(m, "default_payment_expire_minutes", envPolicy.defaultPaymentExpireMinutes()),
                    boolOr(m, "v21_annual_only_new_contracts", envPolicy.v21AnnualOnlyNewContracts()),
                    strOr(m, "public_webhook_base_url", envPolicy.publicWebhookBaseUrl()),
                    "database",
                    own.getUpdatedBy(),
                    own.getUpdatedAt()
            );
        }
        if (!TenantContext.DEFAULT_TENANT_ID.equals(tid)) {
            FinancePolicySnapshot plat = getFinancePolicy(TenantContext.DEFAULT_TENANT_ID);
            String tenantCompany = scopeGuard != null
                    ? scopeGuard.findTenant(tid).map(t -> t.getTenantName()).orElse(plat.sellerCompanyName())
                    : plat.sellerCompanyName();
            return new FinancePolicySnapshot(
                    tenantCompany, "", "", plat.defaultInvoiceType(),
                    plat.defaultTaxRateBps(), plat.defaultPaymentExpireMinutes(),
                    plat.v21AnnualOnlyNewContracts(), plat.publicWebhookBaseUrl(),
                    "platform_fallback", plat.updatedBy(), plat.updatedAt()
            );
        }
        return envPolicy;
    }

    /**
     * Returns all 4 configuration groups for the active tenant with secrets strictly redacted / masked.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getAllMaskedConfigs() {
        ensureFreshCache();
        String tid = activeTenantId();
        WechatConfigSnapshot wx = getWechatConfig(tid);
        AlipayConfigSnapshot ali = getAlipayConfig(tid);
        BankTransferConfigSnapshot bank = getBankTransferConfig(tid);
        FinancePolicySnapshot pol = getFinancePolicy(tid);

        String baseUrl = pol.publicWebhookBaseUrl().replaceAll("/+$", "");
        if (baseUrl.isEmpty()) baseUrl = "https://edu.arena.yuanqee.cn";
        String webhookPrefix = TenantContext.DEFAULT_TENANT_ID.equals(tid)
                ? (baseUrl + "/master/api/v1/payments/webhooks")
                : (baseUrl + "/master/api/v1/payments/webhooks/" + tid);

        Map<String, Object> wechatOut = new LinkedHashMap<>();
        wechatOut.put("enabled", wx.enabled());
        wechatOut.put("configured", wx.isConfigured());
        wechatOut.put("mch_id", wx.mchId());
        wechatOut.put("app_id", wx.appId());
        wechatOut.put("mch_serial_no", wx.mchSerialNo());
        wechatOut.put("auth_mode", wx.usesPublicKeyMode() ? "public_key" : "auto_cert");
        wechatOut.put("public_key_id", wx.publicKeyId());
        wechatOut.put("private_key_configured", !wx.privateKeyPem().isEmpty() || !wx.privateKeyPath().isEmpty());
        wechatOut.put("private_key_path", wx.privateKeyPath());
        wechatOut.put("api_v3_key_configured", !wx.apiV3Key().isEmpty());
        wechatOut.put("api_v3_key_masked", maskSecret(wx.apiV3Key()));
        wechatOut.put("public_key_configured", !wx.publicKeyPem().isEmpty() || !wx.publicKeyPath().isEmpty());
        wechatOut.put("public_key_path", wx.publicKeyPath());
        wechatOut.put("notify_url", wx.notifyUrl().isEmpty() ? (webhookPrefix + "/wechat-v3") : wx.notifyUrl());
        wechatOut.put("refund_notify_url", wx.refundNotifyUrl().isEmpty() ? (webhookPrefix + "/wechat-v3/refund") : wx.refundNotifyUrl());
        wechatOut.put("source", wx.source());
        wechatOut.put("updated_by", wx.updatedBy());
        wechatOut.put("updated_at", wx.updatedAt());

        Map<String, Object> alipayOut = new LinkedHashMap<>();
        alipayOut.put("enabled", ali.enabled());
        alipayOut.put("configured", ali.isConfigured());
        alipayOut.put("app_id", ali.appId());
        alipayOut.put("seller_id", ali.sellerId());
        alipayOut.put("gateway_url", ali.gatewayUrl());
        alipayOut.put("sign_type", ali.signType());
        alipayOut.put("private_key_configured", !ali.privateKey().isEmpty());
        alipayOut.put("alipay_public_key_configured", !ali.alipayPublicKey().isEmpty());
        alipayOut.put("notify_url", ali.notifyUrl().isEmpty() ? (webhookPrefix + "/alipay") : ali.notifyUrl());
        alipayOut.put("return_url", ali.returnUrl().isEmpty() ? (baseUrl + "/master/?tab=billing") : ali.returnUrl());
        alipayOut.put("source", ali.source());
        alipayOut.put("updated_by", ali.updatedBy());
        alipayOut.put("updated_at", ali.updatedAt());

        Map<String, Object> bankOut = new LinkedHashMap<>();
        bankOut.put("enabled", bank.enabled());
        bankOut.put("configured", bank.isConfigured());
        bankOut.put("account_name", bank.accountName());
        bankOut.put("bank_name", bank.bankName());
        bankOut.put("account_number", bank.accountNumber());
        bankOut.put("bank_branch_code", bank.bankBranchCode());
        bankOut.put("expire_hours", bank.expireHours());
        bankOut.put("source", bank.source());
        bankOut.put("updated_by", bank.updatedBy());
        bankOut.put("updated_at", bank.updatedAt());

        Map<String, Object> policyOut = new LinkedHashMap<>();
        policyOut.put("seller_company_name", pol.sellerCompanyName());
        policyOut.put("seller_tax_no", pol.sellerTaxNo());
        policyOut.put("seller_address_phone", pol.sellerAddressPhone());
        policyOut.put("default_invoice_type", pol.defaultInvoiceType());
        policyOut.put("default_tax_rate_bps", pol.defaultTaxRateBps());
        policyOut.put("default_payment_expire_minutes", pol.defaultPaymentExpireMinutes());
        policyOut.put("v21_annual_only_new_contracts", pol.v21AnnualOnlyNewContracts());
        policyOut.put("public_webhook_base_url", baseUrl);
        policyOut.put("source", pol.source());
        policyOut.put("updated_by", pol.updatedBy());
        policyOut.put("updated_at", pol.updatedAt());

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("tenant_id", tid);
        resp.put("allow_custom_payment_channels", allowsCustomChannels(tid));
        resp.put("fallback_to_platform_payment", allowsPlatformFallback(tid));
        resp.put("hot_reload_revision", configRevision.get());
        resp.put("wechat_v3", wechatOut);
        resp.put("alipay", alipayOut);
        resp.put("bank_transfer", bankOut);
        resp.put("finance_policy", policyOut);
        return resp;
    }

    private void assertCustomPaymentChannelsAllowed(String tid) {
        if (!allowsCustomChannels(tid) && !TenantContext.isPlatformScope()) {
            throw new BusinessException(ErrorCode.FORBIDDEN,
                    "当前租户已由平台策略设置为统一走平台收款通道，不可自定义收款商户密钥");
        }
    }

    @Transactional
    public Map<String, Object> saveWechatConfig(SaveWechatConfigRequest req, CryptoService.TokenClaims actor) {
        String tid = activeTenantId();
        assertCustomPaymentChannelsAllowed(tid);
        WechatConfigSnapshot cur = getOwnWechatRowOrEmpty(tid);
        boolean clear = Boolean.TRUE.equals(req.clearSecrets());
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("mch_id", req.mchId() != null ? trim(req.mchId()) : cur.mchId());
        m.put("app_id", req.appId() != null ? trim(req.appId()) : cur.appId());
        m.put("mch_serial_no", req.mchSerialNo() != null ? trim(req.mchSerialNo()) : cur.mchSerialNo());
        m.put("private_key_pem", resolveSecret(req.privateKeyPem(), cur.privateKeyPem(), clear, true));
        m.put("private_key_path", req.privateKeyPath() != null ? trim(req.privateKeyPath()) : cur.privateKeyPath());
        m.put("api_v3_key", resolveSecret(req.apiV3Key(), cur.apiV3Key(), clear, false));
        m.put("auth_mode", (req.authMode() != null && !req.authMode().isBlank()) ? req.authMode().trim() : cur.authMode());
        m.put("public_key_id", req.publicKeyId() != null ? trim(req.publicKeyId()) : cur.publicKeyId());
        m.put("public_key_pem", resolveSecret(req.publicKeyPem(), cur.publicKeyPem(), clear, true));
        m.put("public_key_path", req.publicKeyPath() != null ? trim(req.publicKeyPath()) : cur.publicKeyPath());
        m.put("notify_url", req.notifyUrl() != null ? trim(req.notifyUrl()) : cur.notifyUrl());
        m.put("refund_notify_url", req.refundNotifyUrl() != null ? trim(req.refundNotifyUrl()) : cur.refundNotifyUrl());

        boolean enabled = req.enabled() != null ? req.enabled() : cur.enabled();
        persistConfig(tid, GROUP_WECHAT, "微信支付 V3 官方直连", enabled, m, actor);
        return getAllMaskedConfigs();
    }

    @Transactional
    public Map<String, Object> saveAlipayConfig(SaveAlipayConfigRequest req, CryptoService.TokenClaims actor) {
        String tid = activeTenantId();
        assertCustomPaymentChannelsAllowed(tid);
        AlipayConfigSnapshot cur = getOwnAlipayRowOrEmpty(tid);
        boolean clear = Boolean.TRUE.equals(req.clearSecrets());
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("app_id", req.appId() != null ? trim(req.appId()) : cur.appId());
        m.put("seller_id", req.sellerId() != null ? trim(req.sellerId()) : cur.sellerId());
        m.put("gateway_url", (req.gatewayUrl() != null && !req.gatewayUrl().isBlank()) ? trim(req.gatewayUrl()) : cur.gatewayUrl());
        String nextPriv = clear ? "" : (req.privateKey() != null && !req.privateKey().isBlank() ? normalizeKeyBody(req.privateKey()) : cur.privateKey());
        String nextPub = clear ? "" : (req.alipayPublicKey() != null && !req.alipayPublicKey().isBlank() ? normalizeKeyBody(req.alipayPublicKey()) : cur.alipayPublicKey());
        m.put("private_key", nextPriv);
        m.put("alipay_public_key", nextPub);
        m.put("sign_type", (req.signType() != null && !req.signType().isBlank()) ? trim(req.signType()).toUpperCase(Locale.ROOT) : cur.signType());
        m.put("notify_url", req.notifyUrl() != null ? trim(req.notifyUrl()) : cur.notifyUrl());
        m.put("return_url", req.returnUrl() != null ? trim(req.returnUrl()) : cur.returnUrl());

        boolean enabled = req.enabled() != null ? req.enabled() : cur.enabled();
        persistConfig(tid, GROUP_ALIPAY, "支付宝官方直连", enabled, m, actor);
        return getAllMaskedConfigs();
    }

    @Transactional
    public Map<String, Object> saveBankTransferConfig(SaveBankTransferConfigRequest req, CryptoService.TokenClaims actor) {
        String tid = activeTenantId();
        assertCustomPaymentChannelsAllowed(tid);
        BankTransferConfigSnapshot cur = getBankTransferConfig(tid);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("account_name", trim(req.accountName()));
        m.put("bank_name", trim(req.bankName()));
        m.put("account_number", trim(req.accountNumber()));
        m.put("bank_branch_code", req.bankBranchCode() != null ? trim(req.bankBranchCode()) : cur.bankBranchCode());
        m.put("expire_hours", req.expireHours() != null ? req.expireHours() : cur.expireHours());

        boolean enabled = req.enabled() != null ? req.enabled() : cur.enabled();
        persistConfig(tid, GROUP_BANK, "对公银行转账收款账户", enabled, m, actor);
        return getAllMaskedConfigs();
    }

    @Transactional
    public Map<String, Object> saveFinancePolicy(SaveFinancePolicyRequest req, CryptoService.TokenClaims actor) {
        String tid = activeTenantId();
        FinancePolicySnapshot cur = getFinancePolicy(tid);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("seller_company_name", (req.sellerCompanyName() != null && !req.sellerCompanyName().isBlank()) ? trim(req.sellerCompanyName()) : cur.sellerCompanyName());
        m.put("seller_tax_no", req.sellerTaxNo() != null ? trim(req.sellerTaxNo()) : cur.sellerTaxNo());
        m.put("seller_address_phone", req.sellerAddressPhone() != null ? trim(req.sellerAddressPhone()) : cur.sellerAddressPhone());
        m.put("default_invoice_type", (req.defaultInvoiceType() != null && !req.defaultInvoiceType().isBlank()) ? trim(req.defaultInvoiceType()) : cur.defaultInvoiceType());
        m.put("default_tax_rate_bps", req.defaultTaxRateBps() != null ? req.defaultTaxRateBps() : cur.defaultTaxRateBps());
        m.put("default_payment_expire_minutes", req.defaultPaymentExpireMinutes() != null ? req.defaultPaymentExpireMinutes() : cur.defaultPaymentExpireMinutes());
        m.put("v21_annual_only_new_contracts", req.v21AnnualOnlyNewContracts() != null ? req.v21AnnualOnlyNewContracts() : cur.v21AnnualOnlyNewContracts());
        m.put("public_webhook_base_url", (req.publicWebhookBaseUrl() != null && !req.publicWebhookBaseUrl().isBlank()) ? trim(req.publicWebhookBaseUrl()) : cur.publicWebhookBaseUrl());

        persistConfig(tid, GROUP_POLICY, "财务开票与 V2.1 计费策略", true, m, actor);
        return getAllMaskedConfigs();
    }

    @Transactional(readOnly = true)
    public Map<String, Object> testChannelConfig(String group) {
        String tid = activeTenantId();
        String norm = trim(group).toLowerCase(Locale.ROOT);
        List<Map<String, Object>> checks = new ArrayList<>();

        switch (norm) {
            case GROUP_WECHAT -> {
                WechatConfigSnapshot wx = getWechatConfig(tid);
                addCheck(checks, "通道启用开关", wx.enabled(), wx.enabled() ? ("已启用（来源=" + wx.source() + "）") : "未启用（请先打开启用开关）");
                addCheck(checks, "商户号 / AppID / 证书序列号",
                        !wx.mchId().isEmpty() && !wx.appId().isEmpty() && !wx.mchSerialNo().isEmpty(),
                        (!wx.mchId().isEmpty() && !wx.appId().isEmpty() && !wx.mchSerialNo().isEmpty())
                                ? ("mch_id=" + wx.mchId() + ", app_id=" + wx.appId())
                                : "请完整填写商户号、AppID 与商户证书序列号");
                int apiKeyBytes = wx.apiV3Key().getBytes(StandardCharsets.UTF_8).length;
                addCheck(checks, "APIv3 密钥长度校验", apiKeyBytes == 32,
                        apiKeyBytes == 32 ? "APIv3 密钥为标准 32 字节 AES-256 密钥" : ("当前长度 " + apiKeyBytes + " 字节，微信支付 V3 强制要求 32 字节"));
                boolean privOk = false;
                String privMsg;
                try {
                    if (!wx.privateKeyPem().isEmpty()) {
                        PemUtil.loadPrivateKeyFromString(wx.privateKeyPem());
                        privOk = true;
                        privMsg = "商户 RSA 私钥 PEM 解析通过";
                    } else if (!wx.privateKeyPath().isEmpty()) {
                        PemUtil.loadPrivateKeyFromPath(wx.privateKeyPath());
                        privOk = true;
                        privMsg = "商户 RSA 私钥文件路径加载通过";
                    } else {
                        privMsg = "尚未配置商户 API 私钥";
                    }
                } catch (Exception e) {
                    privMsg = "商户私钥解析失败：" + e.getMessage();
                }
                addCheck(checks, "商户 API 私钥解析", privOk, privMsg);

                if (wx.usesPublicKeyMode()) {
                    boolean pubOk = false;
                    String pubMsg;
                    try {
                        if (!wx.publicKeyPem().isEmpty()) {
                            PemUtil.loadPublicKeyFromString(wx.publicKeyPem());
                            pubOk = true;
                            pubMsg = "微信支付公钥（RSAPublicKeyConfig）解析通过";
                        } else {
                            PemUtil.loadPublicKeyFromPath(wx.publicKeyPath());
                            pubOk = true;
                            pubMsg = "微信支付公钥路径加载通过";
                        }
                    } catch (Exception e) {
                        pubMsg = "微信支付公钥解析失败：" + e.getMessage();
                    }
                    addCheck(checks, "微信支付公钥校验", pubOk, pubMsg);
                } else {
                    addCheck(checks, "平台证书验签模式", true, "已采用 RSAAutoCertificateConfig 自动轮换平台证书模式");
                }
                boolean urlOk = wx.notifyUrl().startsWith("https://");
                addCheck(checks, "异步回调地址 HTTPS", urlOk,
                        urlOk ? wx.notifyUrl() : "微信支付 V3 要求回调地址必须为公网 https:// 域名");
            }
            case GROUP_ALIPAY -> {
                AlipayConfigSnapshot ali = getAlipayConfig(tid);
                addCheck(checks, "通道启用开关", ali.enabled(), ali.enabled() ? ("已启用（来源=" + ali.source() + "）") : "未启用");
                addCheck(checks, "应用 ID 与网关地址",
                        !ali.appId().isEmpty() && ali.gatewayUrl().startsWith("https://"),
                        !ali.appId().isEmpty() ? ("app_id=" + ali.appId() + " · " + ali.gatewayUrl()) : "请填写支付宝应用 AppID");
                boolean signOk = false;
                String signMsg;
                try {
                    if (ali.privateKey().isEmpty()) {
                        signMsg = "尚未配置应用 RSA2 私钥";
                    } else {
                        String testSig = AlipaySignature.rsa256Sign("yq_arena_self_test=ok", ali.privateKey(), "UTF-8");
                        signOk = testSig != null && !testSig.isBlank();
                        signMsg = "应用私钥 RSA2 签名自检通过（密文签出 " + testSig.length() + " 字符）";
                    }
                } catch (Exception e) {
                    signMsg = "应用私钥 RSA2 签名失败：" + e.getMessage();
                }
                addCheck(checks, "应用私钥 RSA2 签名自检", signOk, signMsg);

                boolean pubOk = false;
                String pubMsg;
                try {
                    if (ali.alipayPublicKey().isEmpty()) {
                        pubMsg = "尚未配置支付宝公钥";
                    } else {
                        byte[] decoded = Base64.getDecoder().decode(ali.alipayPublicKey());
                        KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(decoded));
                        pubOk = true;
                        pubMsg = "支付宝 X.509 RSA 公钥结构校验通过";
                    }
                } catch (Exception e) {
                    pubMsg = "支付宝公钥格式错误：" + e.getMessage();
                }
                addCheck(checks, "支付宝公钥格式校验", pubOk, pubMsg);

                boolean notifyOk = ali.notifyUrl().startsWith("https://");
                addCheck(checks, "异步回调地址 HTTPS", notifyOk,
                        notifyOk ? ali.notifyUrl() : "建议配置公网 https:// 异步回调地址");
            }
            case GROUP_BANK -> {
                BankTransferConfigSnapshot bank = getBankTransferConfig(tid);
                addCheck(checks, "通道启用开关", bank.enabled(), bank.enabled() ? ("已启用（来源=" + bank.source() + "）") : "未启用");
                addCheck(checks, "对公户名与开户行",
                        !bank.accountName().isEmpty() && !bank.bankName().isEmpty(),
                        bank.accountName() + " · " + bank.bankName());
                String digits = bank.accountNumber().replaceAll("[\\s-]", "");
                boolean acctOk = digits.matches("\\d{8,32}");
                addCheck(checks, "对公银行账号格式", acctOk,
                        acctOk ? ("账号位数正常（" + digits.length() + " 位数字）") : "请填写真实 8–32 位数字对公银行账号（当前为占位说明或含非数字字符）");
            }
            default -> throw new BusinessException(ErrorCode.BAD_REQUEST, "不支持自检的配置分组：" + group);
        }

        boolean allPassed = checks.stream().allMatch(c -> Boolean.TRUE.equals(c.get("ok")));
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("tenant_id", tid);
        resp.put("channel_group", norm);
        resp.put("passed", allPassed);
        resp.put("checks", checks);
        resp.put("summary", allPassed ? "全部检查项通过，该收款通道可投入生产收款" : "部分配置项未就绪，请按检查项完善后重试");
        return resp;
    }

    private void persistConfig(
            String tenantId,
            String group,
            String displayName,
            boolean enabled,
            Map<String, Object> payload,
            CryptoService.TokenClaims actor
    ) {
        String tid = TenantScopeGuard.normalizeTenantId(tenantId);
        String configId = PaymentChannelConfig.composeId(tid, group);
        String now = auditChainService.nowIso();
        PaymentChannelConfig row = configRepo.findById(configId).orElseGet(() -> {
            PaymentChannelConfig created = new PaymentChannelConfig();
            created.setConfigId(configId);
            created.setTenantId(tid);
            created.setChannelGroup(group);
            return created;
        });
        row.setTenantId(tid);
        row.setChannelGroup(group);
        row.setEnabled(enabled);
        row.setDisplayName(displayName);
        try {
            row.setConfigJson(objectMapper.writeValueAsString(payload));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to serialize channel config JSON", e);
        }
        row.setUpdatedBy(actor.username());
        row.setUpdatedAt(now);
        configRepo.saveAndFlush(row);

        invalidateCacheImmediately();
        redisMiddleware.evictBusinessCaches();
        auditChainService.logAudit(null, "财务与支付配置", actor.username(), actor.role(),
                "update_payment_channel_config",
                "更新租户[" + tid + "]收款/财务配置「" + displayName + "」（分组=" + group + "，启用=" + enabled + "，全密文落库并热生效）");
    }

    private static void addCheck(List<Map<String, Object>> checks, String name, boolean ok, String message) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("name", name);
        item.put("ok", ok);
        item.put("message", message);
        checks.add(item);
    }

    private Map<String, Object> parseMap(String json) {
        try {
            if (json == null || json.isBlank()) return Map.of();
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return Map.of();
        }
    }

    private static String resolveSecret(String incoming, String existing, boolean clear, boolean isPem) {
        if (clear) return "";
        if (incoming == null || incoming.isBlank()) return existing;
        return isPem ? unescapePem(incoming) : trim(incoming);
    }

    private static String strOr(Map<String, Object> m, String key, String fallback) {
        Object v = m.get(key);
        return v == null ? fallback : String.valueOf(v).trim();
    }

    private static int intOr(Map<String, Object> m, String key, int fallback) {
        Object v = m.get(key);
        if (v instanceof Number n) return n.intValue();
        try {
            return v != null ? Integer.parseInt(String.valueOf(v).trim()) : fallback;
        } catch (Exception e) {
            return fallback;
        }
    }

    private static boolean boolOr(Map<String, Object> m, String key, boolean fallback) {
        Object v = m.get(key);
        if (v instanceof Boolean b) return b;
        return v != null ? Boolean.parseBoolean(String.valueOf(v).trim()) : fallback;
    }

    private static String maskSecret(String raw) {
        if (raw == null || raw.isBlank()) return "";
        if (raw.length() <= 8) return "••••••••";
        return raw.substring(0, 4) + "••••" + raw.substring(raw.length() - 4);
    }

    private static String unescapePem(String raw) {
        if (raw == null || raw.isBlank()) return "";
        return raw.replace("\\n", "\n").trim();
    }

    private static String normalizeKeyBody(String pemOrBase64) {
        if (pemOrBase64 == null) return "";
        return pemOrBase64
                .replace("\\n", "\n")
                .replaceAll("-----BEGIN [A-Z0-9 ]+-----", "")
                .replaceAll("-----END [A-Z0-9 ]+-----", "")
                .replaceAll("\\s+", "")
                .trim();
    }

    private static String trim(String s) {
        return s == null ? "" : s.trim();
    }
}
