package cn.yuanqee.arena.hq.billing.payment.controller;

import cn.yuanqee.arena.hq.billing.payment.service.PublicCheckoutService;
import cn.yuanqee.arena.hq.billing.payment.service.PublicCheckoutService.PublicInvoiceRequest;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * Signed public customer checkout & self-service VAT invoice endpoints (no HQ admin session required;
 * every request is strictly authenticated via HMAC-SHA256 payment token `t`).
 */
@RestController
@RequestMapping("/api/v1/public/checkout")
@Tag(name = "客户外部收银台与自助开票", description = "免登录签名短链在线收款页（微信扫码 / 支付宝跳转 / 对公转账指引）及付后自助申请增值税发票")
public class PublicCheckoutController {

    private final PublicCheckoutService checkoutService;

    public PublicCheckoutController(PublicCheckoutService checkoutService) {
        this.checkoutService = checkoutService;
    }

    @GetMapping("/{paymentId}")
    @Operation(summary = "通过签名短链加载客户收银台详情（含租户白标抬头、支付方式、对公账户与开票进度）")
    public Map<String, Object> getCheckoutDetail(
            @PathVariable String paymentId,
            @RequestParam("t") String token
    ) {
        return checkoutService.getPublicCheckoutDetail(paymentId, token);
    }

    @GetMapping("/{paymentId}/status")
    @Operation(summary = "客户收银台实时轮询支付结果（自动触发防抖网关查单补偿）")
    public Map<String, Object> pollCheckoutStatus(
            @PathVariable String paymentId,
            @RequestParam("t") String token
    ) {
        return checkoutService.pollPublicCheckoutStatus(paymentId, token);
    }

    @PostMapping("/{paymentId}/invoice-request")
    @Operation(summary = "付款完成后客户在线自助提交增值税发票抬头与税号申请（幂等防重）")
    public Map<String, Object> submitInvoiceRequest(
            @PathVariable String paymentId,
            @RequestParam("t") String token,
            @Valid @RequestBody PublicInvoiceRequest body
    ) {
        return checkoutService.submitPublicInvoiceRequest(paymentId, token, body);
    }
}
