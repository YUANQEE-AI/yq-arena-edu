package cn.yuanqee.arena.hq.billing.payment.gateway;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService.BankTransferConfigSnapshot;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

/**
 * Official B2B Corporate Bank Transfer rail backed by hot-reloadable encrypted web configuration.
 */
@Component
public class BankTransferGatewayAdapter implements PaymentChannelGateway {

    private final FinanceChannelConfigService configService;

    public BankTransferGatewayAdapter(FinanceChannelConfigService configService) {
        this.configService = configService;
    }

    public int getExpireHours() {
        return Math.max(1, configService.getBankTransferConfig().expireHours());
    }

    @Override
    public Set<String> supportedChannels() {
        return Set.of(CHANNEL_BANK_TRANSFER);
    }

    @Override
    public String displayName() {
        return "对公银行转账（B2B 电子回单核销）";
    }

    @Override
    public boolean isEnabled() {
        return configService.getBankTransferConfig().enabled();
    }

    @Override
    public boolean isConfigured() {
        return configService.getBankTransferConfig().isConfigured();
    }

    @Override
    public Map<String, Object> describeStatus() {
        BankTransferConfigSnapshot cfg = configService.getBankTransferConfig();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("channel", CHANNEL_BANK_TRANSFER);
        m.put("display_name", displayName());
        m.put("sdk", "B2B Corporate Bank Transfer Rail");
        m.put("enabled", cfg.enabled());
        m.put("configured", cfg.isConfigured());
        m.put("account_name", cfg.accountName());
        m.put("bank_name", cfg.bankName());
        m.put("account_number_masked", maskAccount(cfg.accountNumber()));
        m.put("expire_hours", cfg.expireHours());
        m.put("config_source", cfg.source());
        return m;
    }

    public Map<String, Object> buildBankInstructions(String memoCode, long amountFen) {
        BankTransferConfigSnapshot cfg = configService.getBankTransferConfig();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("account_name", cfg.accountName());
        m.put("bank_name", cfg.bankName());
        m.put("account_number", cfg.accountNumber());
        if (cfg.bankBranchCode() != null && !cfg.bankBranchCode().isBlank()) {
            m.put("bank_branch_code", cfg.bankBranchCode());
        }
        m.put("amount_yuan", V21PricingCalculator.fenToYuan(amountFen));
        m.put("remittance_memo_code", memoCode);
        m.put("instruction", "请在对公汇款附言/备注中准确填写识别码 " + memoCode + "，汇款后由财务上传或登记银行电子回单号完成核销");
        return m;
    }

    @Override
    public CreatePaymentResult createPayment(CreatePaymentCmd cmd) {
        BankTransferConfigSnapshot cfg = configService.getBankTransferConfig();
        if (!cfg.enabled()) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "对公银行转账通道未启用，请在「财务与渠道 -> 收款渠道配置」中开启");
        }
        String memoCode = "YQPAY-" + cmd.outTradeNo().substring(Math.max(0, cmd.outTradeNo().length() - 8));
        Map<String, Object> instructions = buildBankInstructions(memoCode, cmd.amountFen());
        return new CreatePaymentResult(
                null, null, null, null, memoCode, instructions,
                "Corporate bank transfer initiated with memo " + memoCode
        );
    }

    @Override
    public QueryPaymentResult queryPayment(String outTradeNo, String channel) {
        return new QueryPaymentResult("PENDING", null, null, null, null, "{\"mode\":\"bank_transfer_manual_confirm\"}");
    }

    @Override
    public void closePayment(String outTradeNo, String channel) {
        // Local close only
    }

    @Override
    public RefundPaymentResult refundPayment(RefundPaymentCmd cmd, String channel) {
        String refundRef = "BANK-REFUND-" + cmd.outRefundNo();
        return new RefundPaymentResult(
                "SUCCEEDED", refundRef, Instant.now().toString(),
                "{\"channel\":\"bank_transfer\",\"refund_ref\":\"" + refundRef + "\"}"
        );
    }

    @Override
    public Optional<ChannelBillSummary> fetchDailyBill(LocalDate billDate, String channel) {
        return Optional.empty();
    }

    private static String maskAccount(String raw) {
        if (raw == null || raw.length() <= 8) return raw == null ? "" : raw;
        return raw.substring(0, 4) + " **** **** " + raw.substring(raw.length() - 4);
    }
}
