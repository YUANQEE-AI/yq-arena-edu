package cn.yuanqee.arena.hq.billing.payment.controller;

import cn.yuanqee.arena.hq.billing.payment.service.PaymentGatewayService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Public cryptographically verified webhook endpoints for official WeChat Pay V3 and Alipay callbacks.
 * Every request is verified with the official SDK signature + AEAD decryption before any DB mutation.
 */
@RestController
@RequestMapping("/api/v1/payments/webhooks")
@Tag(name = "官方支付通道异步回调", description = "供微信支付 V3 与支付宝开放平台服务器异步推送（强制官方数字签名校验与金额防篡改比对）")
public class PaymentWebhookController {

    private static final Logger log = LoggerFactory.getLogger(PaymentWebhookController.class);

    private final PaymentGatewayService paymentService;

    public PaymentWebhookController(PaymentGatewayService paymentService) {
        this.paymentService = paymentService;
    }

    @PostMapping(value = "/wechat-v3", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(summary = "微信支付 V3 支付成功异步回调（官方 NotificationParser 验签 + AES-256-GCM 解密）")
    public ResponseEntity<Map<String, String>> wechatV3PaymentCallback(
            @RequestHeader(value = "Wechatpay-Serial", required = false) String serialNumber,
            @RequestHeader(value = "Wechatpay-Nonce", required = false) String nonce,
            @RequestHeader(value = "Wechatpay-Timestamp", required = false) String timestamp,
            @RequestHeader(value = "Wechatpay-Signature", required = false) String signature,
            @RequestHeader(value = "Wechatpay-Signature-Type", required = false) String signType,
            @RequestBody String rawBody
    ) {
        try {
            paymentService.handleWechatPaymentWebhook(serialNumber, nonce, timestamp, signature, signType, rawBody);
            return ResponseEntity.ok(Map.of("code", "SUCCESS", "message", "成功"));
        } catch (Exception e) {
            log.warn("WeChat Pay V3 payment webhook rejected: {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("code", "FAIL", "message", "验签或处理失败"));
        }
    }

    @PostMapping(value = "/wechat-v3/refund", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(summary = "微信支付 V3 退款结果异步回调（官方 NotificationParser 验签 + AES-256-GCM 解密）")
    public ResponseEntity<Map<String, String>> wechatV3RefundCallback(
            @RequestHeader(value = "Wechatpay-Serial", required = false) String serialNumber,
            @RequestHeader(value = "Wechatpay-Nonce", required = false) String nonce,
            @RequestHeader(value = "Wechatpay-Timestamp", required = false) String timestamp,
            @RequestHeader(value = "Wechatpay-Signature", required = false) String signature,
            @RequestHeader(value = "Wechatpay-Signature-Type", required = false) String signType,
            @RequestBody String rawBody
    ) {
        try {
            paymentService.handleWechatRefundWebhook(serialNumber, nonce, timestamp, signature, signType, rawBody);
            return ResponseEntity.ok(Map.of("code", "SUCCESS", "message", "成功"));
        } catch (Exception e) {
            log.warn("WeChat Pay V3 refund webhook rejected: {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("code", "FAIL", "message", "验签或处理失败"));
        }
    }

    @PostMapping(value = "/alipay", produces = MediaType.TEXT_PLAIN_VALUE)
    @Operation(summary = "支付宝开放平台异步通知回调（官方 AlipaySignature.rsaCheckV1 RSA2 验签）")
    public ResponseEntity<String> alipayCallback(HttpServletRequest request) {
        Map<String, String> params = new LinkedHashMap<>();
        request.getParameterMap().forEach((k, values) -> {
            if (values != null && values.length > 0) {
                params.put(k, String.join(",", values));
            }
        });
        try {
            paymentService.handleAlipayWebhook(params);
            return ResponseEntity.ok("success");
        } catch (Exception e) {
            log.warn("Alipay webhook rejected: {}", e.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body("failure");
        }
    }
}
