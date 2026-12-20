package cn.yuanqee.arena.hq;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class HqAdminApplicationTests {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void registerProps(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",
                () -> "jdbc:sqlite:" + tempDir.resolve("test-hq.db").toAbsolutePath() + "?journal_mode=WAL&busy_timeout=5000");
        registry.add("yq.hq.key-dir", () -> tempDir.resolve("keys").toAbsolutePath().toString());
        registry.add("yq.hq.seed-demo", () -> "true");
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Test
    void fullMultiOrgLicenseAndOnlineSyncLifecycle() throws Exception {
        // 1. Health check
        MvcResult healthRes = mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(healthRes.getResponse().getContentAsString()).contains("yq-hq-admin-server");

        // 2. Login as HQ admin
        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("username", "admin", "password", "admin123"))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode loginJson = objectMapper.readTree(loginRes.getResponse().getContentAsString());
        String token = loginJson.path("token").asText();
        assertThat(token).isNotBlank();

        // 3. Create new school organization
        MvcResult orgRes = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "school_name", "珠海拱北实验中学",
                                "region", "广东省珠海市香洲区",
                                "venue_name", "具身智能实训室 2",
                                "server_serial", "YQSRV-TEST-9901",
                                "contact_name", "李主任"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String orgId = objectMapper.readTree(orgRes.getResponse().getContentAsString())
                .path("organization").path("org_id").asText();
        assertThat(orgId).startsWith("org_");

        // 4. Issue Ed25519-signed EDU-Y1 metered license
        MvcResult licRes = mockMvc.perform(post("/api/v1/licenses")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "org_id", orgId,
                                "license_type", "metered",
                                "student_seats", 60,
                                "teacher_accounts", 4,
                                "pack_ids", List.of("base_v2", "secondary_virtual_lab"),
                                "service_start_date", "2026-09-01",
                                "service_end_date", "2027-08-31"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String licId = objectMapper.readTree(licRes.getResponse().getContentAsString())
                .path("license").path("license_id").asText();
        assertThat(licId).startsWith("YQEDU-");

        // 5. Download signed .yqlic.json
        MvcResult dlRes = mockMvc.perform(get("/api/v1/licenses/" + licId + "/download")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode signedFile = objectMapper.readTree(dlRes.getResponse().getContentAsString());
        assertThat(signedFile.path("format").asText()).isEqualTo("yq-license-v2");
        assertThat(signedFile.path("signature").asText()).isNotBlank();

        // 6. Issue point voucher
        MvcResult vchRes = mockMvc.perform(post("/api/v1/vouchers/issue")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "org_id", orgId,
                                "points", 300,
                                "note", "自动化测试首充"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(objectMapper.readTree(vchRes.getResponse().getContentAsString()).path("point_balance").asInt())
                .isEqualTo(300);

        // 7. School node online heartbeat verify
        MvcResult hbRes = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "server_serial", "YQSRV-TEST-9901",
                                "client_version", "2.0.0",
                                "online_seats", 24
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode hbJson = objectMapper.readTree(hbRes.getResponse().getContentAsString());
        assertThat(hbJson.path("ok").asBoolean()).isTrue();
        assertThat(hbJson.path("point_balance").asInt()).isEqualTo(300);
        assertThat(hbJson.path("license").path("student_seats").asInt()).isEqualTo(60);

        // 8. Revoke & verify heartbeat reflects revoked status
        mockMvc.perform(post("/api/v1/licenses/" + licId + "/revoke")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("reason", "测试吊销"))))
                .andExpect(status().isOk());

        MvcResult hbRevoked = mockMvc.perform(post("/api/v1/online/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("server_serial", "YQSRV-TEST-9901"))))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(objectMapper.readTree(hbRevoked.getResponse().getContentAsString())
                .path("license_eval").path("effective_status").asText()).isEqualTo("revoked");
    }
}
