package cn.yuanqee.arena.hq.billing.finance.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.billing.finance.dto.FinanceDtos.*;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceChannelConfigService;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceManagementService;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.util.StringSupport;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/billing/finance")
@Tag(name = "财务总览、发票与收款渠道配置", description = "网页端动态配置微信支付 V3 / 支付宝 / 对公收款账户并热生效（零重启、全密文存储）、财务总览与应收账龄、B2B 增值税发票管理与总账导出")
public class FinanceController {

    private final FinanceChannelConfigService channelConfigService;
    private final FinanceManagementService financeService;

    public FinanceController(
            FinanceChannelConfigService channelConfigService,
            FinanceManagementService financeService
    ) {
        this.channelConfigService = channelConfigService;
        this.financeService = financeService;
    }

    // ===== Executive Finance Dashboard & Journal Export =====

    @GetMapping("/overview")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询财务总览、按通道实收占比、近 6 月收支开票趋势及应收账款账龄表")
    public Map<String, Object> getOverview() {
        return financeService.getFinanceOverview();
    }

    @GetMapping("/journal/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "导出企业财务收支与开票总账流水 CSV（UTF-8 BOM + 公式注入中和）")
    public ResponseEntity<byte[]> exportFinanceJournalCsv() {
        byte[] csv = financeService.exportFinanceJournalCsv();
        String filename = "yq-arena-finance-journal-" + LocalDate.now() + ".csv";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename))
                .contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
                .body(csv);
    }

    // ===== Dynamic Web Payment Channel & Finance Policy Configuration =====

    @GetMapping("/channel-configs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询各收款渠道与财务策略配置（私钥与 APIv3 密钥严格脱敏不回传明文）")
    public Map<String, Object> getChannelConfigs() {
        return channelConfigService.getAllMaskedConfigs();
    }

    @PutMapping("/channel-configs/wechat-v3")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "fin_cfg_wechat", ttlSeconds = 5)
    @AuditAction(action = "update_wechat_v3_config")
    @Operation(summary = "保存并热生效微信支付 V3 官方直连商户参数与密钥（AES-256-GCM 密文落库）")
    public Map<String, Object> saveWechatConfig(
            HttpServletRequest req,
            @Valid @RequestBody SaveWechatConfigRequest body
    ) {
        return channelConfigService.saveWechatConfig(body, AuthRequestContext.currentClaims(req));
    }

    @PutMapping("/channel-configs/alipay")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "fin_cfg_alipay", ttlSeconds = 5)
    @AuditAction(action = "update_alipay_config")
    @Operation(summary = "保存并热生效支付宝官方直连应用参数与 RSA2 密钥（AES-256-GCM 密文落库）")
    public Map<String, Object> saveAlipayConfig(
            HttpServletRequest req,
            @Valid @RequestBody SaveAlipayConfigRequest body
    ) {
        return channelConfigService.saveAlipayConfig(body, AuthRequestContext.currentClaims(req));
    }

    @PutMapping("/channel-configs/bank-transfer")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "fin_cfg_bank", ttlSeconds = 5)
    @AuditAction(action = "update_bank_transfer_config")
    @Operation(summary = "保存并热生效企业对公银行转账收款账户信息")
    public Map<String, Object> saveBankTransferConfig(
            HttpServletRequest req,
            @Valid @RequestBody SaveBankTransferConfigRequest body
    ) {
        return channelConfigService.saveBankTransferConfig(body, AuthRequestContext.currentClaims(req));
    }

    @PutMapping("/channel-configs/finance-policy")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "fin_cfg_policy", ttlSeconds = 5)
    @AuditAction(action = "update_finance_policy")
    @Operation(summary = "保存销方开票信息、默认税率及 V2.1 严格年度服务策略开关")
    public Map<String, Object> saveFinancePolicy(
            HttpServletRequest req,
            @Valid @RequestBody SaveFinancePolicyRequest body
    ) {
        return channelConfigService.saveFinancePolicy(body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/channel-configs/{group}/test")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','OPS_OPERATOR')")
    @Operation(summary = "执行指定收款通道的私钥/公钥/APIv3 密钥密码学自检（不产生实际扣款）")
    public Map<String, Object> testChannelConfig(@PathVariable String group) {
        return channelConfigService.testChannelConfig(group);
    }

    // ===== B2B VAT Invoice Management =====

    @GetMapping("/invoices")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询 B2B 增值税发票申请与开票台账")
    public Map<String, Object> listInvoices(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String orderId,
            @RequestParam(required = false) String q
    ) {
        return financeService.listInvoices(status, orderId, q);
    }

    @PostMapping("/invoices")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "fin_create_invoice", ttlSeconds = 8, message = "开票申请已提交，请勿重复提交")
    @AuditAction(action = "create_finance_invoice")
    @Operation(summary = "提交增值税普通/专用发票申请（自动精确拆分不含税收入与销项税额）")
    public Map<String, Object> createInvoice(
            HttpServletRequest req,
            @Valid @RequestBody CreateInvoiceRequest body
    ) {
        return financeService.createInvoice(body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/invoices/{invoiceId}/issue")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "fin_issue_invoice", ttlSeconds = 8)
    @AuditAction(action = "issue_finance_invoice")
    @Operation(summary = "登记发票号码/代码并自动回写关联结算订单")
    public Map<String, Object> issueInvoice(
            HttpServletRequest req,
            @PathVariable String invoiceId,
            @Valid @RequestBody IssueInvoiceRequest body
    ) {
        return financeService.issueInvoice(invoiceId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/invoices/{invoiceId}/reverse")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "fin_reverse_invoice", ttlSeconds = 8)
    @AuditAction(action = "reverse_finance_invoice")
    @Operation(summary = "红冲已开发票或驳回待开票申请")
    public Map<String, Object> reverseInvoice(
            HttpServletRequest req,
            @PathVariable String invoiceId,
            @Valid @RequestBody RedReverseInvoiceRequest body
    ) {
        return financeService.redReverseOrRejectInvoice(invoiceId, body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/invoices/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "导出 B2B 发票与销项税额台账 CSV（UTF-8 BOM）")
    public ResponseEntity<byte[]> exportInvoicesCsv() {
        byte[] csv = financeService.exportInvoicesCsv();
        String filename = "yq-arena-vat-invoices-" + LocalDate.now() + ".csv";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename))
                .contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
                .body(csv);
    }
}
