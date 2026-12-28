package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.tenant.TenantContext;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Adversarial end-to-end tests for V14 Enterprise Multi-Tenant Workspace:
 *  - Default platform tenant bootstrap & encryption at rest (`hq_tenants`)
 *  - Multi-tenant creation with one-step admin onboarding & quota governance (`max_orgs`, `max_student_seats`, `max_admin_users`)
 *  - Strict cross-tenant data isolation on reads (overview, orgs, licenses, teachers, orders, invoices, audit logs)
 *  - Anti-IDOR enforcement (403 FORBIDDEN on cross-tenant mutations) & anti-header-spoofing (`X-Tenant-Id` lockdown)
 *  - Platform Super-Admin workspace switcher (`X-Tenant-Id: <tenantId>` and `X-Tenant-Id: all`)
 *  - Per-tenant payment channel isolation, platform fallback vs strict tenant-own channel, and dedicated tenant webhook URLs
 *  - Tenant suspension with instant session revocation & reactivation
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:h2:mem:hqtest_v14;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1"
})
class V14MultiTenantIsolationTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private String loginToken(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("username", username, "password", password))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).path("token").asText();
    }

    @Test
    void fullMultiTenantIsolationQuotasPaymentFallbackSwitcherAndSuspensionWorkEndToEnd() throws Exception {
        String platformToken = loginToken("admin", "admin123");

        // 1. Verify default platform workspace & isolation posture
        mockMvc.perform(get("/api/v1/tenants/current")
                        .header("Authorization", "Bearer " + platformToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.platform_scope").value(true))
                .andExpect(jsonPath("$.active_tenant_id").value("tenant_platform"))
                .andExpect(jsonPath("$.isolation.total_tenant_scoped_tables").value(19));

        // 2. Create Tenant A (City Exclusive Agent, max_orgs=1, fallback_to_platform_payment=true) + initial admin
        Map<String, Object> tenantAReq = new LinkedHashMap<>();
        tenantAReq.put("tenant_code", "ZH-AGENT-MT01");
        tenantAReq.put("tenant_name", "珠海城市独家运营租户");
        tenantAReq.put("tenant_type", "city_agent");
        tenantAReq.put("brand_name", "珠海元企教育运营中台");
        tenantAReq.put("province", "广东省");
        tenantAReq.put("city", "珠海市");
        tenantAReq.put("max_orgs", 1);
        tenantAReq.put("max_student_seats", 60);
        tenantAReq.put("max_admin_users", 2);
        tenantAReq.put("allow_custom_payment_channels", true);
        tenantAReq.put("fallback_to_platform_payment", true);
        tenantAReq.put("initial_admin_username", "zh_tenant_admin");
        tenantAReq.put("initial_admin_display_name", "珠海租户超管");
        tenantAReq.put("initial_admin_password", "zhadmin123");

        MvcResult resA = mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + platformToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(tenantAReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tenant.tenant_code").value("ZH-AGENT-MT01"))
                .andExpect(jsonPath("$.initial_admin.username").value("zh_tenant_admin"))
                .andReturn();
        String tenantAId = objectMapper.readTree(resA.getResponse().getContentAsString())
                .path("tenant").path("tenant_id").asText();

        // Verify tenant_name is AES-256-GCM encrypted in PostgreSQL/H2 `hq_tenants`
        String rawTenantName = jdbcTemplate.queryForObject(
                "SELECT tenant_name FROM hq_tenants WHERE tenant_id = ?",
                String.class, tenantAId
        );
        assertThat(rawTenantName).startsWith("ENC:v1:");
        assertThat(rawTenantName).doesNotContain("珠海城市独家运营租户");

        // 3. Create Tenant B (Education Bureau, fallback_to_platform_payment=false) + initial admin
        Map<String, Object> tenantBReq = new LinkedHashMap<>();
        tenantBReq.put("tenant_code", "GZ-EDU-MT02");
        tenantBReq.put("tenant_name", "广州天河教育局租户");
        tenantBReq.put("tenant_type", "edu_bureau");
        tenantBReq.put("brand_name", "天河区人工智能教学平台");
        tenantBReq.put("province", "广东省");
        tenantBReq.put("city", "广州市");
        tenantBReq.put("max_orgs", 5);
        tenantBReq.put("max_student_seats", 500);
        tenantBReq.put("max_admin_users", 5);
        tenantBReq.put("allow_custom_payment_channels", true);
        tenantBReq.put("fallback_to_platform_payment", false);
        tenantBReq.put("initial_admin_username", "gz_tenant_admin");
        tenantBReq.put("initial_admin_display_name", "广州租户超管");
        tenantBReq.put("initial_admin_password", "gzadmin123");

        MvcResult resB = mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + platformToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(tenantBReq)))
                .andExpect(status().isOk())
                .andReturn();
        String tenantBId = objectMapper.readTree(resB.getResponse().getContentAsString())
                .path("tenant").path("tenant_id").asText();

        // 4. Login as Tenant A & Tenant B admins
        String tokenA = loginToken("zh_tenant_admin", "zhadmin123");
        String tokenB = loginToken("gz_tenant_admin", "gzadmin123");

        // Non-platform admin MUST be blocked from platform-only APIs
        mockMvc.perform(get("/api/v1/tenants").header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/vault/rotate-encryption").header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isForbidden());

        // Header spoofing: Tenant B sending X-Tenant-Id for Tenant A / all / tenant_platform MUST be 403 FORBIDDEN!
        mockMvc.perform(get("/api/v1/orgs")
                        .header("Authorization", "Bearer " + tokenB)
                        .header(TenantContext.HEADER_TENANT_ID, tenantAId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CROSS_TENANT_FORBIDDEN"));
        mockMvc.perform(get("/api/v1/orgs")
                        .header("Authorization", "Bearer " + tokenB)
                        .header(TenantContext.HEADER_TENANT_ID, "all"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CROSS_TENANT_FORBIDDEN"));

        // 5. Tenant A creates School A1 (succeeds) and tries School A2 (blocked by max_orgs=1 quota -> 409)
        MvcResult orgA1Res = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "school_name", "珠海香洲租户第一小学",
                                "region", "广东省珠海市香洲区",
                                "venue_name", "科创教室 1",
                                "server_serial", "YQSRV-MT-A001"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.organization.tenant_id").value(tenantAId))
                .andReturn();
        String orgA1Id = objectMapper.readTree(orgA1Res.getResponse().getContentAsString())
                .path("organization").path("org_id").asText();

        mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "school_name", "珠海香洲超配额第二小学",
                                "region", "广东省珠海市香洲区",
                                "server_serial", "YQSRV-MT-A002"
                        ))))
                .andExpect(status().isConflict());

        // Tenant A issues a 45-seat license (ok) -> trying 80 seats exceeds max_student_seats=60 (409)
        MvcResult licA1Res = mockMvc.perform(post("/api/v1/licenses")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "org_id", orgA1Id,
                                "license_type", "subscription",
                                "student_seats", 45,
                                "teacher_accounts", 5
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String licA1Id = objectMapper.readTree(licA1Res.getResponse().getContentAsString())
                .path("license").path("license_id").asText();

        mockMvc.perform(put("/api/v1/licenses/" + licA1Id)
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("student_seats", 80))))
                .andExpect(status().isConflict());

        // Tenant A creates a V2.1 billing order & VAT invoice
        MvcResult orderA1Res = mockMvc.perform(post("/api/v1/billing/orders")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "school_code", "ZH-MT-A001",
                                "school_name", "珠海香洲租户第一小学",
                                "province", "广东省",
                                "city", "珠海市",
                                "deal_mode", "yuanqee_direct",
                                "business_type", "new_sign"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String orderA1Id = objectMapper.readTree(orderA1Res.getResponse().getContentAsString())
                .path("order").path("order_id").asText();

        MvcResult invA1Res = mockMvc.perform(post("/api/v1/billing/finance/invoices")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "order_id", orderA1Id,
                                "invoice_type", "vat_normal",
                                "buyer_title", "珠海香洲租户第一小学",
                                "amount_yuan", 29800.00
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String invA1Id = objectMapper.readTree(invA1Res.getResponse().getContentAsString())
                .path("invoice").path("invoice_id").asText();

        // 6. Tenant B creates School B1 -> verify complete isolation from Tenant A & tenant_platform
        MvcResult orgB1Res = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "school_name", "广州天河租户实验小学",
                                "region", "广东省广州市天河区",
                                "server_serial", "YQSRV-MT-B001"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.organization.tenant_id").value(tenantBId))
                .andReturn();
        String orgB1Id = objectMapper.readTree(orgB1Res.getResponse().getContentAsString())
                .path("organization").path("org_id").asText();

        // Tenant B list views MUST ONLY contain Tenant B's own data (ZERO Tenant A or platform rows!)
        mockMvc.perform(get("/api/v1/orgs").header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.organizations.length()").value(1))
                .andExpect(jsonPath("$.organizations[0].org_id").value(orgB1Id));

        mockMvc.perform(get("/api/v1/dashboard/overview").header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.kpis.total_orgs").value(1));

        mockMvc.perform(get("/api/v1/billing/orders").header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));

        mockMvc.perform(get("/api/v1/billing/finance/invoices").header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));

        // Cross-tenant IDOR mutation attempts by Tenant B against Tenant A resources MUST return 403 FORBIDDEN!
        mockMvc.perform(put("/api/v1/orgs/" + orgA1Id)
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"school_name\":\"越权篡改\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/licenses/" + licA1Id + "/revoke")
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"越权吊销\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/orders/" + orderA1Id + "/review")
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"review_stage\":\"business\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/finance/invoices/" + invA1Id + "/issue")
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"invoice_no\":\"99999999\"}"))
                .andExpect(status().isForbidden());

        // 7. Platform Super-Admin workspace switcher (`X-Tenant-Id: tenantA` vs `X-Tenant-Id: all`)
        mockMvc.perform(get("/api/v1/orgs")
                        .header("Authorization", "Bearer " + platformToken)
                        .header(TenantContext.HEADER_TENANT_ID, tenantAId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.organizations.length()").value(1))
                .andExpect(jsonPath("$.organizations[0].org_id").value(orgA1Id));

        MvcResult globalOrgsRes = mockMvc.perform(get("/api/v1/orgs")
                        .header("Authorization", "Bearer " + platformToken)
                        .header(TenantContext.HEADER_TENANT_ID, "all"))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode globalOrgs = objectMapper.readTree(globalOrgsRes.getResponse().getContentAsString()).path("organizations");
        assertThat(globalOrgs.size()).isGreaterThanOrEqualTo(2);

        // 8. Per-tenant payment channel isolation + platform fallback + dedicated tenant webhook URL
        mockMvc.perform(get("/api/v1/billing/finance/channel-configs")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tenant_id").value(tenantAId))
                .andExpect(jsonPath("$.bank_transfer.source").value("platform_fallback"))
                .andExpect(jsonPath("$.wechat_v3.notify_url").value(org.hamcrest.Matchers.containsString("/webhooks/" + tenantAId + "/wechat-v3")));

        // Tenant B has fallback_to_platform_payment=false -> bank_transfer is unconfigured until Tenant B sets its own!
        mockMvc.perform(get("/api/v1/billing/finance/channel-configs")
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tenant_id").value(tenantBId))
                .andExpect(jsonPath("$.bank_transfer.source").value("unconfigured"))
                .andExpect(jsonPath("$.bank_transfer.enabled").value(false));

        // Tenant B saves its own corporate bank account -> isolated strictly to Tenant B!
        mockMvc.perform(put("/api/v1/billing/finance/channel-configs/bank-transfer")
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "enabled", true,
                                "account_name", "广州天河教育财政专户",
                                "bank_name", "招商银行广州天河支行",
                                "account_number", "75590088776655"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bank_transfer.source").value("database"))
                .andExpect(jsonPath("$.bank_transfer.account_number").value("75590088776655"));

        // Tenant A MUST NOT see Tenant B's bank account!
        mockMvc.perform(get("/api/v1/billing/finance/channel-configs")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bank_transfer.source").value("platform_fallback"))
                .andExpect(jsonPath("$.bank_transfer.account_number").value(org.hamcrest.Matchers.not("75590088776655")));

        // 9. Tenant suspension immediately revokes active sessions and blocks fresh login
        mockMvc.perform(patch("/api/v1/tenants/" + tenantBId + "/status")
                        .header("Authorization", "Bearer " + platformToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"suspended\",\"reason\":\"合规巡检暂停\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tenant.status").value("suspended"));

        // Existing token B is immediately invalidated (401 because Redis session revoked)
        mockMvc.perform(get("/api/v1/orgs").header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isUnauthorized());

        // Fresh login as Tenant B admin is blocked (403 FORBIDDEN)
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"gz_tenant_admin\",\"password\":\"gzadmin123\"}"))
                .andExpect(status().isForbidden());

        // Reactivate Tenant B -> login succeeds cleanly again!
        mockMvc.perform(patch("/api/v1/tenants/" + tenantBId + "/status")
                        .header("Authorization", "Bearer " + platformToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"active\",\"reason\":\"巡检通过恢复\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tenant.status").value("active"));

        String restoredTokenB = loginToken("gz_tenant_admin", "gzadmin123");
        mockMvc.perform(get("/api/v1/orgs").header("Authorization", "Bearer " + restoredTokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.organizations[0].org_id").value(orgB1Id));
    }
}
