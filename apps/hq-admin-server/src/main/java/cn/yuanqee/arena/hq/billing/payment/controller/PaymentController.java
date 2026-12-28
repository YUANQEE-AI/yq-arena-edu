package cn.yuanqee.arena.hq.billing.payment.controller;

import cn.yuanqee.arena.hq.aop.AuditAction;
import cn.yuanqee.arena.hq.aop.Idempotent;
import cn.yuanqee.arena.hq.billing.payment.dto.PaymentDtos.*;
import cn.yuanqee.arena.hq.billing.payment.service.PaymentGatewayService;
import cn.yuanqee.arena.hq.billing.payment.service.PublicCheckoutService;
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
@RequestMapping("/api/v1/billing/payments")
@Tag(name = "官方支付通道与对账中台", description = "微信支付 V3 官方直连、支付宝官方直连（PC/扫码）与对公银行转账支付单、主动查单补偿、原路退款及日结对账单")
public class PaymentController {

    private final PaymentGatewayService paymentService;
    private final PublicCheckoutService publicCheckoutService;

    public PaymentController(
            PaymentGatewayService paymentService,
            PublicCheckoutService publicCheckoutService
    ) {
        this.paymentService = paymentService;
        this.publicCheckoutService = publicCheckoutService;
    }

    @GetMapping("/channels")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询各官方支付通道（微信支付 V3 / 支付宝 / 对公转账）接入状态与配置就绪情况")
    public Map<String, Object> getChannels() {
        return paymentService.getChannelStatuses();
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询支付交易单流水列表")
    public Map<String, Object> listTransactions(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String channel,
            @RequestParam(required = false) String orderId,
            @RequestParam(required = false) String partnerId
    ) {
        return paymentService.listTransactions(status, channel, orderId, partnerId);
    }

    @GetMapping("/{paymentId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询单笔支付交易单及原路退款记录详情")
    public Map<String, Object> getTransactionDetail(@PathVariable String paymentId) {
        return paymentService.getTransactionDetail(paymentId);
    }

    @PostMapping("/{paymentId}/checkout-link")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "为指定支付单生成可转发给学校/渠道商的免登录外部收银台与自助开票签名链接")
    public Map<String, Object> generateCheckoutLink(@PathVariable String paymentId) {
        return publicCheckoutService.generateCheckoutLink(paymentId);
    }

    @PostMapping("/orders/{orderId}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "pay_create_order", ttlSeconds = 8, message = "订单支付单创建请求已提交，请勿重复下单")
    @AuditAction(action = "create_order_payment")
    @Operation(summary = "为 V2.1 单校订单发起官方支付单（自动扣除可用预付款，若余款为 0 则提示直接零现金核销）")
    public Map<String, Object> createOrderPayment(
            HttpServletRequest req,
            @PathVariable String orderId,
            @Valid @RequestBody CreateOrderPaymentRequest body
    ) {
        return paymentService.createOrderPayment(orderId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/partners/{partnerId}/prepayment")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "pay_create_prepay", ttlSeconds = 8, message = "预付款充值支付单已提交，请勿重复下单")
    @AuditAction(action = "create_prepayment_payment")
    @Operation(summary = "为渠道伙伴（如城市独家代理 35,760 元首批预付款）发起官方在线支付或对公汇款单")
    public Map<String, Object> createPrepaymentTopUpPayment(
            HttpServletRequest req,
            @PathVariable String partnerId,
            @Valid @RequestBody CreatePrepaymentTopUpPaymentRequest body
    ) {
        return paymentService.createPrepaymentTopUpPayment(partnerId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/{paymentId}/confirm-bank-transfer")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Idempotent(prefix = "pay_confirm_bank", ttlSeconds = 10, message = "银行回单核销已提交，请勿重复入账")
    @AuditAction(action = "confirm_bank_transfer")
    @Operation(summary = "财务登记对公银行转账电子回单并自动触发订单结算或预付款入账")
    public Map<String, Object> confirmBankTransfer(
            HttpServletRequest req,
            @PathVariable String paymentId,
            @Valid @RequestBody ConfirmBankTransferRequest body
    ) {
        return paymentService.confirmBankTransfer(paymentId, body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/{paymentId}/sync")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @AuditAction(action = "sync_payment_status")
    @Operation(summary = "主动向微信支付 V3 / 支付宝官方查单补偿（防止异步回调丢失或超期自动关单）")
    public Map<String, Object> syncPaymentStatus(
            HttpServletRequest req,
            @PathVariable String paymentId
    ) {
        return paymentService.syncPaymentStatus(paymentId, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/{paymentId}/refund")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Idempotent(prefix = "pay_refund", ttlSeconds = 10, message = "原路退款请求已提交，请勿重复发起")
    @AuditAction(action = "refund_payment")
    @Operation(summary = "发起官方通道原路退款并自动联动作废订单、回冲预付款与吊销授权")
    public Map<String, Object> refundPayment(
            HttpServletRequest req,
            @PathVariable String paymentId,
            @Valid @RequestBody RefundPaymentRequest body
    ) {
        return paymentService.refundPayment(paymentId, body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/reconciliations")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询每日支付通道对账单列表")
    public Map<String, Object> listReconciliations() {
        return paymentService.listReconciliations();
    }

    @PostMapping("/reconciliations/run")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @AuditAction(action = "run_payment_reconciliation")
    @Operation(summary = "按日生成/重算各支付通道财务对账单")
    public Map<String, Object> runDailyReconciliation(
            HttpServletRequest req,
            @Valid @RequestBody(required = false) RunReconciliationRequest body
    ) {
        return paymentService.runDailyReconciliation(body, AuthRequestContext.currentClaims(req));
    }

    @GetMapping("/reconciliations/export")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "导出每日支付通道对账单 CSV（UTF-8 BOM + 公式注入中和）")
    public ResponseEntity<byte[]> exportReconciliationsCsv() {
        byte[] csv = paymentService.exportReconciliationsCsv();
        String filename = "yq-arena-payment-reconciliations-" + LocalDate.now() + ".csv";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, StringSupport.attachmentDisposition(filename))
                .contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
                .body(csv);
    }
}
