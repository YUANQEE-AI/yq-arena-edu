package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.billing.finance.service.FinanceManagementService;
import cn.yuanqee.arena.hq.billing.finance.service.FinanceManagementService.VatBreakdown;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * End-to-end integration tests for the V13 Enterprise Finance & Web Channel Configuration System:
 *  - Exact Chinese tax-inclusive VAT breakdown (net + tax == amount)
 *  - Dynamic web payment channel config (WeChat Pay V3, Alipay, Corporate Bank Transfer, Finance Policy)
 *    with AES-256-GCM DB encryption, strict secret redaction, secret preservation on partial update,
 *    live cryptographic self-test, and zero-restart hot-reload across payment adapters & billing policy
 *  - Full B2B VAT invoice lifecycle (create -> issue & auto-sync order -> red-reverse -> CSV exports)
 *  - Executive Finance Overview (cash collected by channel, 6-month trend, AR aging buckets)
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class V21FinanceSystemTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private String loginToken(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).path("token").asText();
    }

    @Test
    void vatTaxBreakdownComputesExactChineseTaxInclusiveSplit() {
        // Standard V2.1 annual fee 29,800.00 RMB at 6% VAT -> net 28,113.21 + tax 1,686.79 = 29,800.00
        VatBreakdown v6 = FinanceManagementService.calculateVat(2_980_000L, 600);
        assertThat(v6.netAmountFen()).isEqualTo(2_811_321L);
        assertThat(v6.taxAmountFen()).isEqualTo(168_679L);
        assertThat(v6.netAmountFen() + v6.taxAmountFen()).isEqualTo(2_980_000L);

        // 13% VAT on 11,920.00 RMB -> exact sum preserved
        VatBreakdown v13 = FinanceManagementService.calculateVat(1_192_000L, 1300);
        assertThat(v13.netAmountFen() + v13.taxAmountFen()).isEqualTo(1_192_000L);
        assertThat(v13.taxAmountFen()).isPositive();

        // 0% exempt invoice
        VatBreakdown v0 = FinanceManagementService.calculateVat(500_000L, 0);
        assertThat(v0.netAmountFen()).isEqualTo(500_000L);
        assertThat(v0.taxAmountFen()).isEqualTo(0L);
    }

    @Test
    void webPaymentChannelConfigEncryptsAtRestMasksSecretsHotReloadsAndPassesCryptoSelfTest() throws Exception {
        String superToken = loginToken("admin", "admin123");
        String licenseMgrToken = loginToken("hqadmin", "hqadmin123");

        // 1. RBAC: LICENSE_MANAGER cannot modify payment channel settings (SUPER_ADMIN only)
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/bank-transfer")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "enabled", true,
                                "account_name", "非法修改尝试",
                                "bank_name", "测试银行",
                                "account_number", "6222021001122334455"
                        ))))
                .andExpect(status().isForbidden());

        // Generate real RSA-2048 key pairs for WeChat V3 and Alipay cryptographic self-test
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
        kpg.initialize(2048);
        KeyPair wxMerchantKp = kpg.generateKeyPair();
        KeyPair wxPlatformKp = kpg.generateKeyPair();
        KeyPair alipayAppKp = kpg.generateKeyPair();
        KeyPair alipayPlatformKp = kpg.generateKeyPair();

        String wxPrivatePem = toPem("PRIVATE KEY", wxMerchantKp.getPrivate().getEncoded());
        String wxPublicPem = toPem("PUBLIC KEY", wxPlatformKp.getPublic().getEncoded());
        String apiV3Key = "YuanqeeArenaV21SecretApiV3Key032"; // exactly 32 bytes

        // 2. Save WeChat Pay V3 config via Web API
        Map<String, Object> wxPayload = new LinkedHashMap<>();
        wxPayload.put("enabled", true);
        wxPayload.put("mch_id", "1900889900");
        wxPayload.put("app_id", "wx9988776655443322");
        wxPayload.put("mch_serial_no", "SERIAL2026WECHAT001");
        wxPayload.put("private_key_pem", wxPrivatePem);
        wxPayload.put("api_v3_key", apiV3Key);
        wxPayload.put("auth_mode", "public_key");
        wxPayload.put("public_key_id", "PUB_KEY_ID_2026_YUANQEE");
        wxPayload.put("public_key_pem", wxPublicPem);
        wxPayload.put("notify_url", "https://edu.arena.yuanqee.cn/master/api/v1/payments/webhooks/wechat-v3");
        wxPayload.put("refund_notify_url", "https://edu.arena.yuanqee.cn/master/api/v1/payments/webhooks/wechat-v3/refund");

        MvcResult wxSaveRes = mockMvc.perform(put("/api/v1/billing/finance/channel-configs/wechat-v3")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(wxPayload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.wechat_v3.configured").value(true))
                .andExpect(jsonPath("$.wechat_v3.private_key_configured").value(true))
                .andExpect(jsonPath("$.wechat_v3.api_v3_key_configured").value(true))
                .andExpect(jsonPath("$.wechat_v3.public_key_configured").value(true))
                .andExpect(jsonPath("$.wechat_v3.source").value("database"))
                .andReturn();

        // Security check: raw private key and full APIv3 key MUST NEVER appear in GET/PUT responses
        String wxResponseBody = wxSaveRes.getResponse().getContentAsString();
        assertThat(wxResponseBody).doesNotContain(apiV3Key);
        assertThat(wxResponseBody).doesNotContain("BEGIN PRIVATE KEY");

        // Security check: raw DB column `config_json` MUST be AES-256-GCM encrypted (`ENC:v1:...`)
        String rawDbConfig = jdbcTemplate.queryForObject(
                "SELECT config_json FROM hq_payment_channel_configs WHERE channel_group = 'wechat_v3'",
                String.class
        );
        assertThat(rawDbConfig).startsWith("ENC:v1:");
        assertThat(rawDbConfig).doesNotContain(apiV3Key);
        assertThat(rawDbConfig).doesNotContain("1900889900");

        // Partial update omitting secrets MUST preserve previously stored keys
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/wechat-v3")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "enabled", true,
                                "mch_id", "1900889901"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.wechat_v3.mch_id").value("1900889901"))
                .andExpect(jsonPath("$.wechat_v3.private_key_configured").value(true))
                .andExpect(jsonPath("$.wechat_v3.api_v3_key_configured").value(true));

        // Live WeChat Pay V3 cryptographic self-test passes!
        mockMvc.perform(post("/api/v1/billing/finance/channel-configs/wechat_v3/test")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.passed").value(true));

        // 3. Save Alipay RSA2 config & pass cryptographic self-test
        String aliPrivB64 = Base64.getEncoder().encodeToString(alipayAppKp.getPrivate().getEncoded());
        String aliPubB64 = Base64.getEncoder().encodeToString(alipayPlatformKp.getPublic().getEncoded());
        Map<String, Object> aliPayload = new LinkedHashMap<>();
        aliPayload.put("enabled", true);
        aliPayload.put("app_id", "2026008899001122");
        aliPayload.put("seller_id", "2088102122529999");
        aliPayload.put("gateway_url", "https://openapi.alipay.com/gateway.do");
        aliPayload.put("private_key", aliPrivB64);
        aliPayload.put("alipay_public_key", aliPubB64);
        aliPayload.put("sign_type", "RSA2");
        aliPayload.put("notify_url", "https://edu.arena.yuanqee.cn/master/api/v1/payments/webhooks/alipay");

        MvcResult aliSaveRes = mockMvc.perform(put("/api/v1/billing/finance/channel-configs/alipay")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(aliPayload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alipay.configured").value(true))
                .andExpect(jsonPath("$.alipay.private_key_configured").value(true))
                .andExpect(jsonPath("$.alipay.alipay_public_key_configured").value(true))
                .andReturn();
        assertThat(aliSaveRes.getResponse().getContentAsString()).doesNotContain(aliPrivB64);

        mockMvc.perform(post("/api/v1/billing/finance/channel-configs/alipay/test")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.passed").value(true));

        // 4. Save Corporate Bank Transfer config -> verify ZERO-RESTART HOT-RELOAD in /payments/channels!
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/bank-transfer")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "enabled", true,
                                "account_name", "元企科技（珠海）有限公司热生效账户",
                                "bank_name", "招商银行珠海分行营业部",
                                "account_number", "756900123410888",
                                "bank_branch_code", "308585000018",
                                "expire_hours", 96
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bank_transfer.account_number").value("756900123410888"));

        mockMvc.perform(post("/api/v1/billing/finance/channel-configs/bank_transfer/test")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.passed").value(true));

        // Immediately query /api/v1/billing/payments/channels: WeChat + Alipay + Bank MUST reflect hot-reloaded config!
        mockMvc.perform(get("/api/v1/billing/payments/channels")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.channels[0].configured").value(true))
                .andExpect(jsonPath("$.channels[0].config_source").value("database"))
                .andExpect(jsonPath("$.channels[1].configured").value(true))
                .andExpect(jsonPath("$.channels[1].config_source").value("database"))
                .andExpect(jsonPath("$.channels[2].account_name").value("元企科技（珠海）有限公司热生效账户"))
                .andExpect(jsonPath("$.channels[2].account_number_masked").value("7569 **** **** 0888"))
                .andExpect(jsonPath("$.channels[2].expire_hours").value(96))
                .andExpect(jsonPath("$.channels[2].config_source").value("database"));

        // 5. Hot-reload Finance Policy (toggle v21_annual_only_new_contracts & expire minutes) -> verify live effect
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/finance-policy")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "seller_company_name", "元企科技（珠海）有限公司",
                                "seller_tax_no", "91440400MA55YQ888X",
                                "default_invoice_type", "vat_special",
                                "default_tax_rate_bps", 600,
                                "default_payment_expire_minutes", 90,
                                "v21_annual_only_new_contracts", true
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.finance_policy.v21_annual_only_new_contracts").value(true));

        mockMvc.perform(get("/api/v1/billing/policy").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pricing.v21_annual_only_new_contracts").value(true));

        mockMvc.perform(get("/api/v1/billing/payments/channels").header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.default_expire_minutes").value(90));

        // Cleanly reset test-only channel overrides so other tests see clean defaults
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/finance-policy")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "v21_annual_only_new_contracts", false,
                                "default_payment_expire_minutes", 120
                        ))))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/wechat-v3")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("enabled", false, "clear_secrets", true))))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/alipay")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("enabled", false, "clear_secrets", true))))
                .andExpect(status().isOk());
    }

    @Test
    void invoiceLifecycleOrderSyncRedReverseExportsAndFinanceOverviewWorkEndToEnd() throws Exception {
        String superToken = loginToken("admin", "admin123");
        String licenseMgrToken = loginToken("hqadmin", "hqadmin123");

        // 1. Create an unpaid direct billing order (generates an AR aging item too!)
        MvcResult orderRes = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "school_code", "ZH-FIN-ELEM-01",
                                "school_name", "珠海香洲财务测试小学",
                                "province", "广东省",
                                "city", "珠海市",
                                "district", "香洲区",
                                "deal_mode", "yuanqee_direct",
                                "business_type", "new_sign",
                                "contract_no", "HT-FIN-2026-001"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String orderId = objectMapper.readTree(orderRes.getResponse().getContentAsString())
                .path("order").path("order_id").asText();

        // 2. VAT Special invoice without buyer_tax_no MUST be rejected with 400 BAD_REQUEST
        mockMvc.perform(post("/api/v1/billing/finance/invoices")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "order_id", orderId,
                                "invoice_type", "vat_special",
                                "buyer_title", "珠海香洲财务测试小学",
                                "amount_yuan", 29800.00
                        ))))
                .andExpect(status().isBadRequest());

        // 3. Create valid VAT Special invoice linked to order -> exact 6% VAT split & DB encryption
        MvcResult createInvRes = mockMvc.perform(post("/api/v1/billing/finance/invoices")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "order_id", orderId,
                                "invoice_type", "vat_special",
                                "buyer_title", "珠海香洲财务测试小学",
                                "buyer_tax_no", "12440402455988776X",
                                "buyer_bank_info", "工商银行珠海香洲支行 2002020109000012345",
                                "buyer_email", "finance@zhfin.edu.cn",
                                "amount_yuan", 29800.00,
                                "tax_rate_bps", 600
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.invoice.status").value("requested"))
                .andExpect(jsonPath("$.invoice.net_amount_yuan").value(28113.21))
                .andExpect(jsonPath("$.invoice.tax_amount_yuan").value(1686.79))
                .andReturn();
        String invoiceId = objectMapper.readTree(createInvRes.getResponse().getContentAsString())
                .path("invoice").path("invoice_id").asText();

        // Verify sensitive invoice tax/bank fields are AES-256-GCM encrypted at rest in DB
        String rawTaxNo = jdbcTemplate.queryForObject(
                "SELECT buyer_tax_no FROM hq_finance_invoices WHERE invoice_id = ?",
                String.class, invoiceId
        );
        assertThat(rawTaxNo).startsWith("ENC:v1:");
        assertThat(rawTaxNo).doesNotContain("12440402455988776X");

        // 4. Issue invoice -> MUST sync invoice_no & invoice_title back onto linked BillingOrder!
        mockMvc.perform(post("/api/v1/billing/finance/invoices/" + invoiceId + "/issue")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "invoice_code", "044002600111",
                                "invoice_no", "2644200012345678",
                                "pdf_url", "https://edu.arena.yuanqee.cn/invoices/2644200012345678.pdf",
                                "notes", "已通过数电票平台开具"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.invoice.status").value("issued"))
                .andExpect(jsonPath("$.invoice.invoice_no").value("2644200012345678"));

        // Verify linked BillingOrder has invoice_no synced automatically
        mockMvc.perform(get("/api/v1/billing/orders").param("q", "ZH-FIN-ELEM-01")
                        .header("Authorization", "Bearer " + licenseMgrToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orders[0].invoice_no").value("2644200012345678"));

        // 5. Executive Finance Overview verifies KPIs, 6-month trend, channel breakdown & AR aging row
        MvcResult ovRes = mockMvc.perform(get("/api/v1/billing/finance/overview")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.kpis.issued_invoice_count").value(org.hamcrest.Matchers.greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.kpis.ar_unpaid_count").value(org.hamcrest.Matchers.greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.monthly_trend.length()").value(6))
                .andExpect(jsonPath("$.channel_breakdown.length()").value(org.hamcrest.Matchers.greaterThanOrEqualTo(4)))
                .andReturn();
        JsonNode ovJson = objectMapper.readTree(ovRes.getResponse().getContentAsString());
        boolean foundAr = false;
        for (JsonNode row : ovJson.path("accounts_receivable")) {
            if (orderId.equals(row.path("order_id").asText())) {
                foundAr = true;
                assertThat(row.path("aging_bucket").asText()).isEqualTo("0_7d");
                assertThat(row.path("yuanqee_settlement_yuan").asDouble()).isEqualTo(29800.0);
            }
        }
        assertThat(foundAr).isTrue();

        // 6. Export Invoices CSV & Accountant Finance Journal CSV (UTF-8 BOM + expected headers)
        MvcResult invCsvRes = mockMvc.perform(get("/api/v1/billing/finance/invoices/export")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andReturn();
        String invCsv = new String(invCsvRes.getResponse().getContentAsByteArray(), StandardCharsets.UTF_8);
        assertThat(invCsv).startsWith("\uFEFF发票单号,关联订单");
        assertThat(invCsv).contains("2644200012345678");

        MvcResult journalCsvRes = mockMvc.perform(get("/api/v1/billing/finance/journal/export")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andReturn();
        String journalCsv = new String(journalCsvRes.getResponse().getContentAsByteArray(), StandardCharsets.UTF_8);
        assertThat(journalCsv).startsWith("\uFEFF记账时间,财务类型,单据编号");
        assertThat(journalCsv).contains(invoiceId);

        // 7. Red-reverse invoice: LICENSE_MANAGER -> 403, SUPER_ADMIN -> 200 (red_reversed)
        mockMvc.perform(post("/api/v1/billing/finance/invoices/" + invoiceId + "/reverse")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"抬头变更需重开\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/finance/invoices/" + invoiceId + "/reverse")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"抬头变更需红冲重开\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.invoice.status").value("red_reversed"))
                .andExpect(jsonPath("$.invoice.red_reason").value("抬头变更需红冲重开"));
    }

    private static String toPem(String type, byte[] derBytes) {
        String b64 = Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.UTF_8)).encodeToString(derBytes);
        return "-----BEGIN " + type + "-----\n" + b64 + "\n-----END " + type + "-----";
    }
}
