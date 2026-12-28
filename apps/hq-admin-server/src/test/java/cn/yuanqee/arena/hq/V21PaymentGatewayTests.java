package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.billing.payment.entity.PaymentTransaction;
import cn.yuanqee.arena.hq.billing.payment.gateway.AlipayGatewayAdapter;
import cn.yuanqee.arena.hq.billing.payment.gateway.PaymentChannelGateway;
import cn.yuanqee.arena.hq.billing.payment.gateway.PaymentChannelGateway.VerifiedWebhookEvent;
import cn.yuanqee.arena.hq.billing.payment.gateway.WechatPayV3GatewayAdapter;
import cn.yuanqee.arena.hq.billing.payment.repository.PaymentTransactionRepository;
import cn.yuanqee.arena.hq.billing.payment.service.PaymentGatewayService;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import com.alipay.api.internal.util.AlipaySignature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wechat.pay.java.core.RSAPublicKeyConfig;
import com.wechat.pay.java.core.notification.NotificationParser;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.Signature;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * End-to-end cryptographic & business-closed-loop tests for the mature payment gateway layer:
 *  - Official WeChat Pay V3 SDK (wechatpay-java) RSAPublicKeyConfig + NotificationParser AES-256-GCM & RSA verification
 *  - Official Alipay SDK (alipay-sdk-java) AlipaySignature.rsaCheckV1 RSA2 verification
 *  - Corporate Bank Transfer rail (B2B electronic receipt confirmation & zero double-deduction of prepayment)
 *  - Webhook idempotency, amount-tampering block, original-route refund reversal, daily reconciliation & encryption at rest
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class V21PaymentGatewayTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private PaymentGatewayService paymentGatewayService;

    @Autowired
    private PaymentTransactionRepository paymentTxRepo;

    private String loginToken(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).path("token").asText();
    }

    @Test
    void officialWechatPayV3AndAlipaySdkCryptographicVerificationWorksAndRejectsTampering() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
        kpg.initialize(2048);
        KeyPair merchantKp = kpg.generateKeyPair();
        KeyPair wechatPlatformKp = kpg.generateKeyPair();
        KeyPair alipayPlatformKp = kpg.generateKeyPair();

        String apiV3Key = "0123456789abcdef0123456789abcdef"; // 32 bytes AES-256 key
        String pubKeyId = "PUB_KEY_ID_TEST_0001";

        // 1. Official WeChat Pay V3 RSAPublicKeyConfig + NotificationParser real AES-256-GCM + SHA256withRSA test
        RSAPublicKeyConfig wxCfg = new RSAPublicKeyConfig.Builder()
                .merchantId("1900000109")
                .merchantSerialNumber("MCH_SERIAL_TEST_01")
                .privateKey(merchantKp.getPrivate())
                .apiV3Key(apiV3Key)
                .publicKeyId(pubKeyId)
                .publicKey(wechatPlatformKp.getPublic())
                .build();
        NotificationParser parser = new NotificationParser(wxCfg);

        String plainTxJson = """
                {
                  "mchid": "1900000109",
                  "appid": "wx1234567890abcdef",
                  "out_trade_no": "YQO20261228100000TEST0001",
                  "transaction_id": "42000020261228000001",
                  "trade_type": "NATIVE",
                  "trade_state": "SUCCESS",
                  "trade_state_desc": "支付成功",
                  "success_time": "2026-12-28T10:00:05+08:00",
                  "payer": { "openid": "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o" },
                  "amount": { "total": 1192000, "payer_total": 1192000, "currency": "CNY", "payer_currency": "CNY" }
                }
                """;
        String gcmNonce = "123456789012"; // 12 bytes
        String associatedData = "transaction";
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,
                new SecretKeySpec(apiV3Key.getBytes(StandardCharsets.UTF_8), "AES"),
                new GCMParameterSpec(128, gcmNonce.getBytes(StandardCharsets.UTF_8)));
        cipher.updateAAD(associatedData.getBytes(StandardCharsets.UTF_8));
        String ciphertextB64 = Base64.getEncoder().encodeToString(
                cipher.doFinal(plainTxJson.getBytes(StandardCharsets.UTF_8))
        );

        String notifyBody = objectMapper.writeValueAsString(Map.of(
                "id", "EV-WX-TEST-001",
                "create_time", "2026-12-28T10:00:06+08:00",
                "event_type", "TRANSACTION.SUCCESS",
                "resource_type", "encrypt-resource",
                "summary", "支付成功",
                "resource", Map.of(
                        "algorithm", "AEAD_AES_256_GCM",
                        "ciphertext", ciphertextB64,
                        "associated_data", associatedData,
                        "nonce", gcmNonce,
                        "original_type", "transaction"
                )
        ));
        String ts = String.valueOf(Instant.now().getEpochSecond());
        String headerNonce = "wx-header-nonce-98765";
        String wxSig = rsaSha256Sign(wechatPlatformKp.getPrivate(), ts + "\n" + headerNonce + "\n" + notifyBody + "\n");

        VerifiedWebhookEvent wxEvent = WechatPayV3GatewayAdapter.verifyAndParsePaymentNotifyWithParser(
                parser, pubKeyId, headerNonce, ts, wxSig, "WECHATPAY2-SHA256-RSA2048", notifyBody
        );
        assertThat(wxEvent.eventType()).isEqualTo("PAYMENT");
        assertThat(wxEvent.outTradeNo()).isEqualTo("YQO20261228100000TEST0001");
        assertThat(wxEvent.providerTradeNo()).isEqualTo("42000020261228000001");
        assertThat(wxEvent.amountFen()).isEqualTo(1_192_000L);
        assertThat(wxEvent.status()).isEqualTo("SUCCEEDED");
        assertThat(wxEvent.payerAccount()).isEqualTo("oUpF8uMuAJO_M2pxb1Q9zNjWeS6o");

        // Tampered signature MUST be rejected with 401 UNAUTHORIZED
        assertThatThrownBy(() -> WechatPayV3GatewayAdapter.verifyAndParsePaymentNotifyWithParser(
                parser, pubKeyId, headerNonce, ts, "Zm9yZ2VkLXNpZw==", "WECHATPAY2-SHA256-RSA2048", notifyBody
        ))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.UNAUTHORIZED);

        // 2. Official Alipay AlipaySignature.rsaCheckV1 real RSA2 test
        String alipayPrivB64 = Base64.getEncoder().encodeToString(alipayPlatformKp.getPrivate().getEncoded());
        String alipayPubB64 = Base64.getEncoder().encodeToString(alipayPlatformKp.getPublic().getEncoded());

        Map<String, String> aliParams = new LinkedHashMap<>();
        aliParams.put("app_id", "2026001234567890");
        aliParams.put("seller_id", "2088102122524333");
        aliParams.put("out_trade_no", "YQP20261228100500TEST0002");
        aliParams.put("trade_no", "2026122822001455660001");
        aliParams.put("trade_status", "TRADE_SUCCESS");
        aliParams.put("total_amount", "35760.00");
        aliParams.put("buyer_logon_id", "agent***@yuanqee.cn");
        aliParams.put("gmt_payment", "2026-12-28 10:05:10");
        aliParams.put("charset", "UTF-8");
        aliParams.put("sign_type", "RSA2");

        String signContent = AlipaySignature.getSignCheckContentV1(aliParams);
        String aliSig = AlipaySignature.rsa256Sign(signContent, alipayPrivB64, "UTF-8");
        aliParams.put("sign", aliSig);

        VerifiedWebhookEvent aliEvent = AlipayGatewayAdapter.verifyAndParseNotifyWithKey(
                aliParams, alipayPubB64, "RSA2", "2026001234567890", "2088102122524333"
        );
        assertThat(aliEvent.outTradeNo()).isEqualTo("YQP20261228100500TEST0002");
        assertThat(aliEvent.providerTradeNo()).isEqualTo("2026122822001455660001");
        assertThat(aliEvent.amountFen()).isEqualTo(3_576_000L);
        assertThat(aliEvent.status()).isEqualTo("SUCCEEDED");

        // Tampered amount fails RSA2 verification with 401 UNAUTHORIZED
        Map<String, String> tamperedAli = new LinkedHashMap<>(aliParams);
        tamperedAli.put("total_amount", "0.01");
        assertThatThrownBy(() -> AlipayGatewayAdapter.verifyAndParseNotifyWithKey(
                tamperedAli, alipayPubB64, "RSA2", "2026001234567890", "2088102122524333"
        ))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.UNAUTHORIZED);
    }

    @Test
    void fullPaymentGatewayClosedLoopBankTransferWebhookRefundAndReconciliationWorks() throws Exception {
        String superToken = loginToken("admin", "admin123");
        String licenseMgrToken = loginToken("hqadmin", "hqadmin123");
        String auditorToken = loginToken("auditor", "auditor123");

        // 1. Query official payment channels status
        mockMvc.perform(get("/api/v1/billing/payments/channels").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.architecture").value("official_direct_sdk_no_sub_clearing"))
                .andExpect(jsonPath("$.channels.length()").value(3));

        // Public webhook endpoints are accessible without Bearer token, and strictly reject unverified payloads
        mockMvc.perform(post("/api/v1/payments/webhooks/wechat-v3")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"forged\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("FAIL"));

        mockMvc.perform(post("/api/v1/payments/webhooks/alipay")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("out_trade_no", "FORGED")
                        .param("sign", "invalid"))
                .andExpect(status().isBadRequest())
                .andExpect(content().string("failure"));

        // 2. Create a Dongguan city exclusive agent (35,760 prepayment) and an order
        MvcResult agentRes = mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "东莞智启教育（东莞独家代理）",
                                  "partner_type": "city_exclusive_agent",
                                  "province": "广东省",
                                  "city": "东莞市"
                                }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        String dgAgentId = objectMapper.readTree(agentRes.getResponse().getContentAsString())
                .path("partner").path("partner_id").asText();

        MvcResult ordRes = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "contract_no": "HT-DG-PAY-001",
                                  "school_name": "东莞市松山湖实验小学",
                                  "city": "东莞市",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 29800.00
                                }
                                """.formatted(dgAgentId)))
                .andExpect(status().isOk())
                .andReturn();
        String dgOrderId = objectMapper.readTree(ordRes.getResponse().getContentAsString())
                .path("order").path("order_id").asText();

        // When use_prepayment=true and agent has 35,760 >= 11,920, returns zero_cash_required=true!
        mockMvc.perform(post("/api/v1/billing/payments/orders/" + dgOrderId)
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"bank_transfer\",\"use_prepayment\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.zero_cash_required").value(true))
                .andExpect(jsonPath("$.cash_payable_yuan").value(0.00));

        // When use_prepayment=false, creates a corporate bank transfer payment for full 11,920.00 RMB cash
        MvcResult bankPayRes = mockMvc.perform(post("/api/v1/billing/payments/orders/" + dgOrderId)
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .header("Idempotency-Key", "pay-dg-bank-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"bank_transfer\",\"use_prepayment\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reused").value(false))
                .andExpect(jsonPath("$.transaction.amount_yuan").value(11920.00))
                .andExpect(jsonPath("$.transaction.bank_memo_code").isNotEmpty())
                .andExpect(jsonPath("$.bank_instructions.remittance_memo_code").isNotEmpty())
                .andReturn();
        String bankPayId = objectMapper.readTree(bankPayRes.getResponse().getContentAsString())
                .path("transaction").path("payment_id").asText();

        // Calling again for same order + channel reuses the live pending payment transaction
        mockMvc.perform(post("/api/v1/billing/payments/orders/" + dgOrderId)
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .header("Idempotency-Key", "pay-dg-bank-2")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"bank_transfer\",\"use_prepayment\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reused").value(true))
                .andExpect(jsonPath("$.transaction.payment_id").value(bankPayId));

        // Finance confirms bank electronic receipt -> settles order WITHOUT double-deducting prepayment (stays 35,760.00!)
        mockMvc.perform(post("/api/v1/billing/payments/" + bankPayId + "/confirm-bank-transfer")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "bank_voucher_ref": "CCB-E-RECEIPT-20261228-01",
                                  "payer_account": "东莞智启教育科技有限公司",
                                  "invoice_title": "东莞市松山湖实验小学"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transaction.status").value("succeeded"))
                .andExpect(jsonPath("$.settlement_result.order.payment_status").value("paid"))
                .andExpect(jsonPath("$.settlement_result.order.prepayment_deducted_yuan").value(0.00))
                .andExpect(jsonPath("$.settlement_result.order.prepayment_balance_after_yuan").value(35760.00));

        // 3. Partner prepayment top-up via bank transfer (+35,760.00 -> 71,520.00 total!)
        MvcResult prepayTopupRes = mockMvc.perform(post("/api/v1/billing/payments/partners/" + dgAgentId + "/prepayment")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"amount_yuan\":35760.00,\"channel\":\"bank_transfer\",\"detail\":\"二期追加3校预付款\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transaction.business_purpose").value("partner_prepayment_topup"))
                .andReturn();
        String prepayPayId = objectMapper.readTree(prepayTopupRes.getResponse().getContentAsString())
                .path("transaction").path("payment_id").asText();

        mockMvc.perform(post("/api/v1/billing/payments/" + prepayPayId + "/confirm-bank-transfer")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"bank_voucher_ref\":\"CCB-PREPAY-TOPUP-02\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settlement_result.partner.prepayment_balance_yuan").value(71520.00));

        // 4. Online WeChat Pay V3 webhook state machine: amount-tampering block + verified settlement + idempotent replay
        MvcResult ordPartnerRes = mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"partner_name\":\"惠州在线测试伙伴\",\"partner_type\":\"ordinary_partner\",\"city\":\"惠州市\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String hzPartnerId = objectMapper.readTree(ordPartnerRes.getResponse().getContentAsString())
                .path("partner").path("partner_id").asText();

        MvcResult hzOrdRes = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "contract_no": "HT-HZ-WX-001",
                                  "school_name": "惠州市惠城区第一小学",
                                  "city": "惠州市",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 29800.00
                                }
                                """.formatted(hzPartnerId)))
                .andExpect(status().isOk())
                .andReturn();
        String hzOrderId = objectMapper.readTree(hzOrdRes.getResponse().getContentAsString())
                .path("order").path("order_id").asText();

        // Persist a pending wechat_native transaction (as produced by NativePayService.prepay)
        PaymentTransaction wxTx = new PaymentTransaction();
        wxTx.setPaymentId("PAY-2026-WXTEST01");
        wxTx.setOutTradeNo("YQO20261228101010WXTEST01");
        wxTx.setBusinessPurpose(PaymentGatewayService.PURPOSE_ORDER_SETTLEMENT);
        wxTx.setOrderId(hzOrderId);
        wxTx.setPartnerId(hzPartnerId);
        wxTx.setChannel(PaymentChannelGateway.CHANNEL_WECHAT_NATIVE);
        wxTx.setAmountFen(2_235_000L);
        wxTx.setSubject("惠州市惠城区第一小学年度服务结算");
        wxTx.setCodeUrl("weixin://wxpay/bizpayurl?pr=mocktest");
        wxTx.setStatus("pending");
        wxTx.setCreatedBy("hqadmin");
        wxTx.setCreatedAt(Instant.now().toString());
        wxTx.setUpdatedAt(Instant.now().toString());
        paymentTxRepo.saveAndFlush(wxTx);

        // Tampered amount (100 fen vs 2,235,000 fen) MUST be rejected!
        assertThatThrownBy(() -> paymentGatewayService.processVerifiedWebhookEvent(
                PaymentChannelGateway.CHANNEL_WECHAT_NATIVE,
                new VerifiedWebhookEvent("PAYMENT", wxTx.getOutTradeNo(), null, "420000999", null,
                        100L, "SUCCEEDED", "openid_bad", Instant.now().toString(), "{}")
        ))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.BAD_REQUEST);

        // Exact verified amount succeeds and automatically marks hzOrderId as paid!
        Map<String, Object> settleRes = paymentGatewayService.processVerifiedWebhookEvent(
                PaymentChannelGateway.CHANNEL_WECHAT_NATIVE,
                new VerifiedWebhookEvent("PAYMENT", wxTx.getOutTradeNo(), null, "420000202612289999", null,
                        2_235_000L, "SUCCEEDED", "openid_valid_001", Instant.now().toString(), "{\"verified\":true}")
        );
        assertThat(settleRes.get("idempotent_replay")).isEqualTo(false);
        assertThat(settleRes.get("status")).isEqualTo("succeeded");

        // Duplicate webhook retry returns idempotent_replay=true with zero side effects
        Map<String, Object> replayRes = paymentGatewayService.processVerifiedWebhookEvent(
                PaymentChannelGateway.CHANNEL_WECHAT_NATIVE,
                new VerifiedWebhookEvent("PAYMENT", wxTx.getOutTradeNo(), null, "420000202612289999", null,
                        2_235_000L, "SUCCEEDED", "openid_valid_001", Instant.now().toString(), "{\"verified\":true}")
        );
        assertThat(replayRes.get("idempotent_replay")).isEqualTo(true);

        // 5. Original-route refund (RBAC: LICENSE_MANAGER -> 403, SUPER_ADMIN -> 200 + reverses order!)
        mockMvc.perform(post("/api/v1/billing/payments/" + bankPayId + "/refund")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"无权退款测试\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/payments/" + bankPayId + "/refund")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"客户取消合同原路退回对公账户\",\"provider_refund_no\":\"CCB-REFUND-001\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transaction.status").value("refunded"))
                .andExpect(jsonPath("$.refund.status").value("succeeded"))
                .andExpect(jsonPath("$.refund.amount_yuan").value(11920.00))
                .andExpect(jsonPath("$.order_reversal.order.status").value("refunded"));

        // 6. Daily Reconciliation & CSV Export
        String today = LocalDate.now().toString();
        mockMvc.perform(post("/api/v1/billing/payments/reconciliations/run")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"bill_date\":\"" + today + "\",\"channel\":\"all\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bill_date").value(today))
                .andExpect(jsonPath("$.reconciliations.length()").value(4));

        MvcResult recCsvRes = mockMvc.perform(get("/api/v1/billing/payments/reconciliations/export")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("X-Real-IP", "10.88.2.2"))
                .andExpect(status().isOk())
                .andReturn();
        String recCsv = recCsvRes.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(recCsv).startsWith("\uFEFF对账编号,账单日期,支付通道,").contains(today).contains("bank_transfer");

        // 7. Verify ALL 3 new payment tables encrypt sensitive columns at rest (ZERO plaintext!)
        String rawSubject = jdbcTemplate.queryForObject(
                "SELECT subject FROM hq_payment_transactions WHERE payment_id = ?", String.class, bankPayId);
        String rawRefundReason = jdbcTemplate.queryForObject(
                "SELECT reason FROM hq_payment_refunds WHERE payment_id = ?", String.class, bankPayId);
        String rawReconcileActor = jdbcTemplate.queryForObject(
                "SELECT generated_by FROM hq_payment_reconciliations LIMIT 1", String.class);
        assertThat(rawSubject).startsWith("ENC:v1:").doesNotContain("东莞");
        assertThat(rawRefundReason).startsWith("ENC:v1:").doesNotContain("退回");
        assertThat(rawReconcileActor).startsWith("ENC:v1:").doesNotContain("admin");
    }

    private static String rsaSha256Sign(PrivateKey privateKey, String message) throws Exception {
        Signature sig = Signature.getInstance("SHA256withRSA");
        sig.initSign(privateKey);
        sig.update(message.getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(sig.sign());
    }
}
