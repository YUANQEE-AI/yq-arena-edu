package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.billing.V21PricingCalculator;
import cn.yuanqee.arena.hq.billing.V21PricingCalculator.SettlementBreakdown;
import cn.yuanqee.arena.hq.dto.HqDtos;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.exception.BusinessException;
import cn.yuanqee.arena.hq.exception.ErrorCode;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.service.*;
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

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Comprehensive unit & Spring Boot integration tests for YQ Arena Primary Edition V2.1
 * Annual Service Pricing, Channel Partners, Deal Registration Protection (30d/90d),
 * Prepayment Ledger, Dual-Review Settlement, Quota Deduplication, and Downgrade Governance.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class V21ChannelBillingTests {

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
    void v21PricingCalculatorAndPage4WorkedExampleExactMatch() {
        // 1. Mode A: non_exclusive_ordinary at 29,800 and custom 28,000
        SettlementBreakdown modeAList = V21PricingCalculator.calculateSettlement(
                V21PricingCalculator.DEAL_MODE_NON_EXCLUSIVE_ORDINARY,
                2_980_000L, 2_980_000L, 2_235_000L, 1_192_000L, 0L
        );
        assertThat(modeAList.partnerPurchasePriceFen()).isEqualTo(2_235_000L);
        assertThat(modeAList.yuanqeeSettlementFen()).isEqualTo(2_235_000L);
        assertThat(modeAList.partnerMarginFen()).isEqualTo(745_000L);
        assertThat(modeAList.cityAgentMarginFen()).isZero();

        SettlementBreakdown modeADiscount = V21PricingCalculator.calculateSettlement(
                V21PricingCalculator.DEAL_MODE_NON_EXCLUSIVE_ORDINARY,
                2_800_000L, 2_980_000L, 2_235_000L, 1_192_000L, 0L
        );
        assertThat(modeADiscount.yuanqeeSettlementFen()).isEqualTo(2_235_000L);
        assertThat(modeADiscount.partnerMarginFen()).isEqualTo(565_000L);

        // 2. Mode B & C: Exact V2.1 Page 4 Worked Example (5 direct + 15 ordinary partner = 20 schools, 35,760 prepayment)
        long availablePrepay = V21PricingCalculator.CITY_AGENT_INITIAL_PREPAYMENT_FEN; // 35,760.00
        long totalSchoolPaid = 0L;
        long totalYuanqeeSettlement = 0L;
        long totalPrepayDeducted = 0L;
        long totalAdditionalPayable = 0L;
        long totalCityAgentMargin = 0L;
        long totalPartnerMargin = 0L;

        // 5 direct schools by city agent
        for (int i = 0; i < 5; i++) {
            SettlementBreakdown s = V21PricingCalculator.calculateSettlement(
                    V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DIRECT,
                    2_980_000L, 2_980_000L, 2_235_000L, 1_192_000L, availablePrepay
            );
            if (i < 3) {
                assertThat(s.prepaymentDeductedFen()).isEqualTo(1_192_000L);
                assertThat(s.additionalPayableFen()).isZero();
            } else {
                assertThat(s.prepaymentDeductedFen()).isZero();
                assertThat(s.additionalPayableFen()).isEqualTo(1_192_000L);
            }
            assertThat(s.cityAgentMarginFen()).isEqualTo(1_788_000L);
            assertThat(s.partnerMarginFen()).isZero();
            availablePrepay = s.prepaymentBalanceAfterFen();
            totalSchoolPaid += s.schoolPaymentFen();
            totalYuanqeeSettlement += s.yuanqeeSettlementFen();
            totalPrepayDeducted += s.prepaymentDeductedFen();
            totalAdditionalPayable += s.additionalPayableFen();
            totalCityAgentMargin += s.cityAgentMarginFen();
            totalPartnerMargin += s.partnerMarginFen();
        }
        assertThat(availablePrepay).isZero();

        // 15 ordinary partner distribution schools in the same exclusive city
        for (int i = 0; i < 15; i++) {
            SettlementBreakdown s = V21PricingCalculator.calculateSettlement(
                    V21PricingCalculator.DEAL_MODE_EXCLUSIVE_DISTRIBUTION,
                    2_980_000L, 2_980_000L, 2_235_000L, 1_192_000L, availablePrepay
            );
            assertThat(s.partnerPurchasePriceFen()).isEqualTo(2_235_000L);
            assertThat(s.yuanqeeSettlementFen()).isEqualTo(1_192_000L);
            assertThat(s.cityAgentMarginFen()).isEqualTo(1_043_000L);
            assertThat(s.partnerMarginFen()).isEqualTo(745_000L);
            totalSchoolPaid += s.schoolPaymentFen();
            totalYuanqeeSettlement += s.yuanqeeSettlementFen();
            totalPrepayDeducted += s.prepaymentDeductedFen();
            totalAdditionalPayable += s.additionalPayableFen();
            totalCityAgentMargin += s.cityAgentMarginFen();
            totalPartnerMargin += s.partnerMarginFen();
        }

        // Exact Page 4 numbers to the single fen!
        assertThat(V21PricingCalculator.fenToYuan(totalSchoolPaid)).isEqualByComparingTo(new BigDecimal("596000.00"));
        assertThat(V21PricingCalculator.fenToYuan(totalYuanqeeSettlement)).isEqualByComparingTo(new BigDecimal("238400.00"));
        assertThat(V21PricingCalculator.fenToYuan(totalPrepayDeducted)).isEqualByComparingTo(new BigDecimal("35760.00"));
        assertThat(V21PricingCalculator.fenToYuan(totalAdditionalPayable)).isEqualByComparingTo(new BigDecimal("202640.00"));
        assertThat(V21PricingCalculator.fenToYuan(totalCityAgentMargin)).isEqualByComparingTo(new BigDecimal("245850.00"));
        assertThat(V21PricingCalculator.fenToYuan(totalPartnerMargin)).isEqualByComparingTo(new BigDecimal("111750.00"));
        // Strict accounting conservation identity
        assertThat(totalYuanqeeSettlement + totalCityAgentMargin + totalPartnerMargin).isEqualTo(totalSchoolPaid);
    }

    @Test
    void fullV21ChannelBillingRegistrationPrepaymentQuotaAndGovernanceLifecycle() throws Exception {
        String superToken = loginToken("admin", "admin123");
        String licenseMgrToken = loginToken("hqadmin", "hqadmin123");
        String auditorToken = loginToken("auditor", "auditor123");

        // 1. Policy & summary endpoints + encrypted-at-rest verification on seeded V2.1 tables
        mockMvc.perform(get("/api/v1/billing/policy").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pricing.policy_version").value("V2.1"))
                .andExpect(jsonPath("$.pricing.standard_annual_price_yuan").value(29800.00))
                .andExpect(jsonPath("$.pricing.ordinary_partner_unit_price_yuan").value(22350.00))
                .andExpect(jsonPath("$.pricing.city_agent_unit_price_yuan").value(11920.00))
                .andExpect(jsonPath("$.pricing.city_agent_initial_prepayment_yuan").value(35760.00));

        mockMvc.perform(get("/api/v1/billing/summary").header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.kpis.active_city_agents").isNumber())
                .andExpect(jsonPath("$.kpis.upcoming_renewals_30d").isNumber());

        // Verify ALL 4 new billing tables encrypt sensitive text columns at rest (ZERO plaintext!)
        String rawPartnerName = jdbcTemplate.queryForObject(
                "SELECT partner_name FROM hq_channel_partners LIMIT 1", String.class);
        String rawLedgerDetail = jdbcTemplate.queryForObject(
                "SELECT detail FROM hq_channel_prepayment_ledger LIMIT 1", String.class);
        String rawRegSchool = jdbcTemplate.queryForObject(
                "SELECT school_name FROM hq_school_registrations LIMIT 1", String.class);
        String rawOrderSchool = jdbcTemplate.queryForObject(
                "SELECT school_name FROM hq_billing_orders LIMIT 1", String.class);
        assertThat(rawPartnerName).startsWith("ENC:v1:").doesNotContain("珠海");
        assertThat(rawLedgerDetail).startsWith("ENC:v1:").doesNotContain("预付款");
        assertThat(rawRegSchool).startsWith("ENC:v1:").doesNotContain("小学");
        assertThat(rawOrderSchool).startsWith("ENC:v1:").doesNotContain("小学");

        // RBAC: Auditor cannot create partners
        mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + auditorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"partner_name\":\"无权伙伴\",\"partner_type\":\"ordinary_partner\"}"))
                .andExpect(status().isForbidden());

        // 2. Create Foshan City Exclusive Agent (4折, 35,760 prepayment) & enforce single exclusive agent per city
        MvcResult createFsAgentRes = mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "佛山创智教育科技（佛山独家）",
                                  "partner_type": "city_exclusive_agent",
                                  "province": "广东省",
                                  "city": "佛山市",
                                  "contact_name": "何总",
                                  "contact_phone": "13807570001",
                                  "prepayment_reference_no": "BANK-FS-PREPAY-01"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.partner.discount_bps").value(4000))
                .andExpect(jsonPath("$.partner.unit_purchase_price_yuan").value(11920.00))
                .andExpect(jsonPath("$.partner.prepayment_balance_yuan").value(35760.00))
                .andExpect(jsonPath("$.partner.prior_rights_snapshot_json").isNotEmpty())
                .andReturn();
        String fsAgentId = objectMapper.readTree(createFsAgentRes.getResponse().getContentAsString())
                .path("partner").path("partner_id").asText();

        // Second exclusive agent for "佛山" (normalized same as "佛山市") MUST fail with 409 CONFLICT
        mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "冲突佛山代理",
                                  "partner_type": "city_exclusive_agent",
                                  "city": "佛山"
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        // Direct municipality custom_districts support: Beijing Chaoyang & Haidian both succeed, duplicate Chaoyang fails
        mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "北京朝阳区片代理",
                                  "partner_type": "city_exclusive_agent",
                                  "province": "北京市",
                                  "city": "北京市",
                                  "authorization_scope": "custom_districts",
                                  "scope_description": "朝阳区"
                                }
                                """))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "北京海淀区片代理",
                                  "partner_type": "city_exclusive_agent",
                                  "province": "北京市",
                                  "city": "北京市",
                                  "authorization_scope": "custom_districts",
                                  "scope_description": "海淀区"
                                }
                                """))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "北京朝阳冲突代理",
                                  "partner_type": "city_exclusive_agent",
                                  "province": "北京市",
                                  "city": "北京市",
                                  "authorization_scope": "custom_districts",
                                  "scope_description": "朝阳区"
                                }
                                """))
                .andExpect(status().isConflict());

        // Create an ordinary partner (7.5折, 0 prepayment, 0 quota)
        MvcResult createOrdPartnerRes = mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "南海区星火集成商",
                                  "partner_type": "ordinary_partner",
                                  "province": "广东省",
                                  "city": "佛山市",
                                  "district": "南海区",
                                  "contact_name": "林经理"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.partner.discount_bps").value(7500))
                .andExpect(jsonPath("$.partner.unit_purchase_price_yuan").value(22350.00))
                .andExpect(jsonPath("$.partner.prepayment_balance_yuan").value(0.00))
                .andReturn();
        String ordinaryPartnerId = objectMapper.readTree(createOrdPartnerRes.getResponse().getContentAsString())
                .path("partner").path("partner_id").asText();

        // 3. Deal Registration: dedup, 30d approval, evidence extension, 90d hard cap, DEMO-KIT, anti-bypass, overdue auto-release
        MvcResult regRes = mockMvc.perform(post("/api/v1/billing/registrations")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "佛山市南海区实验小学",
                                  "province": "广东省",
                                  "city": "佛山市",
                                  "district": "南海区",
                                  "reporting_partner_id": "%s",
                                  "progress_summary": "已完成校长拜访，预约下周机房演示"
                                }
                                """.formatted(ordinaryPartnerId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.registration.status").value("pending"))
                .andExpect(jsonPath("$.registration.school_code").isNotEmpty())
                .andExpect(jsonPath("$.registration.city_agent_id").value(fsAgentId))
                .andExpect(jsonPath("$.registration.upstream_supplier_type").value("city_exclusive_agent"))
                .andReturn();
        JsonNode regNode = objectMapper.readTree(regRes.getResponse().getContentAsString()).path("registration");
        String regId = regNode.path("registration_id").asText();
        String schoolCode = regNode.path("school_code").asText();

        // Duplicate registration with normalized city/name ("佛山" + "佛山市 南海区实验小学") blocked with 409
        mockMvc.perform(post("/api/v1/billing/registrations")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "佛山市 南海区实验小学",
                                  "city": "佛山",
                                  "reporting_partner_id": "%s"
                                }
                                """.formatted(fsAgentId)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        // Approve -> 30-day protection, max 90-day cap
        mockMvc.perform(post("/api/v1/billing/registrations/" + regId + "/approve")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"protection_days\":30,\"review_note\":\"核实有效，进入30天保护期\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.registration.status").value("approved"))
                .andExpect(jsonPath("$.registration.protection_end_date").value(LocalDate.now().plusDays(30).toString()))
                .andExpect(jsonPath("$.registration.max_protection_end_date").value(LocalDate.now().plusDays(90).toString()));

        // Extend +30d with evidence succeeds (total 60d)
        mockMvc.perform(post("/api/v1/billing/registrations/" + regId + "/extend")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"extend_days\":30,\"evidence\":\"已完成校方公开课试讲，采购方案已提交区教育局审批\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.registration.status").value("extended"))
                .andExpect(jsonPath("$.registration.extension_count").value(1))
                .andExpect(jsonPath("$.registration.protection_end_date").value(LocalDate.now().plusDays(60).toString()));

        // Extending another +35d (> 90d hard cap) MUST fail with 400 BAD_REQUEST
        mockMvc.perform(post("/api/v1/billing/registrations/" + regId + "/extend")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"extend_days\":35,\"evidence\":\"继续申请超出90天上限\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        // Issue DEMO-KIT license for protected registration (does NOT count toward quota)
        mockMvc.perform(post("/api/v1/billing/registrations/" + regId + "/demo-license")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"demo_days\":14,\"venue_name\":\"南海实验小学信息教室\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.license.sku").value("DEMO-KIT"))
                .andExpect(jsonPath("$.counts_toward_quota").value(false));

        // Anti-bypass guard: city exclusive agent CANNOT bypass ordinary partner during protection period!
        mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "佛山市南海区实验小学",
                                  "city": "佛山市",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 29800.00
                                }
                                """.formatted(fsAgentId)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        // Yuanqee direct also CANNOT bypass reporting partner during protection period!
        mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "佛山市南海区实验小学",
                                  "city": "佛山市",
                                  "deal_mode": "yuanqee_direct",
                                  "school_payment_yuan": 29800.00
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CONFLICT"));

        // 4. Quote + Full Order Lifecycle: create -> confirm payment (deducts 11,920) -> dual review -> activate -> accept -> sheet & CSV
        mockMvc.perform(post("/api/v1/billing/orders/quote")
                        .header("Authorization", "Bearer " + auditorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "city": "佛山市",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 28000.00
                                }
                                """.formatted(ordinaryPartnerId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quote.deal_mode").value("exclusive_distribution"))
                .andExpect(jsonPath("$.quote.partner_purchase_price_yuan").value(22350.00))
                .andExpect(jsonPath("$.quote.yuanqee_settlement_yuan").value(11920.00))
                .andExpect(jsonPath("$.quote.prepayment_deducted_yuan").value(11920.00))
                .andExpect(jsonPath("$.quote.additional_payable_yuan").value(0.00))
                .andExpect(jsonPath("$.quote.prepayment_balance_after_yuan").value(23840.00))
                .andExpect(jsonPath("$.quote.city_agent_margin_yuan").value(10430.00))
                .andExpect(jsonPath("$.quote.partner_margin_yuan").value(5650.00));

        MvcResult createOrderRes = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "contract_no": "HT-FS-2026-001",
                                  "business_type": "new_sign",
                                  "registration_id": "%s",
                                  "school_name": "佛山市南海区实验小学",
                                  "province": "广东省",
                                  "city": "佛山市",
                                  "district": "南海区",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 28000.00,
                                  "assessment_year": "Y2026"
                                }
                                """.formatted(regId, ordinaryPartnerId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.deal_mode").value("exclusive_distribution"))
                .andExpect(jsonPath("$.order.school_code").value(schoolCode))
                .andExpect(jsonPath("$.order.yuanqee_settlement_yuan").value(11920.00))
                .andExpect(jsonPath("$.order.city_agent_margin_yuan").value(10430.00))
                .andExpect(jsonPath("$.order.partner_margin_yuan").value(5650.00))
                .andReturn();
        String order1Id = objectMapper.readTree(createOrderRes.getResponse().getContentAsString())
                .path("order").path("order_id").asText();

        // Attempting activation BEFORE payment confirmation must fail with 400
        mockMvc.perform(post("/api/v1/billing/orders/" + order1Id + "/activate")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest());

        // Confirm payment: atomically deducts 11,920 from Foshan agent (35,760 -> 23,840)
        mockMvc.perform(post("/api/v1/billing/orders/" + order1Id + "/confirm-payment")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"payment_voucher_ref\":\"BANK-FS-2026-001\",\"invoice_title\":\"佛山市南海区实验小学\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.payment_status").value("paid"))
                .andExpect(jsonPath("$.order.prepayment_deducted_yuan").value(11920.00))
                .andExpect(jsonPath("$.order.additional_payable_yuan").value(0.00))
                .andExpect(jsonPath("$.order.prepayment_balance_after_yuan").value(23840.00))
                .andExpect(jsonPath("$.prepayment_ledger_entry.entry_type").value("order_deduct"));

        // Business & Finance dual review
        mockMvc.perform(post("/api/v1/billing/orders/" + order1Id + "/review")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"review_stage\":\"business\",\"note\":\"商务核对无误\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.business_reviewed_by").value("hqadmin"));
        mockMvc.perform(post("/api/v1/billing/orders/" + order1Id + "/review")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"review_stage\":\"finance\",\"note\":\"财务复核预付款抵扣无误\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.finance_reviewed_by").value("admin"));

        // Activate order -> auto-issues 1-year EDU-S1 45-seat license, counts_toward_quota = true
        mockMvc.perform(post("/api/v1/billing/orders/" + order1Id + "/activate")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"auto_push\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.status").value("activated"))
                .andExpect(jsonPath("$.order.counts_toward_quota").value(true))
                .andExpect(jsonPath("$.license.sku").value("EDU-S1"))
                .andExpect(jsonPath("$.license.student_seats").value(45))
                .andExpect(jsonPath("$.command_id").isNotEmpty());

        // Record first-lesson acceptance
        mockMvc.perform(post("/api/v1/billing/orders/" + order1Id + "/accept")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"acceptance_note\":\"四年级1班首节AI具身实训课顺利交付\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.first_lesson_accepted_at").isNotEmpty());

        // Verify Appendix Page 6 Settlement Sheet & CSV Export
        mockMvc.perform(get("/api/v1/billing/orders/" + order1Id + "/settlement-sheet")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.template").value("YQ_ARENA_V2.1_APPENDIX_SETTLEMENT_SHEET"))
                .andExpect(jsonPath("$.basic_info.school_code").value(schoolCode))
                .andExpect(jsonPath("$.settlement_info.prepayment_deducted_yuan").value(11920.00))
                .andExpect(jsonPath("$.delivery_and_assessment.counts_toward_quota").value(true))
                .andExpect(jsonPath("$.delivery_and_assessment.business_reviewed_by").value("hqadmin"))
                .andExpect(jsonPath("$.delivery_and_assessment.finance_reviewed_by").value("admin"));

        MvcResult csvRes = mockMvc.perform(get("/api/v1/billing/orders/export?assessmentYear=Y2026")
                        .header("Authorization", "Bearer " + auditorToken)
                        .header("X-Real-IP", "10.88.1.1"))
                .andExpect(status().isOk())
                .andReturn();
        String csvText = csvRes.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(csvText).startsWith("\uFEFF订单编号,学校唯一编码,").contains(schoolCode).contains("HT-FS-2026-001");

        // 5. Same-school same-assessment-year deduplication + refund reversal
        MvcResult dupSchoolOrderRes = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "contract_no": "HT-FS-2026-DUP",
                                  "business_type": "new_sign",
                                  "school_code": "%s",
                                  "school_name": "佛山市南海区实验小学（第二机房）",
                                  "city": "佛山市",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 29800.00,
                                  "assessment_year": "Y2026"
                                }
                                """.formatted(schoolCode, fsAgentId)))
                .andExpect(status().isOk())
                .andReturn();
        String order2Id = objectMapper.readTree(dupSchoolOrderRes.getResponse().getContentAsString())
                .path("order").path("order_id").asText();
        mockMvc.perform(post("/api/v1/billing/orders/" + order2Id + "/confirm-payment")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"payment_voucher_ref\":\"BANK-FS-2026-002\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.prepayment_balance_after_yuan").value(11920.00));

        // Activating 2nd order for the SAME school_code in Y2026 MUST NOT double-count toward quota!
        mockMvc.perform(post("/api/v1/billing/orders/" + order2Id + "/activate")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.counts_toward_quota").value(false))
                .andExpect(jsonPath("$.quota_exclusion_reason").isNotEmpty());

        // Assessment confirms counted_quota_schools == 1 (NOT 2!)
        mockMvc.perform(get("/api/v1/billing/partners/" + fsAgentId + "/assessment?assessmentYear=Y2026")
                        .header("Authorization", "Bearer " + auditorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.assessment.counted_quota_schools").value(1));

        // RBAC: LICENSE_MANAGER cannot void/refund -> 403; SUPER_ADMIN refunds cleanly and restores prepayment 11,920 -> 23,840
        mockMvc.perform(post("/api/v1/billing/orders/" + order2Id + "/void-refund")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"重复下单退款\",\"revoke_license\":true}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/orders/" + order2Id + "/void-refund")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"重复下单退款\",\"revoke_license\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.status").value("refunded"))
                .andExpect(jsonPath("$.prepayment_refund_entry.entry_type").value("order_refund"))
                .andExpect(jsonPath("$.prepayment_refund_entry.balance_after_yuan").value(23840.00));

        // 6. Overdue registration automatic release
        MvcResult overdueRegRes = mockMvc.perform(post("/api/v1/billing/registrations")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "佛山市顺德区测试过期小学",
                                  "city": "佛山市",
                                  "reporting_partner_id": "%s",
                                  "auto_approve": true
                                }
                                """.formatted(ordinaryPartnerId)))
                .andExpect(status().isOk())
                .andReturn();
        String overdueRegId = objectMapper.readTree(overdueRegRes.getResponse().getContentAsString())
                .path("registration").path("registration_id").asText();
        jdbcTemplate.update(
                "UPDATE hq_school_registrations SET protection_end_date = ? WHERE registration_id = ?",
                LocalDate.now().minusDays(2).toString(), overdueRegId
        );
        mockMvc.perform(post("/api/v1/billing/registrations/expire-overdue")
                        .header("Authorization", "Bearer " + superToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.released_count").value(1));

        // 7. City agent downgrade: releases exclusivity, changes tier to 7.5折 (22,350), PRESERVES 23,840 balance!
        mockMvc.perform(post("/api/v1/billing/partners/" + fsAgentId + "/downgrade")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"未达180天3校目标\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/partners/" + fsAgentId + "/downgrade")
                        .header("Authorization", "Bearer " + superToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"未达180天3校考核任务，按协议降级为普通合作伙伴\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.partner.partner_type").value("ordinary_partner"))
                .andExpect(jsonPath("$.partner.status").value("downgraded"))
                .andExpect(jsonPath("$.partner.discount_bps").value(7500))
                .andExpect(jsonPath("$.partner.unit_purchase_price_yuan").value(22350.00))
                .andExpect(jsonPath("$.preserved_prepayment_balance_yuan").value(23840.00));

        // New city exclusive agent can now take over Foshan!
        mockMvc.perform(post("/api/v1/billing/partners")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "partner_name": "佛山新任城市独家代理",
                                  "partner_type": "city_exclusive_agent",
                                  "city": "佛山市"
                                }
                                """))
                .andExpect(status().isOk());

        // Downgraded former agent can still place an ordinary order in non-exclusive city (中山市) and deduct preserved 23,840!
        MvcResult postDowngradeOrder = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "中山市实验小学",
                                  "city": "中山市",
                                  "signing_partner_id": "%s",
                                  "school_payment_yuan": 29800.00
                                }
                                """.formatted(fsAgentId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.deal_mode").value("non_exclusive_ordinary"))
                .andExpect(jsonPath("$.order.yuanqee_settlement_yuan").value(22350.00))
                .andExpect(jsonPath("$.order.partner_margin_yuan").value(7450.00))
                .andReturn();
        String postDowngradeOrderId = objectMapper.readTree(postDowngradeOrder.getResponse().getContentAsString())
                .path("order").path("order_id").asText();

        mockMvc.perform(post("/api/v1/billing/orders/" + postDowngradeOrderId + "/confirm-payment")
                        .header("Authorization", "Bearer " + licenseMgrToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"payment_voucher_ref\":\"BANK-ZS-POST-DOWNGRADE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.order.prepayment_deducted_yuan").value(22350.00))
                .andExpect(jsonPath("$.order.additional_payable_yuan").value(0.00))
                .andExpect(jsonPath("$.order.prepayment_balance_after_yuan").value(1490.00));
    }

    @Test
    void v21AnnualOnlyPolicyBlocksNewPerpetualAndMeteredUnlessLegacyContract() {
        OrganizationRepository orgRepo = mock(OrganizationRepository.class);
        LicenseRecordRepository licRepo = mock(LicenseRecordRepository.class);
        CoursePackRepository packRepo = mock(CoursePackRepository.class);
        CryptoService crypto = mock(CryptoService.class);
        AuditChainService audit = mock(AuditChainService.class);

        Organization org = new Organization();
        org.setOrgId("org_v21_policy");
        org.setSchoolName("V2.1策略测试校");
        org.setVenueName("信息教室 1");
        org.setServerSerial("YQSRV-V21-0001");
        org.setCountryCode("CN");

        when(orgRepo.findByIdForUpdate("org_v21_policy")).thenReturn(Optional.of(org));
        when(packRepo.findAll()).thenReturn(List.of());
        when(licRepo.findByOrgIdOrderByIssuedAtDesc("org_v21_policy")).thenReturn(List.of());
        when(licRepo.saveAndFlush(any(LicenseRecord.class))).thenAnswer(inv -> inv.getArgument(0));
        when(crypto.signCanonical(any())).thenReturn("ED25519-V21-SIG");
        when(audit.nowIso()).thenReturn("2026-12-28T09:00:00.000Z");

        LicenseVoucherService strictSvc = new LicenseVoucherService(
                orgRepo, licRepo, mock(PointVoucherRepository.class), mock(MeterLedgerRepository.class),
                packRepo, crypto, mock(EncryptedFileVaultService.class),
                mock(RedisMiddlewareService.class), audit, new ObjectMapper(),
                mock(CloudControlCommandRepository.class), true
        );
        CryptoService.TokenClaims actor = new CryptoService.TokenClaims("hq_1", "admin", "Admin", "super_admin");

        // New perpetual without legacyContract=true is rejected
        assertThatThrownBy(() -> strictSvc.issueLicenseForRequest(
                new HqDtos.IssueLicenseRequest(
                        "org_v21_policy", "perpetual", 45, 5, List.of("base_v2"),
                        "2026-12-28", "2027-12-28", null, null, "CN", "zh-CN", null, false
                ), actor))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.BAD_REQUEST);

        // New metered without legacyContract=true is rejected
        assertThatThrownBy(() -> strictSvc.issueLicenseForRequest(
                new HqDtos.IssueLicenseRequest(
                        "org_v21_policy", "metered", 45, 5, List.of("base_v2"),
                        "2026-12-28", "2027-12-28", "2027-12-28", null, "CN", "zh-CN", null, null
                ), actor))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.BAD_REQUEST);

        // New subscription (EDU-S1) succeeds
        Map<String, Object> subRes = strictSvc.issueLicenseForRequest(
                new HqDtos.IssueLicenseRequest(
                        "org_v21_policy", "subscription", 45, 5, List.of("base_v2"),
                        "2026-12-28", "2027-12-28", "2027-12-28", null, "CN", "zh-CN", null, null
                ), actor);
        assertThat(subRes.get("ok")).isEqualTo(true);

        // Legacy contract fulfillment with legacyContract=true succeeds
        Map<String, Object> legacyRes = strictSvc.issueLicenseForRequest(
                new HqDtos.IssueLicenseRequest(
                        "org_v21_policy", "perpetual", 45, 5, List.of("base_v2"),
                        "2026-12-28", "2027-12-28", null, null, "CN", "zh-CN", "历史合同履约", true
                ), actor);
        assertThat(legacyRes.get("ok")).isEqualTo(true);
    }
}
