package cn.yuanqee.arena.hq.billing.payment.gateway;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

/**
 * Official B2B Corporate Bank Transfer rail for Chinese primary schools and channel partners
 * (ideal for 29,800 RMB annual school settlements and 35,760 RMB city exclusive agent prepayments).
 */
@Component
public class BankTransferGatewayAdapter implements PaymentChannelGateway {

    private final boolean enabled;
    private final String accountName;
    private final String bankName;
    private final String accountNumber;
    private final String bankBranchCode;
    private final int expireHours;

    public BankTransferGatewayAdapter(
            @Value("${yq.hq.payment.bank-transfer.enabled:true}") boolean enabled,
            @Value("${yq.hq.payment.bank-transfer.account-name:元企科技（珠海）有限公司}") String accountName,
            @Value("${yq.hq.payment.bank-transfer.bank-name:中国建设银行珠海分行营业部}") String bankName,
            @Value("${yq.hq.payment.bank-transfer.account-number:请在生产环境配置对公收款账号}") String accountNumber,
            @Value("${yq.hq.payment.bank-transfer.bank-branch-code:}") String bankBranchCode,
            @Value("${yq.hq.payment.bank-transfer.expire-hours:168}") int expireHours
    ) {
        this.enabled = enabled;
        this.accountName = accountName;
        this.bankName = bankName;
        this.accountNumber = accountNumber;
        this.bankBranchCode = bankBranchCode;
        this.expireHours = Math.max(24, expireHours);
    }

    public int getExpireHours() {
        return expireHours;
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
        return enabled;
    }

    @Override
    public boolean isConfigured() {
        return enabled && accountName != null && !accountName.isBlank()
                && bankName != null && !bankName.isBlank()
                && accountNumber != null && !accountNumber.isBlank();
    }

    @Override
    public Map<String, Object> describeStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("channel", CHANNEL_BANK_TRANSFER);
        m.put("display_name", displayName());
        m.put("sdk", "B2B Corporate Bank Transfer Rail");
        m.put("enabled", enabled);
        m.put("configured", isConfigured());
        m.put("account_name", accountName);
        m.put("bank_name", bankName);
        m.put("account_number_masked", maskAccount(accountNumber));
        m.put("expire_hours", expireHours);
        return m;
    }

    public Map<String, Object> buildBankInstructions(String memoCode, long amountFen) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("account_name", accountName);
        m.put("bank_name", bankName);
        m.put("account_number", accountNumber);
        if (bankBranchCode != null && !bankBranchCode.isBlank()) {
            m.put("bank_branch_code", bankBranchCode);
        }
        m.put("amount_yuan", V21PricingCalculator.fenToYuan(amountFen));
        m.put("remittance_memo_code", memoCode);
        m.put("instruction", "请在对公汇款附言/备注中准确填写识别码 " + memoCode + "，汇款后由财务上传或登记银行电子回单号完成核销");
        return m;
    }

    @Override
    public CreatePaymentResult createPayment(CreatePaymentCmd cmd) {
        if (!enabled) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, "对公银行转账通道未启用");
        }
        String memoCode = "YQPAY-" + cmd.outTradeNo().substring(Math.max(0, cmd.outTradeNo().length() - 8));
        Map<String, Object> instructions = buildBankInstructions(memoCode, cmd.amountFen());
        return new CreatePaymentResult(
                null,
                null,
                null,
                null,
                memoCode,
                instructions,
                "Corporate bank transfer initiated with memo " + memoCode
        );
    }

    @Override
    public QueryPaymentResult queryPayment(String outTradeNo, String channel) {
        // Bank transfer settlement is confirmed via finance voucher verification (no pull API)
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
                "SUCCEEDED",
                refundRef,
                Instant.now().toString(),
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
